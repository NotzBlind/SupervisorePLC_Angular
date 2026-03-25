from __future__ import annotations

import json
from pathlib import Path
from typing import List

from .storage import load_config


APP_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = APP_DIR / "data"
STORE_PATH = DATA_DIR / "preventive_alarms.json"


def _default_plc_entry() -> dict:
    # output var va configurata in UI; lasciamo default "" per evitare scritture inattese.
    return {
        "alarm_output": {"var": "", "on_value": 1, "off_value": 0},
        "alarms": [],
    }


def _ensure_store_shape(data: dict) -> dict:
    """Assicura che lo store abbia una chiave per ogni PLC presente nel config."""
    cfg = load_config()
    out = dict(data or {})
    for plc in (cfg.plcs or []):
        if plc.id not in out or not isinstance(out.get(plc.id), dict):
            out[plc.id] = _default_plc_entry()
        else:
            out[plc.id].setdefault("alarm_output", {"var": "", "on_value": 1, "off_value": 0})
            out[plc.id].setdefault("alarms", [])
            # migrazione: aggiungi default reset_source_on_ack a tutti gli allarmi
            try:
                for a in (out[plc.id].get("alarms") or []):
                    if isinstance(a, dict) and "reset_source_on_ack" not in a:
                        a["reset_source_on_ack"] = False
                    if isinstance(a, dict) and "pre_alarm_value" not in a:
                        a["pre_alarm_value"] = None
            except Exception:
                pass
    return out


def load_store() -> dict:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not STORE_PATH.exists():
        data = _ensure_store_shape({})
        save_store(data)
        return data

    raw = STORE_PATH.read_text(encoding="utf-8").strip()
    if not raw:
        data = _ensure_store_shape({})
        save_store(data)
        return data

    try:
        data = json.loads(raw)
    except Exception:
        try:
            STORE_PATH.with_suffix(".bad.json").write_text(raw, encoding="utf-8")
        except Exception:
            pass
        data = {}

    data = _ensure_store_shape(data if isinstance(data, dict) else {})
    save_store(data)
    return data


def save_store(data: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORE_PATH.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def list_plc_entries() -> dict:
    return load_store()


def get_plc_entry(plc_id: str) -> dict:
    data = load_store()
    return data.get(plc_id) or _default_plc_entry()


def set_plc_output(plc_id: str, *, var: str, on_value: int = 1, off_value: int = 0) -> dict:
    # Validazione: la variabile deve esistere nel config del PLC ed essere scrivibile.
    vname = str(var or "").strip()
    if vname:
        cfg = load_config()
        plc = next((p for p in (cfg.plcs or []) if p.id == plc_id), None)
        if plc is None:
            raise ValueError(f"PLC non trovato: {plc_id}")
        field = next((f for f in (plc.dm_fields or []) if f.name == vname), None)
        if field is None:
            raise ValueError(f"Variabile output non trovata nel config: {plc_id}.{vname}")
        acc = (field.access or "R").upper()
        if acc not in ("W", "RW"):
            raise ValueError(f"Variabile output non scrivibile: {plc_id}.{vname} (access={acc})")

    data = load_store()
    entry = data.get(plc_id) or _default_plc_entry()
    entry["alarm_output"] = {"var": vname, "on_value": int(on_value), "off_value": int(off_value)}
    data[plc_id] = entry
    save_store(data)
    return entry


def _all_alarm_ids(data: dict) -> set[str]:
    ids: set[str] = set()
    for entry in (data or {}).values():
        for a in (entry.get("alarms") or []):
            if isinstance(a, dict) and a.get("id"):
                ids.add(str(a["id"]))
    return ids


def upsert_alarm(plc_id: str, alarm: dict) -> dict:
    """Crea o aggiorna un allarme nel PLC. Enforce id univoco globale."""
    data = load_store()
    entry = data.get(plc_id) or _default_plc_entry()
    alarms: List[dict] = list(entry.get("alarms") or [])

    alarm_id = str(alarm.get("id") or "").strip()
    if not alarm_id:
        raise ValueError("id obbligatorio")

    existing_ids = _all_alarm_ids(data)
    is_update = any(str(x.get("id")) == alarm_id for x in alarms)
    if not is_update and alarm_id in existing_ids:
        raise ValueError("ID allarme già usato su un altro PLC")

    clean = {
        "id": alarm_id,
        "source_var": str(alarm.get("source_var") or "").strip(),
        "pre_alarm_value": int(alarm.get("pre_alarm_value")) if alarm.get("pre_alarm_value") not in (None, "") else None,
        "trigger_value": int(alarm.get("trigger_value")),
        "text": str(alarm.get("text") or "").strip(),
        "tag": (str(alarm.get("tag") or "maintenance").strip() or "maintenance"),
        "enabled": bool(alarm.get("enabled", True)),
        "reset_source_on_ack": bool(alarm.get("reset_source_on_ack", False)),
    }
    if clean["tag"] not in ("maintenance", "production"):
        clean["tag"] = "maintenance"
    if not clean["source_var"]:
        raise ValueError("source_var obbligatorio")
    if not clean["text"]:
        raise ValueError("text obbligatorio")
    if clean["pre_alarm_value"] is not None and clean["pre_alarm_value"] >= clean["trigger_value"]:
        raise ValueError("pre_alarm_value deve essere minore di trigger_value")

    out_list: List[dict] = []
    found = False
    for a in alarms:
        if str(a.get("id")) == alarm_id:
            out_list.append(clean)
            found = True
        else:
            out_list.append(a)
    if not found:
        out_list.append(clean)

    entry["alarms"] = out_list
    data[plc_id] = entry
    save_store(data)
    return clean


def delete_alarm(plc_id: str, alarm_id: str) -> None:
    data = load_store()
    entry = data.get(plc_id) or _default_plc_entry()
    alarms = list(entry.get("alarms") or [])
    alarm_id = str(alarm_id or "").strip()
    entry["alarms"] = [a for a in alarms if str(a.get("id")) != alarm_id]
    data[plc_id] = entry
    save_store(data)
