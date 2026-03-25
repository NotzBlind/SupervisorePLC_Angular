from __future__ import annotations

import time
from typing import Any, Dict

from .db import (
    add_preventive_alarm_log,
    clear_preventive_alarm,
    get_preventive_alarm_state,
    list_active_preventive_alarms,
    set_preventive_alarm_active,
)
from .preventive_store import load_store
from .runtime import write_value


# ---------------------------------------------------------------------------
# Trigger state (in-memory)
# ---------------------------------------------------------------------------
# NOTE:
# - I contatori spesso "saltano" un valore (es. da 99999 a 100001). Se usiamo
#   solo == rischiamo di non attivare mai l'allarme.
# - Dopo un reset, se il contatore resta >= soglia, l'allarme si riattiverebbe
#   immediatamente. Per UX corretta, l'allarme deve ri-armarsi solo quando il
#   valore torna sotto la soglia almeno una volta.
#
# Quindi usiamo:
#   trigger: (cur >= soglia) AND (prev < soglia)
# e una soppressione post-reset finche (cur < soglia).

_last_values: dict[str, int] = {}
_suppressed_until_below: dict[str, int] = {}
_prealarm_logged_until_below: dict[str, int] = {}
_prealarm_active_since: dict[str, str] = {}


def _now_sql() -> str:
    # sqlite datetime('now') e UTC, ma per coerenza usiamo UTC qui.
    return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime())


def _set_plc_alarm_output(*, plc_id: str, on: bool) -> None:
    """Accende/spegne il bit/word unica di preventiva per PLC."""
    store = load_store()
    entry = (store or {}).get(plc_id) or {}
    out = (entry.get("alarm_output") or {})
    var = str(out.get("var") or "").strip()
    if not var:
        return
    try:
        on_v = int(out.get("on_value", 1))
        off_v = int(out.get("off_value", 0))
        write_value(plc_id, var, on_v if on else off_v)
    except Exception:
        pass


def _find_configured_alarm(alarm_id: str) -> tuple[str | None, dict[str, Any] | None]:
    store = load_store()
    for plc_id, entry in (store or {}).items():
        for alarm in (entry.get("alarms") or []):
            if isinstance(alarm, dict) and str(alarm.get("id") or "").strip() == alarm_id:
                return str(plc_id), alarm
    return None, None


