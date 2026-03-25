from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field, IPvAnyAddress
from pydantic import model_validator

DataType = Literal["UINT16", "INT16", "UINT32", "INT32", "REAL", "LREAL", "BOOL_BIT"]
BoolArea = Literal["CIO", "WR", "HR", "DM", "COIL"]
Access = Literal["R", "W", "RW"]
WordOrder = Literal["LOW_HIGH", "HIGH_LOW"]

Role = Literal["viewer", "operator", "maintenance", "admin"]


AlarmTag = Literal["maintenance", "production"]


class PreventivePlcOutput(BaseModel):
    """Uscita (bit/word) unica per PLC che segnala presenza di *qualsiasi* allarme preventiva attivo."""

    var: str = Field(..., min_length=1, max_length=64)  # nome presente in dm_fields (RW)
    on_value: int | float = 1
    off_value: int | float = 0


class PreventiveAlarm(BaseModel):
    """Allarme di preventiva basato su un contatore (latching)."""

    id: str = Field(..., min_length=1, max_length=64)
    source_var: str = Field(..., min_length=1, max_length=64)
    pre_alarm_value: int | None = Field(None, ge=0)
    trigger_value: int = Field(..., ge=0)
    text: str = Field(..., min_length=1, max_length=240)
    tag: AlarmTag = "maintenance"
    latch: bool = True
    reset_source_on_ack: bool = False


class PreventivePlcConfig(BaseModel):
    """Configurazione preventiva per singolo PLC."""

    alarm_output: PreventivePlcOutput
    alarms: List[PreventiveAlarm] = Field(default_factory=list)


