from __future__ import annotations

import asyncio
import json
import time

from dataclasses import dataclass

from fastapi import Depends, FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel, ValidationError

from core.models import Config
from core.storage import load_config, save_config
from core import live
from core import db as db_mod
import core.auth as auth_mod
from core.runtime import write_value

from core.db import (
    init_db,
    get_user,
    user_count_active,
    list_users,
    set_user_active_session,
    clear_user_active_session,
    add_audit_log,
    list_audit_logs,
    list_preventive_alarm_resets,
    list_active_preventive_alarms,
    cleanup_audit_logs,
    clear_all_logs,
    clear_audit_logs,
    clear_preventive_logs,
    delete_user,
    add_chat_message,
    list_chat_messages,
    list_shifts,
    get_current_shift,
    get_current_shift_window,
    get_production_baselines,
    list_production_samples,
    clear_production_samples,
    upsert_shift,
    delete_shift,
    validate_shifts_no_overlap)
from core.auth import verify_password, issue_token, require_role, create_or_update_user, get_current_user, get_optional_current_user, get_auth_secret
from core.preventive_alarms import reset_preventive_alarm
from core.preventive_store import (
    list_plc_entries,
    set_plc_output,
    upsert_alarm,
    delete_alarm)


from io import BytesIO
import csv
from fastapi.responses import StreamingResponse
from openpyxl import Workbook


POLL_INTERVAL_MS = 1000
live.POLL_INTERVAL_MS = POLL_INTERVAL_MS


def _apply_runtime_settings(cfg: Config) -> None:
    runtime_cfg = getattr(cfg, "runtime", None)
    live.set_runtime_intervals(
        live_poll_interval_ms=getattr(runtime_cfg, "live_poll_interval_ms", POLL_INTERVAL_MS),
        production_sample_interval_ms=getattr(runtime_cfg, "production_sample_interval_ms", 10000),
    )
    history_archives_cfg = list(getattr(cfg, "history_archives", None) or [])
    history_archive_cfg = next((item for item in history_archives_cfg if getattr(item, "enabled", False)), None)
    if history_archive_cfg is None:
        history_archive_cfg = getattr(cfg, "history_archive", None)
    db_mod.set_history_archive_config({
        "enabled": getattr(history_archive_cfg, "enabled", False),
        "provider": getattr(history_archive_cfg, "provider", "mysql"),
        "host": getattr(history_archive_cfg, "host", None),
        "port": getattr(history_archive_cfg, "port", 3306),
        "user": getattr(history_archive_cfg, "user", None),
        "password": getattr(history_archive_cfg, "password", None),
        "database": getattr(history_archive_cfg, "database", None),
        "table": getattr(history_archive_cfg, "table", "production_samples_archive"),
        "sqlite_retention_days": getattr(history_archive_cfg, "sqlite_retention_days", 7),
        "batch_size": getattr(history_archive_cfg, "batch_size", 500),
        "archive_interval_ms": getattr(history_archive_cfg, "archive_interval_ms", 60000),
    })
    db_mod.ensure_history_archive_ready()
    live.set_archive_interval_ms(getattr(history_archive_cfg, "archive_interval_ms", 60000))

app = FastAPI(title="Supervisore - Modulare")


@dataclass(frozen=True)
class OperatorScope:
    machine_ids: set[str]
    plc_ids: set[str]


class ShiftIn(BaseModel):
    name: str
    start_time: str  # HH:MM
    end_time: str    # HH:MM
    days_mask: int


async def _broadcast_event(name: str) -> None:
    """Invia un evento leggero su WS per refresh tabelle (debounced lato client)."""
    try:
        await live.broadcast_json({"type": "event", "event": str(name)})
    except Exception:
        pass



# Frontend Angular build
from pathlib import Path

BASE_DIR = Path(__file__).parent.resolve()
ANGULAR_BROWSER_DIR = (BASE_DIR / "frontend-angular" / "dist" / "supervisore-plc-angular" / "browser").resolve()
ANGULAR_INDEX_FILE = ANGULAR_BROWSER_DIR / "index.html"


@app.middleware("http")
async def no_cache_static(request, call_next):
    response = await call_next(request)
    if request.url.path in ("/", "/index.html"):
        response.headers["Cache-Control"] = "no-store"
    return response


def _serve_angular_index() -> FileResponse | None:
    if not ANGULAR_INDEX_FILE.exists():
        return None
    return FileResponse(str(ANGULAR_INDEX_FILE), media_type="text/html")


def _serve_angular_asset(path: str) -> FileResponse | None:
    if not ANGULAR_BROWSER_DIR.exists():
        return None

    rel = str(path or "").lstrip("/").strip()
    if not rel:
        return _serve_angular_index()

    candidate = (ANGULAR_BROWSER_DIR / rel).resolve()
    try:
        candidate.relative_to(ANGULAR_BROWSER_DIR)
    except ValueError:
        return None

    if candidate.is_file():
        return FileResponse(str(candidate))
    return None


def _machine_name_map(cfg: Config) -> dict[str, str]:
    out: dict[str, str] = {}
    for machine in (cfg.machines or []):
        machine_id = str(getattr(machine, "id", "") or "").strip()
        machine_name = str(getattr(machine, "name", "") or "").strip()
        if machine_id:
            out[machine_id] = machine_name or machine_id
    return out


def _friendly_error_message(error: Exception) -> str:
    if isinstance(error, ValidationError):
        try:
            first = (error.errors() or [{}])[0]
            msg = str(first.get("msg") or "").strip()
            if msg.lower().startswith("value error,"):
                msg = msg.split(",", 1)[1].strip()
            if msg:
                return msg
        except Exception:
            pass

    text = str(error or "").strip()
    if text.startswith("1 validation error for Config"):
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        for line in lines:
            lower = line.lower()
            if lower.startswith("value error,"):
                return line.split(",", 1)[1].strip()
    return text or "Errore di validazione configurazione"


def _assigned_machine_ids_from_user_row(user_row: dict | None) -> list[str]:
    if not isinstance(user_row, dict):
        return []
    raw_ids = user_row.get("assigned_machine_ids")
    if isinstance(raw_ids, list):
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in raw_ids:
            value = str(item or "").strip()
            if not value or value in seen:
                continue
            seen.add(value)
            cleaned.append(value)
        if cleaned:
            return cleaned
    single = str(user_row.get("assigned_machine_id") or "").strip()
    return [single] if single else []


def _operator_scope_for_user(user, cfg: Config) -> OperatorScope | None:
    role = str(getattr(user, "role", "") or "").strip().lower()
    if role != "operator":
        return None

    machine_ids = {
        str(item).strip()
        for item in (getattr(user, "assigned_machine_ids", None) or [])
        if str(item).strip()
    }
    if not machine_ids:
        single_machine_id = str(getattr(user, "assigned_machine_id", "") or "").strip()
        if single_machine_id:
            machine_ids.add(single_machine_id)
    if not machine_ids:
        return OperatorScope(machine_ids=set(), plc_ids=set())

    scoped_machines = [
        machine for machine in (cfg.machines or [])
        if str(getattr(machine, "id", "") or "").strip() in machine_ids
    ]
    if not scoped_machines:
        return OperatorScope(machine_ids=machine_ids, plc_ids=set())

    plc_ids = {
        str(getattr(station, "plc_id", "") or "").strip()
        for machine in scoped_machines
        for station in (getattr(machine, "stations", None) or [])
        if str(getattr(station, "plc_id", "") or "").strip()
    }
    return OperatorScope(machine_ids=machine_ids, plc_ids=plc_ids)