def process_preventive_alarms(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Valuta allarmi preventiva e ritorna payload da includere nello snapshot WS.

    Regole:
    - Trigger quando value == trigger_value
    - Latching: resta attivo finche non viene resettato via API
    - Per ogni PLC esiste UNA sola uscita (bit/word) che si accende se qualunque
      allarme preventiva di quel PLC e attivo.
    """

    values: Dict[str, Any] = (snapshot or {}).get("values") or {}
    now_ts = _now_sql()

    store = load_store()

    for plc_id, entry in (store or {}).items():
        alarms = (entry.get("alarms") or [])
        if not alarms:
            continue

        for a in alarms:
            if not isinstance(a, dict) or not a.get("enabled", True):
                continue

            source_var = str(a.get("source_var") or "").strip()
            if not source_var:
                continue

            key = f"{plc_id}.{source_var}"
            cur = values.get(key, {}).get("value")
            if cur is None:
                continue

            alarm_id = str(a.get("id") or "").strip()
            if not alarm_id:
                continue

            st = get_preventive_alarm_state(alarm_id)
            is_active = bool(st and int(st.get("is_active", 0)) == 1)

            # Latching: se e gia attivo non fare nulla
            if is_active:
                continue

            try:
                pre = a.get("pre_alarm_value")
                trig = int(a.get("trigger_value"))

                # soppressione dopo reset: ri-arma solo quando torna sotto soglia
                if alarm_id in _suppressed_until_below:
                    if int(cur) < int(_suppressed_until_below[alarm_id]):
                        _suppressed_until_below.pop(alarm_id, None)
                    else:
                        _last_values[key] = int(cur)
                        continue

                prev = _last_values.get(key)
                _last_values[key] = int(cur)

                if pre not in (None, ""):
                    pre_i = int(pre)
                    if alarm_id in _prealarm_logged_until_below and int(cur) < int(_prealarm_logged_until_below[alarm_id]):
                        _prealarm_logged_until_below.pop(alarm_id, None)
                    if int(cur) < pre_i:
                        _prealarm_active_since.pop(alarm_id, None)

                    if int(cur) >= pre_i and int(cur) < trig and (prev is None or int(prev) < pre_i):
                        add_preventive_alarm_log(
                            alarm_id=alarm_id,
                            plc_id=str(plc_id),
                            event="PREALARM",
                            tag=str(a.get("tag") or "maintenance"),
                            text=str(a.get("text") or ""),
                            username="SYSTEM",
                        )
                        _prealarm_logged_until_below[alarm_id] = pre_i
                        _prealarm_active_since[alarm_id] = now_ts

                # Trigger robusto su superamento soglia
                if int(cur) >= trig and (prev is None or int(prev) < trig):
                    add_preventive_alarm_log(
                        alarm_id=alarm_id,
                        plc_id=str(plc_id),
                        event="ALARM",
                        tag=str(a.get("tag") or "maintenance"),
                        text=str(a.get("text") or ""),
                        username="SYSTEM",
                    )
                    set_preventive_alarm_active(
                        alarm_id=alarm_id,
                        plc_id=str(plc_id),
                        source_var=source_var,
                        trigger_value=trig,
                        current_value=int(cur),
                        text=str(a.get("text") or ""),
                        tag=str(a.get("tag") or "maintenance"),
                        first_ts=now_ts,
                    )
                    _prealarm_active_since.pop(alarm_id, None)
                    _set_plc_alarm_output(plc_id=str(plc_id), on=True)
            except Exception:
                continue

    active = list_active_preventive_alarms(limit=500)
    active_ids = {str(item.get("alarm_id") or "").strip() for item in active}

    out_active = []
    for item in active:
        row = dict(item)
        row["state"] = "alarm"
        out_active.append(row)

    for plc_id, entry in (store or {}).items():
        alarms = (entry.get("alarms") or [])
        for a in alarms:
            if not isinstance(a, dict) or not a.get("enabled", True):
                continue

            alarm_id = str(a.get("id") or "").strip()
            source_var = str(a.get("source_var") or "").strip()
            if not alarm_id or not source_var or alarm_id in active_ids:
                continue

            pre_val = a.get("pre_alarm_value")
            if pre_val in (None, ""):
                continue

            try:
                pre = int(pre_val)
                trig = int(a.get("trigger_value"))
            except Exception:
                continue

            cur = values.get(f"{plc_id}.{source_var}", {}).get("value")
            if cur is None:
                continue

            try:
                cur_int = int(cur)
            except Exception:
                continue

            if cur_int >= pre and cur_int < trig:
                started_at = _prealarm_active_since.setdefault(alarm_id, now_ts)
                out_active.append({
                    "alarm_id": alarm_id,
                    "first_ts": None,
                    "active_since": started_at,
                    "plc_id": str(plc_id),
                    "source_var": source_var,
                    "trigger_value": trig,
                    "pre_alarm_value": pre,
                    "current_value": cur_int,
                    "counter_value": cur_int,
                    "text": str(a.get("text") or ""),
                    "tag": str(a.get("tag") or "maintenance"),
                    "state": "prealarm",
                    "is_active": 0,
                    "ts": now_ts,
                })

    return {"active": out_active}


def reset_preventive_alarm(*, alarm_id: str, username: str) -> None:
    """Reset (ACK) di un allarme o pre allarme preventiva."""

    st = get_preventive_alarm_state(alarm_id)
    is_alarm_active = bool(st and int(st.get("is_active", 0)) == 1)

    plc_id, configured_alarm = _find_configured_alarm(str(alarm_id))
    if not plc_id or configured_alarm is None:
        raise ValueError("Allarme non trovato")

    source_var = str((st or {}).get("source_var") or configured_alarm.get("source_var") or "").strip()
    do_reset_source = bool(configured_alarm.get("reset_source_on_ack", False))

    if do_reset_source:
        try:
            if source_var:
                write_value(str(plc_id), source_var, 0)
        except Exception:
            pass

    if is_alarm_active:
        trig = None
        try:
            trig = int((st or {}).get("trigger_value") or configured_alarm.get("trigger_value") or 0)
        except Exception:
            trig = None

        clear_preventive_alarm(alarm_id=alarm_id, username=username, event="ALARM_RESET")

        if trig and trig > 0:
            _suppressed_until_below[alarm_id] = trig
        _prealarm_active_since.pop(alarm_id, None)

        try:
            active = list_active_preventive_alarms(limit=2000) or []
            still_active = any(str(x.get("plc_id")) == str(plc_id) and int(x.get("is_active", 0)) == 1 for x in active)
            if not still_active:
                _set_plc_alarm_output(plc_id=plc_id, on=False)
        except Exception:
            pass
        return

    pre_val = configured_alarm.get("pre_alarm_value")
    if pre_val in (None, ""):
        raise ValueError("Pre allarme non configurato o non attivo")

    try:
        pre_threshold = int(pre_val)
    except Exception as exc:
        raise ValueError("Configurazione pre allarme non valida") from exc

    add_preventive_alarm_log(
        alarm_id=str(alarm_id),
        plc_id=str(plc_id),
        event="PREALARM_RESET",
        tag=str(configured_alarm.get("tag") or "maintenance"),
        text=str(configured_alarm.get("text") or ""),
        username=username,
    )

    _suppressed_until_below[alarm_id] = pre_threshold
    _prealarm_logged_until_below[alarm_id] = pre_threshold
    _prealarm_active_since.pop(alarm_id, None)
