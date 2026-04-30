from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any, Dict, List

from .models import Config, DmField, FinsConnection, ModbusTcpConnection, OpcUaConnection, PlcConfig

APP_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = APP_DIR / "data"
AUTH_CONFIG_PATH = DATA_DIR / "auth.json"
PLC_CONFIG_PATH = DATA_DIR / "plc.json"
MACHINES_CONFIG_PATH = DATA_DIR / "machines.json"
PREVENTIVE_CONFIG_PATH = DATA_DIR / "preventive.json"

_CONFIG_LOCK = threading.RLock()


def _config_writes_disabled() -> bool:
    v = os.getenv("DISABLE_CONFIG_WRITE", "0").strip().lower()
    return v in {"1", "true", "yes", "on"}


def _read_json(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {}
    raw = path.read_text(encoding="utf-8").strip()
    if not raw:
        return {}
    parsed = json.loads(raw)
    return parsed if isinstance(parsed, dict) else {}


def _write_json(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_suffix(path.suffix + ".tmp")
    tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    os.replace(tmp_path, path)


def _default_fields() -> List[DmField]:
    return [
        DmField(name="TCM", dm=200, data_type="REAL", access="R", word_order="LOW_HIGH", is_default=True),
        DmField(name="GoodCount", dm=210, data_type="UINT32", access="R", word_order="LOW_HIGH", is_default=True),
        DmField(name="ScrapCount", dm=212, data_type="UINT32", access="R", word_order="LOW_HIGH", is_default=True),
    ]


def _ensure_defaults(dm_fields: List[DmField]) -> List[DmField]:
    default_names = {f.name.lower() for f in _default_fields()}
    existing = {f.name.lower(): f for f in dm_fields}
    out = list(dm_fields)

    for field in out:
        field.is_default = field.name.lower() in default_names

    for default_field in _default_fields():
        key = default_field.name.lower()
        if key not in existing:
            out.insert(0, default_field)
            continue
        existing[key].is_default = True
        if existing[key].data_type in ("REAL", "UINT32", "INT32") and not existing[key].word_order:
            existing[key].word_order = "LOW_HIGH"

    return out


def _default_preventive_payload() -> Dict[str, Any]:
    return {"plcs": []}


def default_config() -> Config:
    plc = PlcConfig(
        id="PLC1",
        protocol="FINS",
        fins=FinsConnection(plc_ip="192.168.178.200", plc_node=200, plc_port=9600, local_node=201),
        modbus=ModbusTcpConnection(plc_ip="192.168.178.200", plc_port=502, unit_id=1),
        opcua=OpcUaConnection(endpoint_url="opc.tcp://192.168.178.200:4840", security_mode="None", security_policy="None", session_timeout_ms=60000),
        dm_fields=_ensure_defaults([]),
    )
    return Config(auth={"enabled": True}, plcs=[plc], machines=[])


def _merge_split_config(
    auth_data: Dict[str, Any],
    plc_data: Dict[str, Any],
    machines_data: Dict[str, Any],
    preventive_data: Dict[str, Any],
) -> Dict[str, Any]:
    plcs = list(plc_data.get("plcs") or [])
    preventive_by_plc: Dict[str, Any] = {}
    for item in (preventive_data.get("plcs") or []):
        plc_id = str(item.get("plc_id") or "").strip()
        config = item.get("config")
        if plc_id and config is not None:
            preventive_by_plc[plc_id] = config

    for plc in plcs:
        plc_id = str(plc.get("id") or "").strip()
        config = preventive_by_plc.get(plc_id)
        if not isinstance(config, dict):
            continue
        alarm_output = config.get("alarm_output") or {}
        alarms = list(config.get("alarms") or [])
        if str(alarm_output.get("var") or "").strip() or alarms:
            plc["preventive"] = config

    return {
        "auth": auth_data.get("auth", {"enabled": True}),
        "debug": auth_data.get("debug", {"enabled": False}),
        "runtime": auth_data.get("runtime", {"live_poll_interval_ms": 1000, "production_sample_interval_ms": 10000}),
        "history_archive": auth_data.get("history_archive", {"enabled": False}),
        "history_archives": auth_data.get("history_archives", []),
        "plcs": plcs,
        "machines": list(machines_data.get("machines") or []),
    }


def _load_raw_config() -> Dict[str, Any]:
    return _merge_split_config(
        _read_json(AUTH_CONFIG_PATH),
        _read_json(PLC_CONFIG_PATH),
        _read_json(MACHINES_CONFIG_PATH),
        _read_json(PREVENTIVE_CONFIG_PATH),
    )


def load_config() -> Config:
    with _CONFIG_LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        if not AUTH_CONFIG_PATH.exists() and not PLC_CONFIG_PATH.exists() and not MACHINES_CONFIG_PATH.exists() and not PREVENTIVE_CONFIG_PATH.exists():
            cfg = default_config()
            save_config(cfg)
            return cfg

        raw_data = _load_raw_config()
        if not raw_data:
            cfg = default_config()
            save_config(cfg)
            return cfg

    try:
        cfg = Config.model_validate(raw_data)
        changed = False

        for plc in cfg.plcs:
            before = list(plc.dm_fields or [])
            plc.dm_fields = _ensure_defaults(plc.dm_fields)
            if plc.dm_fields != before:
                changed = True

        if changed:
            save_config(cfg)

        return cfg
    except Exception:
        try:
            (DATA_DIR / "config.bad.json").write_text(json.dumps(raw_data, indent=2), encoding="utf-8")
        except Exception:
            pass
        cfg = default_config()
        save_config(cfg)
        return cfg


def save_config(cfg: Config) -> None:
    if _config_writes_disabled():
        return

    data = cfg.model_dump(mode="json", exclude_none=True)
    auth = data.setdefault("auth", {})
    auth.pop("secret_key", None)
    debug = data.setdefault("debug", {"enabled": False})
    runtime = data.setdefault("runtime", {"live_poll_interval_ms": 1000, "production_sample_interval_ms": 10000})
    history_archive = data.setdefault("history_archive", {"enabled": False})
    history_archives = list(data.get("history_archives") or [])
    plcs = list(data.get("plcs") or [])
    machines = list(data.get("machines") or [])

    preventive_items: List[Dict[str, Any]] = []
    for plc in plcs:
        plc_id = str(plc.get("id") or "").strip()
        preventive = plc.pop("preventive", None)
        if plc_id and preventive:
            preventive_items.append({"plc_id": plc_id, "config": preventive})

    with _CONFIG_LOCK:
        _write_json(AUTH_CONFIG_PATH, {"auth": auth, "debug": debug, "runtime": runtime, "history_archive": history_archive, "history_archives": history_archives})
        _write_json(PLC_CONFIG_PATH, {"plcs": plcs})
        _write_json(MACHINES_CONFIG_PATH, {"machines": machines})
        _write_json(PREVENTIVE_CONFIG_PATH, {"plcs": preventive_items} if preventive_items else _default_preventive_payload())
