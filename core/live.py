from __future__ import annotations

import asyncio
import json
import math
import time
import traceback
from datetime import datetime
from typing import Any, Dict, Optional, Set

from fastapi import WebSocket

from .db import archive_old_production_samples, get_last_production_sample, insert_production_sample
from .runtime import build_snapshot_from_parts, read_plc_snapshot, reset_plc_client
from .preventive_alarms import process_preventive_alarms
from .storage import load_config

POLL_INTERVAL_MS = 1000  # lo imposti da app.py

ws_clients: Set[WebSocket] = set()
ws_lock = asyncio.Lock()

latest_snapshot: Dict[str, Any] = {"ok": False, "timestamp_ms": 0, "values": {}, "plc_status": {}}
snapshot_lock = asyncio.Lock()
plc_cache: Dict[str, Dict[str, Any]] = {}
plc_cache_lock = asyncio.Lock()
plc_tasks: Dict[str, asyncio.Task] = {}
plc_backoff: Dict[str, float] = {}

poller_task: Optional[asyncio.Task] = None
_last_sample_written_ms: Dict[str, int] = {}
_PRODUCTION_SAMPLE_INTERVAL_MS = 10_000
_last_archive_run_ms = 0
_ARCHIVE_RUN_INTERVAL_MS = 60_000


def _sample_signature(sample: Dict[str, float | int | None]) -> tuple:
    return (
        sample.get("good_count"),
        sample.get("scrap_count"),
        sample.get("planned_value"),
        sample.get("run_value"),
        sample.get("down_value"),
        sample.get("oee"),
    )


def set_runtime_intervals(*, live_poll_interval_ms: int | None = None, production_sample_interval_ms: int | None = None) -> None:
    global POLL_INTERVAL_MS, _PRODUCTION_SAMPLE_INTERVAL_MS
    if live_poll_interval_ms is not None:
        POLL_INTERVAL_MS = max(100, int(live_poll_interval_ms))
    if production_sample_interval_ms is not None:
        _PRODUCTION_SAMPLE_INTERVAL_MS = max(1000, int(production_sample_interval_ms))


def set_archive_interval_ms(value: int | None) -> None:
    global _ARCHIVE_RUN_INTERVAL_MS
    if value is not None:
        _ARCHIVE_RUN_INTERVAL_MS = max(1000, int(value))


def _json_safe(value: Any) -> Any:
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if isinstance(value, tuple):
        return [_json_safe(item) for item in value]
    return value