def _filter_dashboard_machines_for_scope(cfg: Config, scope: OperatorScope | None) -> list[dict]:
    if scope is None:
        return [m.model_dump(mode="json") for m in (cfg.machines or [])]

    if not scope.machine_ids:
        return []
    return [
        machine.model_dump(mode="json")
        for machine in (cfg.machines or [])
        if str(getattr(machine, "id", "") or "").strip() in scope.machine_ids
    ]


def _filter_preventive_items_for_scope(items: list[dict], scope: OperatorScope | None) -> list[dict]:
    if scope is None:
        return items
    if not scope.plc_ids:
        return []
    return [item for item in items if str(item.get("plc_id") or "").strip() in scope.plc_ids]


def _filter_live_snapshot_for_scope(snapshot: dict, scope: OperatorScope | None) -> dict:
    if scope is None:
        return snapshot

    plc_ids = set(scope.plc_ids)
    values = {
        key: value
        for key, value in dict(snapshot.get("values") or {}).items()
        if str(key).split(".", 1)[0] in plc_ids
    }
    plc_status = {
        key: value
        for key, value in dict(snapshot.get("plc_status") or {}).items()
        if str(key) in plc_ids
    }
    preventive = dict(snapshot.get("preventive_alarms") or {})
    preventive["active"] = _filter_preventive_items_for_scope(list(preventive.get("active") or []), scope)

    machines = dict(snapshot.get("machines") or {})
    filtered_machines = {}
    for machine_id in scope.machine_ids:
        if machine_id in machines:
            filtered_machines[machine_id] = machines[machine_id]

    next_snapshot = dict(snapshot)
    next_snapshot["values"] = values
    next_snapshot["plc_status"] = plc_status
    next_snapshot["preventive_alarms"] = preventive
    next_snapshot["machines"] = filtered_machines
    return next_snapshot


def _live_num(values: dict, plc_id: str, var_name: str | None) -> float | None:
    if not plc_id or not var_name:
        return None
    raw = (values.get(f"{plc_id}.{var_name}") or {}).get("value")
    return float(raw) if isinstance(raw, (int, float)) else None


def _delta(current: float | None, baseline: object) -> float:
    current_value = float(current) if isinstance(current, (int, float)) else 0.0
    baseline_value = float(baseline) if isinstance(baseline, (int, float)) else current_value
    return max(0.0, current_value - baseline_value)


def _cap01(value: float | None) -> float | None:
    if value is None:
        return None
    if value < 0:
        return 0.0
    if value > 1:
        return 1.0
    return value


def _build_shift_dashboard_snapshot(cfg: Config, snapshot: dict, scope: OperatorScope | None, shift_window: dict | None) -> dict:
    if not shift_window:
        return {"now": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime()), "shift": None, "machines": {}}

    scoped_machines = [
        machine for machine in (cfg.machines or [])
        if scope is None or str(getattr(machine, "id", "") or "").strip() in scope.machine_ids
    ]
    plc_ids = [
        str(getattr(station, "plc_id", "") or "").strip()
        for machine in scoped_machines
        for station in (getattr(machine, "stations", None) or [])
        if str(getattr(station, "plc_id", "") or "").strip()
    ]
    baselines = get_production_baselines(plc_ids=plc_ids, at_ts=str(shift_window.get("start_ts") or ""))
    values = dict(snapshot.get("values") or {})

    machines_out: dict[str, dict] = {}
    for machine in scoped_machines:
        stations_out: list[dict] = []
        tot_good = 0
        tot_scrap = 0
        oee_values: list[float] = []
        sum_planned_s = 0.0
        sum_operating_s = 0.0
        sum_ideal_total_s = 0.0

        for station in (getattr(machine, "stations", None) or []):
            plc_id = str(getattr(station, "plc_id", "") or "").strip()
            baseline = baselines.get(plc_id) or {}

            good_name = getattr(station, "good_var", None) or "GoodCount"
            scrap_name = getattr(station, "scrap_var", None) or "ScrapCount"
            good = int(_delta(_live_num(values, plc_id, good_name), baseline.get("good_count")))
            scrap = int(_delta(_live_num(values, plc_id, scrap_name), baseline.get("scrap_count")))
            total = good + scrap

            planned_raw = _delta(
                _live_num(values, plc_id, getattr(station, "planned_time_var", None)),
                baseline.get("planned_value"),
            )
            run_raw = _delta(
                _live_num(values, plc_id, getattr(station, "run_time_var", None)),
                baseline.get("run_value"),
            )
            down_raw = _delta(
                _live_num(values, plc_id, getattr(station, "down_time_var", None)),
                baseline.get("down_value"),
            )

            planned_s = planned_raw * float(getattr(station, "planned_time_scale", 1.0) or 1.0) if getattr(station, "planned_time_var", None) else None
            run_s = run_raw * float(getattr(station, "run_time_scale", 1.0) or 1.0) if getattr(station, "run_time_var", None) else None
            down_s = down_raw * float(getattr(station, "down_time_scale", 1.0) or 1.0) if getattr(station, "down_time_var", None) else None
            ideal_cycle_s = float(getattr(station, "ideal_cycle_time", 0) or 0) or None

            operating_s = None
            if run_s is not None:
                operating_s = max(0.0, run_s)
            elif planned_s is not None and down_s is not None:
                operating_s = max(0.0, planned_s - down_s)

            planned_prod_s = None
            if planned_s is not None:
                planned_prod_s = max(0.0, planned_s)
            elif operating_s is not None and down_s is not None:
                planned_prod_s = max(0.0, operating_s + down_s)

            availability = None
            if planned_prod_s is not None and planned_prod_s > 0 and operating_s is not None:
                availability = _cap01(operating_s / planned_prod_s)

            performance = None
            if operating_s is not None and operating_s > 0 and ideal_cycle_s is not None and ideal_cycle_s > 0 and total > 0:
                performance = _cap01((ideal_cycle_s * float(total)) / operating_s)

            quality = None
            if total > 0:
                quality = _cap01(float(good) / float(total))

            oee = None
            if availability is not None and performance is not None and quality is not None:
                oee = round((availability * performance * quality) * 100.0, 2)
                oee_values.append(float(oee))

            if planned_prod_s is not None:
                sum_planned_s += planned_prod_s
            if operating_s is not None:
                sum_operating_s += operating_s
            if ideal_cycle_s is not None and total > 0:
                sum_ideal_total_s += ideal_cycle_s * float(total)

            tot_good += good
            tot_scrap += scrap
            stations_out.append({
                "id": station.id,
                "name": station.name,
                "plc_id": plc_id,
                "vars": {
                    "good": good_name,
                    "scrap": scrap_name,
                    "cycle_time": getattr(station, "cycle_time_var", None) or "",
                    "planned_time": getattr(station, "planned_time_var", None) or "",
                    "run_time": getattr(station, "run_time_var", None) or "",
                    "down_time": getattr(station, "down_time_var", None) or "",
                    "ideal_cycle": str(getattr(station, "ideal_cycle_time", "") or ""),
                },
                "oee": oee,
                "availability": round(availability * 100.0, 2) if availability is not None else None,
                "performance": round(performance * 100.0, 2) if performance is not None else None,
                "quality": round(quality * 100.0, 2) if quality is not None else None,
                "good": good,
                "scrap": scrap,
                "total": total,
            })

        tot_total = tot_good + tot_scrap
        a_m = _cap01(sum_operating_s / sum_planned_s) if sum_planned_s > 0 else None
        p_m = _cap01(sum_ideal_total_s / sum_operating_s) if sum_operating_s > 0 and sum_ideal_total_s > 0 else None
        q_m = _cap01(float(tot_good) / float(tot_total)) if tot_total > 0 else None
        oee_overall = round((a_m * p_m * q_m) * 100.0, 2) if a_m is not None and p_m is not None and q_m is not None else None
        oee_avg = round(sum(oee_values) / len(oee_values), 2) if oee_values else None

        machines_out[machine.id] = {
            "id": machine.id,
            "name": machine.name,
            "stations": stations_out,
            "totals": {
                "good": tot_good,
                "scrap": tot_scrap,
                "total": tot_good + tot_scrap,
                "oee": round(sum(oee_values), 2) if oee_values else None,
                "oee_avg": oee_avg,
                "oee_weighted": round((tot_good / tot_total) * 100.0, 2) if tot_total > 0 else None,
                "oee_overall": oee_overall,
                "availability": round(a_m * 100.0, 2) if a_m is not None else None,
                "performance": round(p_m * 100.0, 2) if p_m is not None else None,
                "quality": round(q_m * 100.0, 2) if q_m is not None else None,
            },
        }

    return {
        "now": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime()),
        "shift": shift_window,
        "machines": machines_out,
    }