class DmField(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    dm: int = Field(..., ge=0, le=65535)
    data_type: DataType

    bit: Optional[int] = Field(None, ge=0, le=15)
    area: Optional[BoolArea] = None

    access: Access = "R"
    word_order: Optional[WordOrder] = "LOW_HIGH"

    # serve alla UI per bloccare/rendere “default”
    is_default: bool = False


class FinsConnection(BaseModel):
    plc_ip: IPvAnyAddress
    plc_node: int = Field(..., ge=0, le=254)
    plc_port: int = Field(9600, ge=1, le=65535)
    local_node: int = Field(201, ge=0, le=254)


class ModbusTcpConnection(BaseModel):
    plc_ip: IPvAnyAddress
    plc_port: int = Field(502, ge=1, le=65535)
    unit_id: int = Field(1, ge=0, le=255)


class PlcConfig(BaseModel):
    id: str = Field(..., min_length=1, max_length=32)
    protocol: Literal["FINS", "MODBUS_TCP"] = "FINS"
    fins: FinsConnection | None = None
    modbus: ModbusTcpConnection | None = None
    dm_fields: List[DmField] = Field(default_factory=list)
    preventive: PreventivePlcConfig | None = None

    @model_validator(mode="after")
    def _validate_dm_fields(self):
        used_names: set[str] = set()
        used_word_slots: Dict[int, str] = {}
        used_bool_slots: Dict[tuple[str, int, int], str] = {}

        def field_width(field: DmField) -> int:
            if field.data_type == "LREAL":
                return 4
            return 2 if field.data_type in ("UINT32", "INT32", "REAL") else 1

        for field in (self.dm_fields or []):
            name = (field.name or "").strip()
            lower = name.lower()
            if lower in used_names:
                raise ValueError(f"PLC '{self.id}': nome variabile duplicato: {name}")
            used_names.add(lower)

            if field.data_type == "BOOL_BIT":
                if self.protocol == "MODBUS_TCP":
                    area = str(field.area or "COIL")
                    bit = 0 if area == "COIL" else int(field.bit or 0)
                else:
                    area = str(field.area or "CIO")
                    bit = int(field.bit or 0)
                key = (area, int(field.dm), bit)
                if key in used_bool_slots:
                    raise ValueError(
                        f"PLC '{self.id}': BOOL duplicato su {area} {field.dm}.{bit} "
                        f"({used_bool_slots[key]} e {name})"
                    )
                used_bool_slots[key] = name
                continue

            start_dm = int(field.dm)
            width = field_width(field)
            for dm in range(start_dm, start_dm + width):
                if dm in used_word_slots:
                    raise ValueError(
                        f"PLC '{self.id}': DM sovrapposto tra '{used_word_slots[dm]}' e '{name}' "
                        f"(indirizzo DM {dm}, tipo {field.data_type})"
                    )
                used_word_slots[dm] = name

        return self

    @model_validator(mode="after")
    def _validate_protocol_config(self):
        if self.protocol == "FINS" and self.fins is None:
            raise ValueError(f"PLC '{self.id}': configurazione FINS mancante")
        if self.protocol == "MODBUS_TCP" and self.modbus is None:
            raise ValueError(f"PLC '{self.id}': configurazione Modbus TCP mancante")
        return self


class AuthConfig(BaseModel):
    enabled: bool = True
    secret_key: str | None = None

    @model_validator(mode="after")
    def _normalize_secret(self):
        secret = (self.secret_key or "").strip()
        self.secret_key = secret or None
        return self


class DebugConfig(BaseModel):
    enabled: bool = False
    source_plc_id: str | None = None

    @model_validator(mode="after")
    def _normalize_source(self):
        source = (self.source_plc_id or "").strip()
        self.source_plc_id = source or None
        return self


class RuntimeConfig(BaseModel):
    live_poll_interval_ms: int = Field(1000, ge=100, le=60000)
    production_sample_interval_ms: int = Field(10000, ge=1000, le=3600000)


class Config(BaseModel):
    auth: AuthConfig = Field(default_factory=AuthConfig)
    debug: DebugConfig = Field(default_factory=DebugConfig)
    runtime: RuntimeConfig = Field(default_factory=RuntimeConfig)
    plcs: List[PlcConfig] = Field(default_factory=list)
    machines: List["MachineConfig"] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_machines(self):
        """Vincoli configurazione macchine/stazioni."""

        plc_ids = {p.id for p in (self.plcs or [])}
        seen_machine: set[str] = set()
        used_plc: Dict[str, str] = {}  # plc_id -> "machine_id/station_id"
        missing_refs: Dict[tuple[str, str], List[str]] = {}

        def _add_missing_ref(plc_id: str, variable_name: str, ref: str) -> None:
            key = (plc_id, variable_name)
            refs = missing_refs.setdefault(key, [])
            refs.append(ref)

        for m in (self.machines or []):
            mid = (m.id or "").strip()
            if not mid:
                raise ValueError("machines[].id mancante")
            if mid in seen_machine:
                raise ValueError(f"ID macchina duplicato: {mid}")
            seen_machine.add(mid)

            seen_station: set[str] = set()
            for s in (m.stations or []):
                sid = (s.id or "").strip()
                if not sid:
                    raise ValueError(f"Macchina '{mid}': stations[].id mancante")
                if sid in seen_station:
                    raise ValueError(f"Macchina '{mid}': ID stazione duplicato: {sid}")
                seen_station.add(sid)

                pid = (s.plc_id or "").strip()
                if not pid:
                    raise ValueError(f"Macchina '{mid}' stazione '{sid}': plc_id mancante")
                if pid not in plc_ids:
                    raise ValueError(f"Macchina '{mid}' stazione '{sid}': PLC non esistente: {pid}")

                if pid in used_plc:
                    raise ValueError(f"PLC '{pid}' già assegnato a {used_plc[pid]} (non può essere riutilizzato)")

                # validazione mapping variabili contatori per stazione
                plc_obj = next((p for p in (self.plcs or []) if p.id == pid), None)
                field_names = {f.name for f in (plc_obj.dm_fields or [])} if plc_obj else set()

                def _pick(name: str, default: str, label: str) -> str:
                    v = (getattr(s, name) or "").strip()
                    v = v or default
                    if v not in field_names:
                        _add_missing_ref(pid, v, f"macchina '{mid}' stazione '{sid}' campo '{label}'")
                    setattr(s, name, v)
                    return v

                _pick("good_var", "GoodCount", "Good Var")
                _pick("scrap_var", "ScrapCount", "Scrap Var")

                # OEE mapping (opzionali): se presenti devono esistere nel PLC
                def _pick_opt(name: str, label: str, *defaults: str):
                    v = (getattr(s, name) or "").strip()
                    if not v:
                        for default in defaults:
                            if default in field_names:
                                v = default
                                break
                    if not v:
                        return None
                    if v not in field_names:
                        _add_missing_ref(pid, v, f"macchina '{mid}' stazione '{sid}' campo '{label}'")
                    setattr(s, name, v)
                    return v

                _pick_opt("cycle_time_var", "CycleTime", "CycleTime")
                _pick_opt("run_time_var", "Run Time Var", "RunTime", "OperatingTime")
                _pick_opt("down_time_var", "Down Time Var", "DownTime", "StopTime")

                used_plc[pid] = f"{mid}/{sid}"

        if missing_refs:
            parts: List[str] = []
            for (plc_id, variable_name), refs in missing_refs.items():
                ref_list = ", ".join(refs)
                parts.append(
                    f"variabile '{variable_name}' del PLC '{plc_id}' non eliminabile perche presente nelle seguenti configurazioni: {ref_list}"
                )
            raise ValueError(" ; ".join(parts))

        return self



class MachineStationConfig(BaseModel):
    """Stazione della macchina (corrisponde ad un PLC).

    Ogni stazione può mappare quali variabili del PLC usare come contatori.
    Se non specificate, vengono usati i nomi standard:
      - GoodCount, ScrapCount
    """

    id: str = Field(..., min_length=1, max_length=64)
    name: Optional[str] = Field(None, max_length=128)
    plc_id: str = Field(..., min_length=1, max_length=32)

    # mapping variabili (nomi presenti in plc.dm_fields)
    good_var: Optional[str] = Field(None, max_length=64)
    scrap_var: Optional[str] = Field(None, max_length=64)
    cycle_time_var: Optional[str] = Field(None, max_length=64)

    # --- OEE (calcolato dal SW) ---
    # Tutti i tempi sono in "secondi" dopo l'applicazione dello scale.
    # Se una variabile non è impostata, quella parte di OEE sarà None.
    planned_time_var: Optional[str] = Field(None, max_length=64)   # legacy: tempo pianificato letto da PLC
    planned_time_hours: Optional[float] = Field(None, gt=0)        # nuovo: tempo pianificato manuale in ore
    run_time_var: Optional[str] = Field(None, max_length=64)       # tempo di marcia/operativo
    down_time_var: Optional[str] = Field(None, max_length=64)      # tempo fermo (opzionale)
    ideal_cycle_time: Optional[float] = Field(None, gt=0)          # tempo ciclo ideale per pezzo (s/pezzo), configurato manualmente

    planned_time_scale: float = Field(1.0, gt=0)
    run_time_scale: float = Field(1.0, gt=0)
    down_time_scale: float = Field(1.0, gt=0)


class MachineConfig(BaseModel):
    """Macchina composta da 1..N stazioni."""

    id: str = Field(..., min_length=1, max_length=64)
    name: Optional[str] = Field(None, max_length=128)
    stations: List[MachineStationConfig] = Field(default_factory=list)