def _sanitize_snapshot_payload(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    safe_snapshot = dict(snapshot or {})
    plc_status = {str(key): dict(value or {}) for key, value in dict(safe_snapshot.get("plc_status") or {}).items()}
    warnings: Dict[str, list[str]] = {}

    safe_values: Dict[str, Any] = {}
    for key, entry in dict(safe_snapshot.get("values") or {}).items():
        safe_entry = _json_safe(entry)
        value = safe_entry.get("value") if isinstance(safe_entry, dict) else None
        if isinstance(entry, dict) and isinstance(entry.get("value"), float) and not math.isfinite(entry["value"]):
            plc_id, _, field_name = str(key).partition(".")
            warnings.setdefault(plc_id, []).append(str(field_name or key))
            if isinstance(safe_entry, dict):
                safe_entry["value"] = None
        safe_values[key] = safe_entry

    for plc_id, fields in warnings.items():
        status = plc_status.setdefault(plc_id, {"ok": True, "error": None})
        preview = ", ".join(fields[:3])
        suffix = "..." if len(fields) > 3 else ""
        status["warning"] = f"Valori non validi convertiti a null: {preview}{suffix}"

    safe_snapshot["values"] = safe_values
    safe_snapshot["plc_status"] = plc_status
    return _json_safe(safe_snapshot)


def _debug_source_plc_id(cfg) -> str | None:
    debug = getattr(cfg, "debug", None)
    if not getattr(debug, "enabled", False):
        return None
    source = str(getattr(debug, "source_plc_id", "") or "").strip()
    if source:
        return source
    first = next((plc for plc in (cfg.plcs or []) if str(getattr(plc, "id", "") or "").strip()), None)
    return str(getattr(first, "id", "") or "").strip() or None


def _apply_debug_mirroring(cfg, values: Dict[str, Any], plc_status: Dict[str, Any], *, now_ms: int) -> tuple[Dict[str, Any], Dict[str, Any]]:
    source_plc_id = _debug_source_plc_id(cfg)
    if not source_plc_id:
        return values, plc_status

    source_plc = next((plc for plc in (cfg.plcs or []) if str(getattr(plc, "id", "") or "").strip() == source_plc_id), None)
    if source_plc is None:
        return values, plc_status

    source_status = dict(plc_status.get(source_plc_id) or {"ok": False, "error": "PLC sorgente debug non disponibile", "ts_ms": now_ms})
    source_values = dict(values)
    mirrored_values = dict(values)
    mirrored_status = dict(plc_status)
    source_fields_by_name: dict[str, tuple[str, Any]] = {}

    for source_field in (getattr(source_plc, "dm_fields", None) or []):
        field_name = str(getattr(source_field, "name", "") or "").strip()
        if not field_name:
            continue
        source_entry = source_values.get(f"{source_plc_id}.{source_field.name}")
        if isinstance(source_entry, dict):
            source_fields_by_name[field_name.lower()] = (field_name, source_entry)

    for plc in (cfg.plcs or []):
        target_plc_id = str(getattr(plc, "id", "") or "").strip()
        if not target_plc_id or target_plc_id == source_plc_id:
            continue

        for field in (getattr(plc, "dm_fields", None) or []):
            field_name = str(getattr(field, "name", "") or "").strip()
            if not field_name:
                continue
            match = source_fields_by_name.get(field_name.lower())
            source_entry = match[1] if match else None
            if not isinstance(source_entry, dict):
                continue
            mirrored_values[f"{target_plc_id}.{field.name}"] = {
                "type": field.data_type,
                "dm": field.dm,
                "bit": field.bit,
                "area": field.area,
                "access": field.access,
                "word_order": field.word_order,
                "is_default": field.is_default,
                "value": source_entry.get("value"),
            }

        mirrored_status[target_plc_id] = {
            "ok": bool(source_status.get("ok")),
            "error": source_status.get("error"),
            "ts_ms": now_ms,
            "debug_source_plc_id": source_plc_id,
        }

    return mirrored_values, mirrored_status


async def broadcast_json(payload: Dict[str, Any]) -> None:
    async with ws_lock:
        clients = list(ws_clients)

    if not clients:
        return

    safe_payload = _sanitize_snapshot_payload(payload)
    msg = json.dumps(safe_payload, ensure_ascii=False)

    async def safe_send(ws: WebSocket):
        try:
            # timeout 1 secondo per client
            await asyncio.wait_for(ws.send_text(msg), timeout=1.0)
        except Exception:
            return ws
        return None

    tasks = [safe_send(ws) for ws in clients]
    results = await asyncio.gather(*tasks, return_exceptions=True)

    dead = [r for r in results if isinstance(r, WebSocket)]

    if dead:
        async with ws_lock:
            for ws in dead:
                ws_clients.discard(ws)


async def poller_loop() -> None:
    global latest_snapshot

    while True:
        cfg = await asyncio.to_thread(load_config)
        source_plc_id = _debug_source_plc_id(cfg)
        plc_ids = {plc.id for plc in (cfg.plcs or []) if not source_plc_id or plc.id == source_plc_id}

        # avvia worker nuovi
        for plc in (cfg.plcs or []):
            if source_plc_id and plc.id != source_plc_id:
                continue
            if plc.id not in plc_tasks:
                plc_tasks[plc.id] = asyncio.create_task(_plc_worker_loop(plc.id))

        # ferma worker rimossi
        for plc_id in list(plc_tasks.keys()):
            if plc_id in plc_ids:
                continue
            plc_tasks[plc_id].cancel()
            plc_tasks.pop(plc_id, None)
            async with plc_cache_lock:
                plc_cache.pop(plc_id, None)

        try:
            now_ms = int(time.time() * 1000)
            async with plc_cache_lock:
                cache = dict(plc_cache)

            values: Dict[str, Any] = {}
            plc_status: Dict[str, Any] = {}
            for plc in (cfg.plcs or []):
                entry = cache.get(plc.id) or {}
                values.update(dict(entry.get("values") or {}))
                status = dict(entry.get("plc_status") or {})
                if status:
                    plc_status.update(status)
                else:
                    plc_status[plc.id] = {"ok": False, "error": "In attesa primo poll", "ts_ms": now_ms}

            values, plc_status = _apply_debug_mirroring(cfg, values, plc_status, now_ms=now_ms)

            snap = build_snapshot_from_parts(cfg, values, plc_status, now_ms=now_ms)
        except Exception as e:
            snap = {
                "ok": False,
                "timestamp_ms": int(time.time() * 1000),
                "error": str(e),
                "trace": traceback.format_exc(),
                "values": {},
                "plc_status": {},
            }

        # preventiva: aggiunge lista allarmi attivi (latching)
        try:
            prev = await asyncio.to_thread(process_preventive_alarms, snap)
            snap["preventive_alarms"] = prev
        except Exception:
            snap["preventive_alarms"] = {"active": []}

        try:
            await _capture_production_samples(cfg, snap, now_ms=int(snap.get("timestamp_ms") or int(time.time() * 1000)))
        except Exception:
            pass

        snap = _sanitize_snapshot_payload(snap)

        async with snapshot_lock:
            latest_snapshot = snap

        await broadcast_json(snap)
        await asyncio.sleep(max(0.05, POLL_INTERVAL_MS / 1000.0))


async def _plc_worker_loop(plc_id: str) -> None:
    while True:
        try:
            delay_s = max(0.05, float(plc_backoff.get(plc_id, POLL_INTERVAL_MS / 1000.0)))
            cfg = await asyncio.to_thread(load_config)
            plc = next((item for item in (cfg.plcs or []) if item.id == plc_id), None)
            if plc is None:
                return

            now_ms = int(time.time() * 1000)
            values, plc_status = await asyncio.to_thread(read_plc_snapshot, plc, now_ms=now_ms)
            plc_ok = bool((plc_status.get(plc_id) or {}).get("ok"))
            if not plc_ok:
                await asyncio.to_thread(reset_plc_client, plc_id)
            plc_backoff[plc_id] = max(0.05, POLL_INTERVAL_MS / 1000.0) if plc_ok else min(max(delay_s * 2.0, 1.0), 8.0)
            async with plc_cache_lock:
                plc_cache[plc_id] = {"values": values, "plc_status": plc_status, "ts_ms": now_ms}
        except asyncio.CancelledError:
            raise
        except Exception as e:
            await asyncio.to_thread(reset_plc_client, plc_id)
            now_ms = int(time.time() * 1000)
            delay_s = max(0.05, float(plc_backoff.get(plc_id, POLL_INTERVAL_MS / 1000.0)))
            plc_backoff[plc_id] = min(max(delay_s * 2.0, 1.0), 8.0)
            async with plc_cache_lock:
                plc_cache[plc_id] = {
                    "values": {},
                    "plc_status": {plc_id: {"ok": False, "error": str(e), "ts_ms": now_ms}},
                    "ts_ms": now_ms,
                }
        await asyncio.sleep(max(0.05, float(plc_backoff.get(plc_id, POLL_INTERVAL_MS / 1000.0))))


def _num(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None


async def _capture_production_samples(cfg, snap: Dict[str, Any], *, now_ms: int) -> None:
    global _last_archive_run_ms
    values = dict(snap.get("values") or {})
    plc_status = dict(snap.get("plc_status") or {})
    machines_snapshot = dict(snap.get("machines") or {})
    per_plc: Dict[str, Dict[str, float | int | None]] = {}

    for machine in (getattr(cfg, "machines", None) or []):
        machine_live = machines_snapshot.get(getattr(machine, "id", ""), {}) or {}
        stations_live = list(machine_live.get("stations") or [])
        for station in (getattr(machine, "stations", None) or []):
            plc_id = str(getattr(station, "plc_id", "") or "").strip()
            if not plc_id or not bool((plc_status.get(plc_id) or {}).get("ok")):
                continue

            station_live = next(
                (
                    item
                    for item in stations_live
                    if str(item.get("plc_id") or "").strip() == plc_id
                    or str(item.get("id") or "").strip() == str(getattr(station, "id", "") or "").strip()
                ),
                {},
            )

            sample = per_plc.setdefault(
                plc_id,
                {
                    "good_count": None,
                    "scrap_count": None,
                    "planned_value": None,
                    "run_value": None,
                    "down_value": None,
                    "oee": None,
                },
            )

            mappings = {
                "good_count": getattr(station, "good_var", None) or "GoodCount",
                "scrap_count": getattr(station, "scrap_var", None) or "ScrapCount",
                "planned_value": getattr(station, "planned_time_var", None) or None,
                "run_value": getattr(station, "run_time_var", None) or None,
                "down_value": getattr(station, "down_time_var", None) or None,
            }

            for sample_key, field_name in mappings.items():
                if not field_name or sample.get(sample_key) is not None:
                    continue
                raw = (values.get(f"{plc_id}.{field_name}") or {}).get("value")
                parsed = _num(raw)
                if parsed is None:
                    continue
                sample[sample_key] = int(parsed) if sample_key.endswith("_count") else float(parsed)

            station_oee = _num(station_live.get("oee"))
            if station_oee is not None:
                sample["oee"] = float(station_oee)

    for plc_id, sample in per_plc.items():
        if now_ms - int(_last_sample_written_ms.get(plc_id) or 0) < _PRODUCTION_SAMPLE_INTERVAL_MS:
            continue

        last_sample = await asyncio.to_thread(get_last_production_sample, plc_id=plc_id)
        if last_sample is not None and _sample_signature(last_sample) == _sample_signature(sample):
            _last_sample_written_ms[plc_id] = now_ms
            continue

        await asyncio.to_thread(
            insert_production_sample,
            plc_id=plc_id,
            ts=datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            tcm=None,
            oee=sample.get("oee"),
            good_count=sample.get("good_count"),
            scrap_count=sample.get("scrap_count"),
            planned_value=sample.get("planned_value"),
            run_value=sample.get("run_value"),
            down_value=sample.get("down_value"),
        )
        _last_sample_written_ms[plc_id] = now_ms

    if now_ms - int(_last_archive_run_ms or 0) >= _ARCHIVE_RUN_INTERVAL_MS:
        await asyncio.to_thread(archive_old_production_samples)
        _last_archive_run_ms = now_ms