async def _daily_log_cleanup_task() -> None:
    # pulizia 1 volta al giorno (retention 365 gg)
    while True:
        try:
            await asyncio.to_thread(cleanup_audit_logs,
    clear_all_logs, 365)
        except Exception:
            pass
        await asyncio.sleep(24 * 3600)


# ------------------------------------------------------------
# STARTUP
# ------------------------------------------------------------
@app.on_event("startup")
async def on_startup() -> None:
    init_db()
    try:
        _apply_runtime_settings(load_config())
    except Exception:
        pass

    # pulizia log all'avvio
    try:
        await asyncio.to_thread(cleanup_audit_logs,
    clear_all_logs, 365)
    except Exception:
        pass

    # pulizia log giornaliera
    try:
        asyncio.create_task(_daily_log_cleanup_task())
    except Exception:
        pass

    if live.poller_task is None:
        live.poller_task = asyncio.create_task(live.poller_loop())



# ------------------------------------------------------------
# UI
# ------------------------------------------------------------
@app.get("/", response_class=HTMLResponse)
def page():
    angular_index = _serve_angular_index()
    if angular_index is None:
        raise HTTPException(status_code=500, detail="Build Angular non trovata")
    return angular_index


@app.get("/manifest-widget.webmanifest")
def manifest_widget(
    machine: str | None = Query(None),
    station: str | None = Query(None),
    compact: str | None = Query("1"),
):
    machine_id = str(machine or "").strip()
    station_id = str(station or "").strip()
    compact_value = str(compact or "1").strip() or "1"
    machine_name = machine_id
    station_name = station_id

    try:
        cfg = load_config()
        machine_cfg = next(
            (entry for entry in (cfg.machines or []) if str(getattr(entry, "id", "") or "").strip() == machine_id),
            None,
        )
        if machine_cfg is not None:
            machine_name = str(getattr(machine_cfg, "name", "") or "").strip() or machine_id
            if station_id:
                station_cfg = next(
                    (
                        entry
                        for entry in (getattr(machine_cfg, "stations", None) or [])
                        if str(getattr(entry, "id", "") or "").strip() == station_id
                    ),
                    None,
                )
                if station_cfg is not None:
                    station_name = str(getattr(station_cfg, "name", "") or "").strip() or station_id
    except Exception:
        pass

    query_parts: list[str] = []
    if machine_id:
        query_parts.append(f"machine={machine_id}")
    if station_id:
        query_parts.append(f"station={station_id}")
    if compact_value:
        query_parts.append(f"compact={compact_value}")
    query_string = "&".join(query_parts)
    start_url = "/widget"
    if query_string:
        start_url = f"{start_url}?{query_string}"

    widget_name = "Widget PLC"
    widget_short_name = "Widget PLC"
    if machine_id and station_id:
        widget_name = f"Widget {machine_name} {station_name}".strip()
        widget_short_name = f"{machine_name} {station_name}".strip()[:32]
    elif machine_id:
        widget_name = f"Widget {machine_name}".strip()
        widget_short_name = f"Widget {machine_name}".strip()[:32]

    response = JSONResponse({
        "id": start_url,
        "name": widget_name,
        "short_name": widget_short_name,
        "description": "Widget compatto del supervisore PLC per OEE, contatori e allarmi attivi.",
        "lang": "it-IT",
        "dir": "ltr",
        "start_url": start_url,
        "scope": "/widget",
        "display": "standalone",
        "orientation": "any",
        "background_color": "#0f172a",
        "theme_color": "#0f172a",
        "icons": [
            {
                "src": "/icons/icon-192.svg",
                "sizes": "192x192",
                "type": "image/svg+xml",
                "purpose": "any"
            },
            {
                "src": "/icons/icon-512.svg",
                "sizes": "512x512",
                "type": "image/svg+xml",
                "purpose": "any maskable"
            }
        ]
    })
    response.headers["Cache-Control"] = "no-store"
    return response


# ------------------------------------------------------------
# AUTH API (SQLite)
# ------------------------------------------------------------
class LoginReq(BaseModel):
    username: str
    password: str
    force_disconnect: bool = False


class CredReq(BaseModel):
    """Credenziali usate SOLO per azioni critiche (es. reset preventiva).

    Nota: non rilascia token e non scrive log di LOGIN.
    """

    username: str
    password: str


@app.post("/api/login")
async def api_login(payload: LoginReq):
    cfg = load_config()
    init_db()

    if not cfg.auth.enabled:
        raise HTTPException(status_code=400, detail="Auth disabilitata nel config.")

    if user_count_active() == 0:
        raise HTTPException(
            status_code=400,
            detail="Nessun utente presente. Crea il primo utente via /api/users (bootstrap).")

    username = (payload.username or "").strip()
    u = get_user(username)

    # utente inesistente o disattivato
    if not u or int(u.get("is_active", 0)) != 1:
        try:
            add_audit_log(username=username or "-", action="LOGIN_FAIL", entity="auth", detail="Utente inesistente o disattivato")
        except Exception:
            pass
        await _broadcast_event("auditlog_changed")
        raise HTTPException(status_code=401, detail="Credenziali non valide")

    # password errata
    if not verify_password(payload.password, u["password_hash"]):
        try:
            add_audit_log(username=u["username"], action="LOGIN_FAIL", entity="auth", detail="Password errata")
        except Exception:
            pass
        await _broadcast_event("auditlog_changed")
        raise HTTPException(status_code=401, detail="Credenziali non valide")

    existing_session_id = str(u.get("active_session_id") or "").strip()
    existing_session_seen_at = int(u.get("active_session_seen_at") or 0)
    if existing_session_id and auth_mod.is_session_recent(existing_session_seen_at) and not bool(payload.force_disconnect):
        raise HTTPException(status_code=409, detail="ACTIVE_SESSION_EXISTS")

    # login OK
    try:
        add_audit_log(username=u["username"], action="LOGIN", entity="auth", detail="Login riuscito")
    except Exception:
        pass
    await _broadcast_event("auditlog_changed")

    session_id = auth_mod.generate_session_id()
    set_user_active_session(u["username"], session_id, int(time.time()))
    token = issue_token(get_auth_secret(cfg.auth.secret_key), username=u["username"], role=u["role"], session_id=session_id)
    return {"access_token": token, "token_type": "bearer", "role": u["role"]}


