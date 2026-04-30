export interface MeResponse {
  auth_enabled: boolean;
  username: string | null;
  role: string | null;
  assigned_machine_id?: string | null;
  assigned_machine_ids?: string[] | null;
  idle_timeout_minutes?: number;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  role: string;
}

export interface UserRecord {
  username: string;
  role: string;
  is_active: number;
  assigned_machine_id?: string | null;
  assigned_machine_ids?: string[] | null;
  idle_timeout_minutes?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ShiftRecord {
  id: number;
  name: string;
  start_time: string;
  end_time: string;
  days_mask: number;
}

export interface CurrentShiftResponse {
  now: string;
  shift: (ShiftRecord & {
    active: boolean;
    crosses_midnight?: boolean;
    match_day?: number;
    start_ts?: string;
    end_ts?: string;
  }) | null;
}

export interface ShiftDashboardResponse extends CurrentShiftResponse {
  machines: Record<string, LiveMachineSummary>;
}

export type PlcDataType = 'UINT16' | 'INT16' | 'UINT32' | 'INT32' | 'REAL' | 'LREAL' | 'BOOL_BIT';
export type PlcAccess = 'R' | 'W' | 'RW';
export type PlcArea = 'CIO' | 'WR' | 'HR' | 'DM' | 'COIL' | null;
export type PlcWordOrder = 'LOW_HIGH' | 'HIGH_LOW' | null;

export interface PlcField {
  name: string;
  dm: number;
  data_type: PlcDataType;
  node_id?: string | null;
  bit?: number | null;
  area?: PlcArea;
  access?: PlcAccess;
  word_order?: PlcWordOrder;
  is_default?: boolean;
}

export interface PlcMeta {
  id: string;
  dm_fields: PlcField[];
}

export interface FinsConnection {
  plc_ip: string;
  plc_node: number;
  plc_port: number;
  local_node: number;
}

export interface ModbusTcpConnection {
  plc_ip: string;
  plc_port: number;
  unit_id: number;
}

export interface OpcUaConnection {
  endpoint_url: string;
  security_mode: 'None' | 'Sign' | 'SignAndEncrypt';
  security_policy: string;
  username?: string | null;
  password?: string | null;
  session_timeout_ms: number;
}

export interface PlcConfigRecord {
  id: string;
  protocol: 'FINS' | 'MODBUS_TCP' | 'OPC_UA';
  fins?: FinsConnection | null;
  modbus?: ModbusTcpConnection | null;
  opcua?: OpcUaConnection | null;
  dm_fields: PlcField[];
}

export interface ConfigPayload {
  auth: {
    enabled: boolean;
    secret_key?: string | null;
  };
  debug?: {
    enabled: boolean;
    source_plc_id?: string | null;
  };
  runtime?: {
    live_poll_interval_ms: number;
    production_sample_interval_ms: number;
  };
  history_archive?: {
    enabled: boolean;
    provider: 'mysql';
    host?: string | null;
    port: number;
    user?: string | null;
    password?: string | null;
    database?: string | null;
    table: string;
    sqlite_retention_days: number;
    batch_size: number;
    archive_interval_ms: number;
  };
  history_archives?: Array<{
    enabled: boolean;
    provider: 'mysql';
    host?: string | null;
    port: number;
    user?: string | null;
    password?: string | null;
    database?: string | null;
    table: string;
    sqlite_retention_days: number;
    batch_size: number;
    archive_interval_ms: number;
  }>;
  plcs: PlcConfigRecord[];
  machines: MachineRecord[];
}

export interface PreventiveAlarm {
  alarm_id?: string;
  id?: string;
  plc_id?: string;
  tag?: string;
  text?: string;
  source_var?: string;
  pre_alarm_value?: number;
  trigger_value?: number;
  current_value?: number;
  counter_value?: number;
  first_ts?: string;
  active_since?: string;
  ts?: string;
  state?: 'prealarm' | 'alarm';
}

export interface LogsResponse<T> {
  items: T[];
  total?: number;
}

export interface AuditLog {
  ts: string;
  username: string;
  action: string;
  entity: string;
  detail: string;
}

export interface PreventiveLog {
  ts: string;
  username: string;
  alarm_id: string;
  plc_id: string;
  event?: string;
  tag: string;
  text: string;
}

export interface LiveValueEntry {
  type: PlcDataType;
  dm: number;
  node_id?: string | null;
  bit?: number | null;
  area?: PlcArea;
  access?: PlcAccess;
  word_order?: PlcWordOrder;
  is_default?: boolean;
  value: unknown;
}

export interface LivePlcStatus {
  ok: boolean;
  error?: string | null;
  warning?: string | null;
  ts_ms?: number;
  debug_source_plc_id?: string | null;
}

export interface MachineStation {
  id: string;
  name?: string;
  plc_id: string;
  good_var?: string;
  scrap_var?: string;
  cycle_time_var?: string;
  planned_time_var?: string;
  planned_time_hours?: number | null;
  run_time_var?: string;
  down_time_var?: string;
  ideal_cycle_time?: number | null;
  planned_time_scale?: number;
  run_time_scale?: number;
  down_time_scale?: number;
}

export interface MachineRecord {
  id: string;
  name?: string;
  stations: MachineStation[];
}

export interface LiveMachineStationSummary {
  id: string;
  name?: string;
  plc_id: string;
  vars: Record<string, string>;
  oee?: number | null;
  availability?: number | null;
  performance?: number | null;
  quality?: number | null;
  good?: number | null;
  scrap?: number | null;
  total?: number | null;
}

export interface LiveMachineSummary {
  id: string;
  name?: string;
  stations: LiveMachineStationSummary[];
  totals: {
    good?: number;
    scrap?: number;
    total?: number;
    oee?: number | null;
    oee_avg?: number | null;
    oee_weighted?: number | null;
    oee_overall?: number | null;
    availability?: number | null;
    performance?: number | null;
    quality?: number | null;
  };
}

export interface LiveSnapshot {
  ok: boolean;
  timestamp_ms: number;
  values: Record<string, LiveValueEntry>;
  plc_status?: Record<string, LivePlcStatus>;
  preventive_alarms?: { active?: PreventiveAlarm[] };
  machines?: Record<string, LiveMachineSummary>;
}

export interface ProductionHistoryItem {
  plc_id: string;
  machine_id?: string;
  machine_name?: string;
  ts: string;
  tcm?: number | null;
  oee?: number | null;
  good_count?: number | null;
  scrap_count?: number | null;
  total_count?: number | null;
  planned_value?: number | null;
  run_value?: number | null;
  down_value?: number | null;
}

export interface ProductionHistoryFilterMachine {
  id: string;
  name?: string;
}

export interface ProductionHistoryFilterPlc {
  id: string;
  machine_id?: string;
  machine_name?: string;
}

export interface ProductionHistoryResponse {
  hours: number;
  since_ts: string;
  until_ts?: string | null;
  items: ProductionHistoryItem[];
  machines: ProductionHistoryFilterMachine[];
  plcs: ProductionHistoryFilterPlc[];
  shifts: ShiftRecord[];
}