@app.post("/api/logout")
async def api_logout(reason: str = Query("manual"), user=Depends(require_role("viewer"))):
    """
    Registra logout nel log (manuale o automatico idle) e restituisce ok.
    reason: manual | idle
    """
    now = int(time.time())
    iat = int(getattr(user, "iat", 0) or 0)
    dur = max(0, now - iat) if iat else 0

    h = dur // 3600
    m = (dur % 3600) // 60
    s = dur % 60
    dur_s = f"{h:d}:{m:02d}:{s:02d}" if h else f"{m:d}:{s:02d}"

    r = (reason or "manual").lower().strip()
    if r == "idle":
        detail = f"Logout automatico (idle). Durata sessione: {dur_s}"
    else:
        detail = f"Logout manuale. Durata sessione: {dur_s}"

    try:
        add_audit_log(username=user.username, action="LOGOUT", entity="auth", detail=detail)
    except Exception:
        pass
    try:
        clear_user_active_session(user.username, getattr(user, "session_id", "") or None)
    except Exception:
        pass

    await _broadcast_event("auditlog_changed")
    return {"ok": True}


class UserUpsertReq(BaseModel):
    username: str
    password: str | None = None   # opzionale (se None o "" non cambia password)
    role: str = "viewer"          # viewer/operator/maintenance/admin
    is_active: int = 1
    assigned_machine_id: str | None = None
    assigned_machine_ids: list[str] | None = None
    idle_timeout_minutes: int | None = None  # 0 o None = disabilitato


@app.get("/api/users")
def api_users_list(_=Depends(require_role("admin"))):
    return {"users": list_users()}


@app.post("/api/users")
async def api_users_upsert(payload: UserUpsertReq, user=Depends(require_role("admin"))):
    if payload.role not in ("viewer", "operator", "maintenance", "admin", "superadmin"):
        raise HTTPException(status_code=400, detail="Non hai permessi per questa modifica")

    # Solo superadmin può creare/promuovere superadmin
    if payload.role == "superadmin" and getattr(user, "role", "") != "superadmin":
        raise HTTPException(status_code=403, detail="Solo superadmin può creare o promuovere un superadmin")

    # Se l'utente target è superadmin, solo un superadmin può modificarlo
    target_existing = get_user(payload.username)
    if target_existing and str(target_existing.get("role") or "") == "superadmin" and getattr(user, "role", "") != "superadmin":
        raise HTTPException(status_code=403, detail="Solo superadmin può modificare un superadmin")

    if payload.is_active not in (0, 1):
        raise HTTPException(status_code=400, detail="is_active deve essere 0 o 1")

    init_db()
    existed = bool(get_user(payload.username))

    # idle timeout per utente: None = lascia invariato; 0 = disabilita
    idle_val = payload.idle_timeout_minutes
    if idle_val is not None and int(idle_val) < 0:
        raise HTTPException(status_code=400, detail="idle_timeout_minutes deve essere >= 0")

    assigned_machine_ids = [
        value for value in {
            str(machine_id or "").strip()
            for machine_id in (payload.assigned_machine_ids or [])
        }
        if value
    ]
    legacy_machine_id = (payload.assigned_machine_id or "").strip() or None
    if payload.role == "operator":
        cfg = load_config()
        machine_ids = {str(m.id or "").strip() for m in (cfg.machines or [])}
        if not assigned_machine_ids and legacy_machine_id:
            assigned_machine_ids = [legacy_machine_id]
        invalid_machine_ids = [machine_id for machine_id in assigned_machine_ids if machine_id not in machine_ids]
        if invalid_machine_ids:
            raise HTTPException(status_code=400, detail="Macchine associate non valide")
    else:
        assigned_machine_ids = []

    assigned_machine_id = assigned_machine_ids[0] if assigned_machine_ids else None

    create_or_update_user(
        username=payload.username,
        password=payload.password,
        role=payload.role,
        is_active=int(payload.is_active),
        assigned_machine_id=assigned_machine_id,
        assigned_machine_ids=assigned_machine_ids,
        idle_timeout_minutes=(None if idle_val is None else int(idle_val)))

    try:
        add_audit_log(
            username=user.username,
            action="USER_UPSERT",
            entity="user",
            detail=f"{'UPDATE' if existed else 'CREATE'} username={payload.username} role={payload.role} active={payload.is_active} machines={','.join(assigned_machine_ids) or '-'}")
    except Exception:
        pass

    await _broadcast_event("users_changed")
    await _broadcast_event("auditlog_changed")
    return {"ok": True}




@app.delete("/api/users/{username}")
async def api_users_delete(username: str, user=Depends(require_role("admin"))):
    # blocca eliminazione di se stessi (evita lockout)
    if username == user.username:
        raise HTTPException(status_code=400, detail="Non puoi eliminare il tuo utente.")
    # Solo superadmin può eliminare un superadmin
    target = get_user(username)
    if target and str(target.get("role") or "") == "superadmin" and getattr(user, "role", "") != "superadmin":
        raise HTTPException(status_code=403, detail="Solo superadmin può eliminare un superadmin")

    try:
        ok = delete_user(username)
        if not ok:
            raise HTTPException(status_code=404, detail="Utente non trovato")

        try:
            add_audit_log(username=user.username, action="USER_DELETE", entity=username, detail="Utente eliminato")
        except Exception:
            pass

        await _broadcast_event("users_changed")
        await _broadcast_event("auditlog_changed")
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=_friendly_error_message(e))



@app.get("/api/me")
def api_me(user=Depends(get_current_user)):
    cfg = load_config()

    if not cfg.auth.enabled:
        return {"auth_enabled": False, "username": None, "role": None}

    if user is None:
        return {"auth_enabled": True, "username": None, "role": None}

    # include per-user idle timeout so the frontend can start the idle timer
    try:
        u = get_user(user.username) or {}
        idle = u.get("idle_timeout_minutes", 0)
        assigned_machine_ids = _assigned_machine_ids_from_user_row(u)
        assigned_machine_id = assigned_machine_ids[0] if assigned_machine_ids else None
    except Exception:
        idle = 0
        assigned_machine_ids = []
        assigned_machine_id = None

    return {
        "auth_enabled": True,
        "username": user.username,
        "role": user.role,
        "assigned_machine_id": assigned_machine_id,
        "assigned_machine_ids": assigned_machine_ids,
        "idle_timeout_minutes": idle,
    }


# ------------------------------------------------------------
# CONFIG API (admin only)
# ------------------------------------------------------------
@app.get("/api/config")
def api_get_config(_=Depends(require_role("admin"))):
    cfg = load_config()
    data = cfg.model_dump(mode="json")  # fix IPv4Address serialization
    if isinstance(data.get("auth"), dict):
        data["auth"].pop("secret_key", None)
    return JSONResponse(data)


# ------------------------------------------------------------
# MACHINES API (admin only)
# ------------------------------------------------------------
@app.get("/api/machines")
def api_get_machines(_=Depends(require_role("admin"))):
    cfg = load_config()
    return {"machines": [m.model_dump(mode="json") for m in (cfg.machines or [])]}


@app.get("/api/dashboard/machines")
def api_get_dashboard_machines(user=Depends(get_optional_current_user)):
    """Espone alla home solo l'anagrafica macchine/stazioni necessaria ai gauge."""
    cfg = load_config()
    scope = _operator_scope_for_user(user, cfg) if user is not None else None
    return {"machines": _filter_dashboard_machines_for_scope(cfg, scope)}


@app.get("/api/dashboard/current-shift")
async def api_dashboard_current_shift(user=Depends(get_current_user)):
    cfg = load_config()
    scope = _operator_scope_for_user(user, cfg) if user is not None else None
    shift_window = get_current_shift_window()
    async with live.snapshot_lock:
        snapshot = dict(live.latest_snapshot or {})
    filtered_snapshot = _filter_live_snapshot_for_scope(snapshot, scope)
    return _build_shift_dashboard_snapshot(cfg, filtered_snapshot, scope, shift_window)


@app.get("/api/history/production")
def api_history_production(
    hours: int = Query(24, ge=1, le=24 * 30),
    machine_id: str | None = Query(None),
    plc_id: str | None = Query(None),
    shift_id: int | None = Query(None),
    since: str | None = Query(None),
    until: str | None = Query(None),
    user=Depends(get_optional_current_user),
):
    def _parse_db_ts(value: str) -> time.struct_time | None:
        try:
            return time.strptime(str(value), "%Y-%m-%d %H:%M:%S")
        except Exception:
            return None

    def _shift_matches(shift: dict, row_dt) -> bool:
        try:
            start_h, start_m = [int(x) for x in str(shift.get("start_time") or "").split(":", 1)]
            end_h, end_m = [int(x) for x in str(shift.get("end_time") or "").split(":", 1)]
            mask = int(shift.get("days_mask", 0) or 0)
        except Exception:
            return False

        current_day = int(row_dt.weekday())
        current_min = int(row_dt.hour) * 60 + int(row_dt.minute)
        start_min = start_h * 60 + start_m
        end_min = end_h * 60 + end_m

        if start_min == end_min:
            return False
        if start_min < end_min:
            return bool(mask & (1 << current_day)) and start_min <= current_min < end_min
        if (mask & (1 << current_day)) and current_min >= start_min:
            return True
        previous_day = (current_day - 1) % 7
        return bool(mask & (1 << previous_day)) and current_min < end_min

    cfg = load_config()
    scope = _operator_scope_for_user(user, cfg) if user is not None else None
    shifts = list_shifts()

    machine_map: dict[str, dict[str, str]] = {}
    plc_to_machine: dict[str, dict[str, str]] = {}
    for machine in (cfg.machines or []):
        mid = str(getattr(machine, "id", "") or "").strip()
        mname = str(getattr(machine, "name", "") or "").strip()
        if not mid:
            continue
        machine_map[mid] = {"id": mid, "name": mname or mid}
        for station in (getattr(machine, "stations", None) or []):
            pid = str(getattr(station, "plc_id", "") or "").strip()
            if pid:
                plc_to_machine[pid] = {"id": mid, "name": mname or mid}

    selected_machine_id = str(machine_id or "").strip()
    selected_plc_id = str(plc_id or "").strip()

    allowed_plc_ids = {
        str(getattr(plc, "id", "") or "").strip()
        for plc in (cfg.plcs or [])
        if str(getattr(plc, "id", "") or "").strip()
    }
    if scope is not None:
        allowed_plc_ids &= set(scope.plc_ids)

    if selected_machine_id:
        machine_plc_ids = {
            str(getattr(station, "plc_id", "") or "").strip()
            for machine in (cfg.machines or [])
            if str(getattr(machine, "id", "") or "").strip() == selected_machine_id
            for station in (getattr(machine, "stations", None) or [])
            if str(getattr(station, "plc_id", "") or "").strip()
        }
        allowed_plc_ids &= machine_plc_ids

    if selected_plc_id:
        if selected_plc_id not in allowed_plc_ids:
            allowed_plc_ids = set()
        else:
            allowed_plc_ids = {selected_plc_id}

    since_ts = _norm_dt(since)
    until_ts = _norm_dt(until)
    if not since_ts:
        since_ts = time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(time.time() - (int(hours) * 3600)))
    rows = list_production_samples(
        plc_ids=sorted(allowed_plc_ids),
        since_ts=since_ts,
        until_ts=until_ts,
        limit=12000,
    )

    selected_shift = None
    if shift_id is not None:
        selected_shift = next((shift for shift in shifts if int(shift.get("id") or 0) == int(shift_id)), None)

    items: list[dict] = []
    for row in rows:
        parsed = _parse_db_ts(str(row.get("ts") or ""))
        if selected_shift is not None:
            if parsed is None:
                continue
            from datetime import datetime
            row_dt = datetime(
                parsed.tm_year, parsed.tm_mon, parsed.tm_mday,
                parsed.tm_hour, parsed.tm_min, parsed.tm_sec,
            )
            if not _shift_matches(selected_shift, row_dt):
                continue

        pid = str(row.get("plc_id") or "").strip()
        machine_info = plc_to_machine.get(pid) or {"id": "", "name": ""}
        good_count = row.get("good_count")
        scrap_count = row.get("scrap_count")
        total_count = 0
        for value in (good_count, scrap_count):
            if isinstance(value, (int, float)):
                total_count += int(value)
        items.append({
            **row,
            "machine_id": machine_info["id"],
            "machine_name": machine_info["name"],
            "total_count": total_count,
        })

    available_plcs = [
        {
            "id": pid,
            "machine_id": (plc_to_machine.get(pid) or {}).get("id", ""),
            "machine_name": (plc_to_machine.get(pid) or {}).get("name", ""),
        }
        for pid in sorted(allowed_plc_ids if (selected_machine_id or selected_plc_id) else (
            set(scope.plc_ids) if scope is not None else allowed_plc_ids
        ))
    ]

    available_machine_ids = {
        info["id"]
        for pid, info in plc_to_machine.items()
        if pid in (set(scope.plc_ids) if scope is not None else set(plc_to_machine.keys()))
        and info.get("id")
    }
    available_machines = [
        machine_map[mid]
        for mid in sorted(available_machine_ids)
        if mid in machine_map
    ]

    return {
        "hours": int(hours),
        "since_ts": since_ts,
        "until_ts": until_ts,
        "items": items,
        "machines": available_machines,
        "plcs": available_plcs,
        "shifts": shifts,
    }


@app.post("/api/history/production/clear")
def api_history_production_clear(user=Depends(require_role("admin"))):
    clear_production_samples()
    try:
        add_audit_log(
            username=getattr(user, "username", None),
            action="HISTORY_PRODUCTION_CLEAR",
            entity="production_samples",
            detail="Campioni storico produzione azzerati",
        )
    except Exception:
        pass
    return {"ok": True}


@app.post("/api/machines")
async def api_set_machines(payload: dict, user=Depends(require_role("admin"))):
    """Aggiorna SOLO la sezione machines mantenendo la configurazione PLC."""
    try:
        machines = payload.get("machines")
        if machines is None:
            raise ValueError("Payload deve contenere 'machines'")

        cfg = load_config()
        data = cfg.model_dump(mode="json")
        data["machines"] = machines

        new_cfg = Config.model_validate(data)
        save_config(new_cfg)

        try:
            add_audit_log(username=user.username, action="MACHINES_SAVE", entity="machines", detail="Configurazione macchine salvata")
        except Exception:
            pass

        await _broadcast_event("config_changed")
        await _broadcast_event("auditlog_changed")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=400, detail=_friendly_error_message(e))





@app.get("/api/shifts")
def api_list_shifts(_user=Depends(auth_mod.require_role("viewer"))):
    return {"shifts": list_shifts()}


@app.get("/api/shifts/current")
def api_current_shift():
    current = get_current_shift_window()
    return {
        "now": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime()),
        "shift": current,
    }


@app.post("/api/shifts")
def api_create_shift(body: ShiftIn, user=Depends(auth_mod.require_role("admin"))):
    current = list_shifts()
    new_list = current + [body.model_dump()]
    ok, msg = validate_shifts_no_overlap(new_list)
    if not ok:
        raise HTTPException(status_code=400, detail=msg or "Turni sovrapposti")

    new_id = upsert_shift(
        shift_id=None,
        name=body.name.strip(),
        start_time=body.start_time,
        end_time=body.end_time,
        days_mask=body.days_mask,
    )
    add_audit_log(
        username=getattr(user, "username", None),
        action="SHIFT_CREATE",
        entity="shift_def",
        detail=json.dumps({"id": new_id, **body.model_dump()}),
    )
    return {"ok": True, "id": new_id}


@app.put("/api/shifts/{shift_id}")
def api_update_shift(shift_id: int, body: ShiftIn, user=Depends(auth_mod.require_role("admin"))):
    current = [s for s in list_shifts() if int(s["id"]) != int(shift_id)]
    new_list = current + [dict(id=int(shift_id), **body.model_dump())]
    ok, msg = validate_shifts_no_overlap(new_list)
    if not ok:
        raise HTTPException(status_code=400, detail=msg or "Turni sovrapposti")

    upsert_shift(
        shift_id=int(shift_id),
        name=body.name.strip(),
        start_time=body.start_time,
        end_time=body.end_time,
        days_mask=body.days_mask,
    )
    add_audit_log(
        username=getattr(user, "username", None),
        action="SHIFT_UPDATE",
        entity="shift_def",
        detail=json.dumps({"id": int(shift_id), **body.model_dump()}),
    )
    return {"ok": True}


@app.delete("/api/shifts/{shift_id}")
def api_delete_shift(shift_id: int, user=Depends(auth_mod.require_role("admin"))):
    delete_shift(shift_id=int(shift_id))
    add_audit_log(
        username=getattr(user, "username", None),
        action="SHIFT_DELETE",
        entity="shift_def",
        detail=json.dumps({"id": int(shift_id)}),
    )
    return {"ok": True}




@app.post("/api/config")
async def api_set_config(payload: dict, user=Depends(require_role("admin"))):
    try:
        cfg = Config.model_validate(payload)
        save_config(cfg)
        _apply_runtime_settings(cfg)

        try:
            add_audit_log(username=user.username, action="CONFIG_SAVE", entity="config", detail="Config salvata")
        except Exception:
            pass

        await _broadcast_event("config_changed")
        await _broadcast_event("auditlog_changed")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=400, detail=_friendly_error_message(e))
# ------------------------------------------------------------
# WRITE API

# ------------------------------------------------------------
# WRITE API (operator+)
# ------------------------------------------------------------
class WriteReq(BaseModel):
    plc_id: str
    var_name: str
    value: object


@app.post("/api/write")
async def api_write(payload: WriteReq, user=Depends(require_role("operator"))):
    try:
        await asyncio.to_thread(write_value, payload.plc_id, payload.var_name, payload.value)

        # LOG write
        try:
            add_audit_log(
                username=user.username,
                action="VAR_WRITE",
                entity=f"{payload.plc_id}.{payload.var_name}",
                detail=f"value={payload.value}")
        except Exception:
            pass

        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# ------------------------------------------------------------
# PLC META (operator+)
# ------------------------------------------------------------


@app.get("/api/plcs/meta")
def api_plcs_meta(user=Depends(require_role("operator"))):
    """Ritorna metadati PLC e dm_fields (per UI gestione allarmi preventiva)."""
    cfg = load_config()
    items = []
    for plc in (cfg.plcs or []):
        items.append(
            {
                "id": plc.id,
                "dm_fields": [
                    {
                        "name": f.name,
                        "data_type": f.data_type,
                        "access": f.access,
                        "dm": f.dm,
                    }
                    for f in (plc.dm_fields or [])
                ],
            }
        )
    return {"plcs": items}


# ✅ SOLUZIONE 1: GET compatibile (querystring) come V1
@app.get("/api/write")
async def api_write_get(
    plc_id: str = Query(...),
    name: str = Query(...),
    value: str = Query(...),
    user=Depends(require_role("operator"))):
    try:
        await asyncio.to_thread(write_value, plc_id, name, value)

        # LOG write
        try:
            add_audit_log(
                username=user.username,
                action="VAR_WRITE",
                entity=f"{plc_id}.{name}",
                detail=f"value={value}")
        except Exception:
            pass

        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# ------------------------------------------------------------
# LOG API (admin)
# ------------------------------------------------------------
@app.get("/api/logs")
def api_logs(
    limit: int = 200,
    offset: int = 0,
    q: str | None = None,
    since: str | None = None,
    until: str | None = None,
    _=Depends(require_role("admin"))):
    try:
        def _norm_dt(s: str | None) -> str | None:
            if not s:
                return None
            v = str(s).strip()
            if not v:
                return None
            # supporta input HTML datetime-local: YYYY-MM-DDTHH:MM
            v = v.replace("T", " ")
            # se manca i secondi, aggiungi :00
            if len(v) == 16:  # YYYY-MM-DD HH:MM
                v = v + ":00"
            return v

        return list_audit_logs(
            limit=limit,
            offset=offset,
            q=q,
            since_ts=_norm_dt(since),
            until_ts=_norm_dt(until))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/api/logs/clear")
async def api_logs_clear(user=Depends(require_role("superadmin"))):
    """Azzera completamente i log (audit + reset preventiva). Solo superadmin."""
    try:
        init_db()
        counts = clear_all_logs()
        # Il primo log dopo azzeramento deve essere questo
        add_audit_log(username=user.username, action="LOGS_CLEARED", entity="*", detail=f"Log azzerati completamente da {user.username}")
        try:
            await _broadcast_event("auditlog_changed")
            await _broadcast_event("prevmanage_changed")
        except Exception:
            pass
        return {"ok": True, **counts}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))





@app.post("/api/logs/audit/clear")
async def api_audit_logs_clear(user=Depends(require_role("superadmin"))):
    """Azzera solo i log Audit. Solo superadmin."""
    try:
        init_db()
        counts = clear_audit_logs(username=user.username)
        try:
            await _broadcast_event("auditlog_changed")
        except Exception:
            pass
        return {"ok": True, **counts}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/preventive/logs/clear")
async def api_preventive_logs_clear(user=Depends(require_role("superadmin"))):
    """Azzera solo il log Allarmi Preventiva. Solo superadmin."""
    try:
        init_db()
        counts = clear_preventive_logs(username=user.username)
        try:
            await _broadcast_event("auditlog_changed")
        except Exception:
            pass
        return {"ok": True, **counts}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# ------------------------------------------------------------
# PREVENTIVE ALARMS API
# ------------------------------------------------------------


@app.get("/api/preventive/active")
def api_prev_active(user=Depends(get_optional_current_user)):
    """Lista allarmi preventiva attivi (visibile a tutti)."""
    try:
        init_db()
        cfg = load_config()
        scope = _operator_scope_for_user(user, cfg) if user is not None else None
        items = list_active_preventive_alarms(limit=500)
        return {"items": _filter_preventive_items_for_scope(items, scope)}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))



@app.post("/api/preventive/{alarm_id}/reset")
def api_prev_reset(
    alarm_id: str,
    user=Depends(require_role("operator"))):
    """Reset (ACK) di un allarme preventiva. Richiede login (operator/maintenance/admin)."""
    try:
        init_db()
        reset_preventive_alarm(alarm_id=alarm_id, username=user.username)
        add_audit_log(username=user.username, action="PREV_ALARM_RESET", entity=alarm_id, detail="Reset preventiva")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))



@app.post("/api/preventive/{alarm_id}/reset_with_creds")
def api_prev_reset_with_creds(alarm_id: str, payload: CredReq):
    """Reset (ACK) di un allarme preventiva con credenziali inserite al momento.

    Requisito UX:
    - Deve chiedere sempre le credenziali anche se già loggato.
    - Le credenziali NON devono effettuare /api/login (quindi niente token, niente log LOGIN).
    """

    try:
        init_db()
        u = get_user(payload.username)
        if not u or int(u.get("is_active", 0)) != 1:
            raise HTTPException(status_code=401, detail="Credenziali non valide")
        if not verify_password(payload.password, u["password_hash"]):
            raise HTTPException(status_code=401, detail="Credenziali non valide")

        role = auth_mod.normalize_role(str(u.get("role") or "viewer"))
        if role not in ("operator", "maintenance", "admin", "superadmin"):
            raise HTTPException(status_code=403, detail="Permessi insufficienti")

        reset_preventive_alarm(alarm_id=alarm_id, username=u["username"])
        try:
            add_audit_log(username=u["username"], action="PREV_ALARM_RESET", entity=alarm_id, detail="Reset preventiva")
        except Exception:
            pass
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))



@app.get("/api/preventive/logs")
def api_prev_logs(
    limit: int = 200,
    offset: int = 0,
    q: str | None = None,
    since: str | None = None,
    until: str | None = None,
    _=Depends(require_role("operator"))):
    """Log reset allarmi preventiva (operator/maintenance/admin)."""
    try:
        def _norm_dt(s: str | None) -> str | None:
            if not s:
                return None
            v = str(s).strip()
            if not v:
                return None
            v = v.replace("T", " ")
            if len(v) == 16:
                v = v + ":00"
            return v

        return list_preventive_alarm_resets(
            limit=limit,
            offset=offset,
            q=q,
            since_ts=_norm_dt(since),
            until_ts=_norm_dt(until))
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


# ------------------------------------------------------------
# PREVENTIVE ALARMS CONFIG (CRUD) - operator+ (admin/operator/maintenance)
# ------------------------------------------------------------


@app.get("/api/preventive/config")
def api_prev_config(user=Depends(require_role("operator"))):
    """Ritorna configurazione allarmi preventiva per PLC (da file JSON)."""
    try:
        return {"plcs": list_plc_entries()}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


class PrevOutputReq(BaseModel):
    var: str
    on_value: int = 1
    off_value: int = 0


@app.post("/api/preventive/config/{plc_id}/output")
async def api_prev_set_output(plc_id: str, payload: PrevOutputReq, user=Depends(require_role("operator"))):
    try:
        set_plc_output(plc_id, var=payload.var, on_value=payload.on_value, off_value=payload.off_value)
        try:
            add_audit_log(username=user.username, action="PREV_OUTPUT_SET", entity=plc_id, detail=f"var={payload.var}")
        except Exception:
            pass

        await _broadcast_event("prevmanage_changed")
        await _broadcast_event("auditlog_changed")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
class PrevAlarmReq(BaseModel):
    id: str
    source_var: str
    pre_alarm_value: int | None = None
    trigger_value: int
    text: str
    tag: str = "maintenance"  # maintenance|production
    enabled: bool = True
    reset_source_on_ack: bool = False
@app.post("/api/preventive/config/{plc_id}/alarms")
async def api_prev_alarm_upsert(plc_id: str, payload: PrevAlarmReq, user=Depends(require_role("operator"))):
    """Crea o aggiorna un allarme preventiva per PLC."""
    try:
        out = upsert_alarm(plc_id, payload.model_dump())
        try:
            add_audit_log(username=user.username, action="PREV_ALARM_UPSERT", entity=out.get("id"), detail=f"plc={plc_id}")
        except Exception:
            pass

        await _broadcast_event("prevmanage_changed")
        await _broadcast_event("auditlog_changed")
        return {"ok": True, "alarm": out}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))



@app.delete("/api/preventive/config/{plc_id}/alarms/{alarm_id}")
async def api_prev_alarm_delete(plc_id: str, alarm_id: str, user=Depends(require_role("operator"))):
    """Elimina un allarme preventiva (admin/operator/maintenance)."""
    try:
        delete_alarm(plc_id, alarm_id)
        try:
            add_audit_log(username=user.username, action="PREV_ALARM_DELETE", entity=alarm_id, detail=f"plc={plc_id}")
        except Exception:
            pass

        await _broadcast_event("prevmanage_changed")
        await _broadcast_event("auditlog_changed")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))
# ------------------------------------------------------------
# EXPORT LOGS (CSV / XLSX)

# ------------------------------------------------------------
# EXPORT LOGS (CSV / XLSX)
# ------------------------------------------------------------


def _norm_dt(s: str | None) -> str | None:
    if not s:
        return None
    v = str(s).strip()
    if not v:
        return None
    v = v.replace("T", " ")
    if len(v) == 16:
        v = v + ":00"
    return v


@app.get("/api/logs/export")
def api_logs_export(
    fmt: str = Query("csv"),
    q: str | None = None,
    since: str | None = None,
    until: str | None = None,
    _=Depends(require_role("admin"))):
    """Esporta Audit logs filtrati in CSV o XLSX (admin)."""
    data = list_audit_logs(limit=50000, offset=0, q=q, since_ts=_norm_dt(since), until_ts=_norm_dt(until))
    items = data.get("items") or []

    fmt = (fmt or "csv").lower().strip()
    if fmt not in ("csv", "xlsx", "xls"):
        raise HTTPException(status_code=400, detail="fmt deve essere csv o xlsx")

    if fmt == "csv":
        def gen():
            out = BytesIO()
            out.write("ts;username;action;entity;detail\n".encode("utf-8"))
            for r in items:
                row = [r.get("ts", ""), r.get("username", ""), r.get("action", ""), r.get("entity", ""), r.get("detail", "")]
                # csv con ; e escape semplice
                line = ";".join([str(x).replace("\n", " ").replace(";", ",") for x in row]) + "\n"
                out.write(line.encode("utf-8"))
            out.seek(0)
            yield from out

        headers = {"Content-Disposition": "attachment; filename=audit_logs.csv"}
        return StreamingResponse(gen(), media_type="text/csv; charset=utf-8", headers=headers)

    wb = Workbook()
    ws = wb.active
    ws.title = "audit_logs"
    ws.append(["ts", "username", "action", "entity", "detail"])
    for r in items:
        ws.append([r.get("ts", ""), r.get("username", ""), r.get("action", ""), r.get("entity", ""), r.get("detail", "")])
    bio = BytesIO()
    wb.save(bio)
    bio.seek(0)
    headers = {"Content-Disposition": "attachment; filename=audit_logs.xlsx"}
    return StreamingResponse(bio, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers=headers)



@app.get("/api/preventive/logs/export")
def api_prev_logs_export(
    fmt: str = Query("csv"),
    q: str | None = None,
    since: str | None = None,
    until: str | None = None,
    _=Depends(require_role("operator"))):
    """Esporta log eventi preventiva filtrati in CSV o XLSX (operator+)."""
    data = list_preventive_alarm_resets(limit=50000, offset=0, q=q, since_ts=_norm_dt(since), until_ts=_norm_dt(until))
    items = data.get("items") or []

    fmt = (fmt or "csv").lower().strip()
    if fmt not in ("csv", "xlsx", "xls"):
        raise HTTPException(status_code=400, detail="fmt deve essere csv o xlsx")

    if fmt == "csv":
        def gen():
            out = BytesIO()
            out.write("ts;username;alarm_id;plc_id;event;tag;text\n".encode("utf-8"))
            for r in items:
                row = [r.get("ts", ""), r.get("username", ""), r.get("alarm_id", ""), r.get("plc_id", ""), r.get("event", ""), r.get("tag", ""), r.get("text", "")]
                line = ";".join([str(x).replace("\n", " ").replace(";", ",") for x in row]) + "\n"
                out.write(line.encode("utf-8"))
            out.seek(0)
            yield from out

        headers = {"Content-Disposition": "attachment; filename=preventive_alarm_logs.csv"}
        return StreamingResponse(gen(), media_type="text/csv; charset=utf-8", headers=headers)

    wb = Workbook()
    ws = wb.active
    ws.title = "preventive_alarm_logs"
    ws.append(["ts", "username", "alarm_id", "plc_id", "event", "tag", "text"])
    for r in items:
        ws.append([r.get("ts", ""), r.get("username", ""), r.get("alarm_id", ""), r.get("plc_id", ""), r.get("event", ""), r.get("tag", ""), r.get("text", "")])
    bio = BytesIO()
    wb.save(bio)
    bio.seek(0)
    headers = {"Content-Disposition": "attachment; filename=preventive_alarm_logs.xlsx"}
    return StreamingResponse(bio, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers=headers)


# ------------------------------------------------------------
# LIVE WEBSOCKET
# ------------------------------------------------------------

# ------------------------------------------------------------
# CHAT (WebSocket)
# ------------------------------------------------------------
_chat_clients: set[WebSocket] = set()
_chat_last_sent: dict[str, float] = {}

def _ws_get_token(ws: WebSocket) -> str:
    # token via query ?token=... (usiamo sessionStorage/localStorage sul client)
    try:
        return (ws.query_params.get("token") or "").strip()
    except Exception:
        return ""


def _resolve_ws_user(ws: WebSocket, cfg: Config) -> dict | None:
    tok = _ws_get_token(ws)
    tok = (tok or "").strip().strip('"').strip("'")
    if tok.lower().startswith("bearer "):
        tok = tok[7:].strip()
    if not tok:
        return None

    payload = auth_mod.decode_token(auth_mod.get_auth_secret(cfg.auth.secret_key), tok)
    username = str(payload.get("sub") or "")
    role = str(payload.get("role") or "viewer")
    if not username:
        raise HTTPException(status_code=401, detail="username_missing")

    u = get_user(username)
    if not u or int(u.get("is_active", 0)) != 1:
        raise HTTPException(status_code=401, detail=f"user_inactive:{username}")

    auth_mod.ensure_token_session(payload, u)
    assigned_machine_ids = _assigned_machine_ids_from_user_row(u)
    return {
        "username": username,
        "role": role,
        "assigned_machine_id": assigned_machine_ids[0] if assigned_machine_ids else "",
        "assigned_machine_ids": assigned_machine_ids,
    }

async def _chat_broadcast(payload: dict) -> None:
    dead = []
    for c in list(_chat_clients):
        try:
            await c.send_json(payload)
        except Exception:
            dead.append(c)
    for c in dead:
        try:
            _chat_clients.discard(c)
        except Exception:
            pass

@app.websocket("/ws/chat")
async def ws_chat(ws: WebSocket):
    await ws.accept()

    cfg = load_config()
    init_db()

    # Auth: se auth è abilitata, richiedi token
    user = None
    if cfg.auth.enabled:
        if not _ws_get_token(ws):
            await ws.close(code=1008, reason="token_missing")
            return
        try:
            user = _resolve_ws_user(ws, cfg)
        except Exception as e:
            try:
                detail = getattr(e, "detail", str(e))
            except Exception:
                detail = str(e)
            print(f"[CHAT] token invalid: {detail}")
            await ws.close(code=1008, reason=f"token_invalid:{detail}")
            return
    else:
        # auth disabilitata: utente anonimo
        user = {"username": "anon", "role": "admin"}

    _chat_clients.add(ws)

    # invia history (ultimi 500)
    try:
        hist = list_chat_messages(500)
        machine_names = _machine_name_map(cfg)
        for item in hist:
            machine_id = str(item.get("assigned_machine_id") or "").strip()
            item["line_name"] = machine_names.get(machine_id, machine_id)
        await ws.send_json({"type": "history", "messages": hist})
    except Exception:
        pass

    try:
        while True:
            msg = await ws.receive_json()
            if not isinstance(msg, dict):
                continue
            text = str(msg.get("text") or "").strip()
            if not text:
                continue
            # limita lunghezza
            if len(text) > 500:
                text = text[:500]

            # rate limit: 1 msg/sec per utente
            import time as _time
            un = str(user.get("username") or "anon")
            now = float(_time.time())
            last = float(_chat_last_sent.get(un) or 0.0)
            if now - last < 1.0:
                continue
            _chat_last_sent[un] = now

            # salva e broadcast
            try:
                chat_id = add_chat_message(un, text)
            except Exception:
                chat_id = 0

            payload = {
                "type": "chat",
                "id": int(chat_id or 0),
                "ts": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
                "username": un,
                "role": str(user.get("role") or ""),
                "assigned_machine_id": str(user.get("assigned_machine_id") or ""),
                "line_name": _machine_name_map(cfg).get(str(user.get("assigned_machine_id") or "").strip(), str(user.get("assigned_machine_id") or "").strip()),
                "message": text,
            }
            await _chat_broadcast(payload)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
        try:
            _chat_clients.discard(ws)
        except Exception:
            pass


@app.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    await ws.accept()

    cfg = load_config()
    scope = None
    use_shared_broadcast = True

    if cfg.auth.enabled and _ws_get_token(ws):
        try:
            user = _resolve_ws_user(ws, cfg)
            scope = _operator_scope_for_user(type("WsUser", (), user)(), cfg) if user else None
            if scope is not None:
                use_shared_broadcast = False
        except Exception as e:
            try:
                detail = getattr(e, "detail", str(e))
            except Exception:
                detail = str(e)
            await ws.close(code=1008, reason=f"token_invalid:{detail}")
            return

    if use_shared_broadcast:
        async with live.ws_lock:
            live.ws_clients.add(ws)

    async with live.snapshot_lock:
        snap = live.latest_snapshot

    try:
        payload = _filter_live_snapshot_for_scope(snap, scope)
        await ws.send_text(json.dumps(payload, ensure_ascii=False))
    except Exception:
        pass

    try:
        last_ts = int((snap or {}).get("timestamp_ms") or 0)
        while True:
            if use_shared_broadcast:
                await asyncio.sleep(60)
                continue

            await asyncio.sleep(1.0)
            async with live.snapshot_lock:
                current = live.latest_snapshot
            current_ts = int((current or {}).get("timestamp_ms") or 0)
            if current_ts == last_ts:
                continue
            last_ts = current_ts
            payload = _filter_live_snapshot_for_scope(current, scope)
            await ws.send_text(json.dumps(payload, ensure_ascii=False))
    except WebSocketDisconnect:
        pass
        if use_shared_broadcast:
            async with live.ws_lock:
                live.ws_clients.discard(ws)


@app.get("/{full_path:path}")
def spa_assets(full_path: str):
    asset = _serve_angular_asset(full_path)
    if asset is not None:
        return asset

    angular_index = _serve_angular_index()
    if angular_index is None:
        raise HTTPException(status_code=404, detail="Not found")
    return angular_index
