import { Injectable, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { getStoredAuthToken } from './auth-token';
import {
  AuditLog,
  ConfigPayload,
  LiveSnapshot,
  LogsResponse,
  MachineRecord,
  PlcMeta,
  PreventiveAlarm,
  PreventiveLog,
  CurrentShiftResponse,
  ShiftRecord,
  ShiftDashboardResponse,
  ProductionHistoryResponse,
  UserRecord,
} from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  readonly liveSnapshot = signal<LiveSnapshot | null>(null);
  private liveSocket?: WebSocket;
  private reconnectTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly http: HttpClient) {
    window.addEventListener('auth-token-changed', this.handleAuthTokenChanged);
    this.connectLive();
  }

  connectLive(): void {
    if (this.liveSocket && (this.liveSocket.readyState === WebSocket.OPEN || this.liveSocket.readyState === WebSocket.CONNECTING)) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getStoredAuthToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    this.liveSocket = new WebSocket(`${proto}//${location.host}/ws/live${qs}`);
    this.liveSocket.onmessage = (event) => {
      try {
        this.liveSnapshot.set(JSON.parse(event.data) as LiveSnapshot);
      } catch {
        // ignore invalid frames
      }
    };
    this.liveSocket.onclose = () => {
      this.reconnectTimer = setTimeout(() => this.connectLive(), 1500);
    };
  }

  reconnectLive(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    if (this.liveSocket) {
      try {
        this.liveSocket.onclose = null;
        this.liveSocket.close();
      } catch {
        // ignore close errors
      }
      this.liveSocket = undefined;
    }
    this.liveSnapshot.set(null);
    this.connectLive();
  }

  private readonly handleAuthTokenChanged = () => {
    this.reconnectLive();
  };

  getConfig(): Promise<ConfigPayload> { return firstValueFrom(this.http.get<ConfigPayload>('/api/config')); }
  saveConfig(payload: ConfigPayload): Promise<unknown> { return firstValueFrom(this.http.post('/api/config', payload)); }
  getMachines(): Promise<{machines: MachineRecord[]}> { return firstValueFrom(this.http.get<{machines: MachineRecord[]}>('/api/machines')); }
  getDashboardMachines(): Promise<{machines: MachineRecord[]}> { return firstValueFrom(this.http.get<{machines: MachineRecord[]}>('/api/dashboard/machines')); }
  saveMachines(payload: {machines: MachineRecord[]}): Promise<unknown> { return firstValueFrom(this.http.post('/api/machines', payload)); }
  getUsers(): Promise<{users: UserRecord[]}> { return firstValueFrom(this.http.get<{users: UserRecord[]}>('/api/users')); }
  upsertUser(payload: Record<string, unknown>): Promise<unknown> { return firstValueFrom(this.http.post('/api/users', payload)); }
  deleteUser(username: string): Promise<unknown> { return firstValueFrom(this.http.delete(`/api/users/${encodeURIComponent(username)}`)); }
  getShifts(): Promise<{shifts: ShiftRecord[]}> { return firstValueFrom(this.http.get<{shifts: ShiftRecord[]}>('/api/shifts')); }
  getCurrentShift(): Promise<CurrentShiftResponse> { return firstValueFrom(this.http.get<CurrentShiftResponse>('/api/shifts/current')); }
  getDashboardCurrentShift(): Promise<ShiftDashboardResponse> { return firstValueFrom(this.http.get<ShiftDashboardResponse>('/api/dashboard/current-shift')); }
  getProductionHistory(filters: Record<string, string>): Promise<ProductionHistoryResponse> {
    return firstValueFrom(this.http.get<ProductionHistoryResponse>('/api/history/production', { params: filters }));
  }
  createShift(payload: Partial<ShiftRecord>): Promise<unknown> { return firstValueFrom(this.http.post('/api/shifts', payload)); }
  updateShift(id: number, payload: Partial<ShiftRecord>): Promise<unknown> { return firstValueFrom(this.http.put(`/api/shifts/${id}`, payload)); }
  deleteShift(id: number): Promise<unknown> { return firstValueFrom(this.http.delete(`/api/shifts/${id}`)); }
  getPlcMeta(): Promise<{plcs: PlcMeta[]}> { return firstValueFrom(this.http.get<{plcs: PlcMeta[]}>('/api/plcs/meta')); }
  getPreventiveActive(): Promise<{items: PreventiveAlarm[]}> { return firstValueFrom(this.http.get<{items: PreventiveAlarm[]}>('/api/preventive/active')); }
  resetPreventive(id: string, username?: string, password?: string): Promise<unknown> {
    if (username && password) return firstValueFrom(this.http.post(`/api/preventive/${id}/reset_with_creds`, { username, password }));
    return firstValueFrom(this.http.post(`/api/preventive/${id}/reset`, {}));
  }
  getPreventiveConfig(): Promise<unknown> { return firstValueFrom(this.http.get('/api/preventive/config')); }
  savePreventiveOutput(plcId: string, payload: Record<string, unknown>): Promise<unknown> { return firstValueFrom(this.http.post(`/api/preventive/config/${encodeURIComponent(plcId)}/output`, payload)); }
  savePreventiveAlarm(plcId: string, payload: Record<string, unknown>): Promise<unknown> { return firstValueFrom(this.http.post(`/api/preventive/config/${encodeURIComponent(plcId)}/alarms`, payload)); }
  deletePreventiveAlarm(plcId: string, alarmId: string): Promise<unknown> { return firstValueFrom(this.http.delete(`/api/preventive/config/${encodeURIComponent(plcId)}/alarms/${encodeURIComponent(alarmId)}`)); }
  writeValue(plcId: string, name: string, value: string): Promise<unknown> {
    const params = new HttpParams().set('plc_id', plcId).set('name', name).set('value', value);
    return firstValueFrom(this.http.get('/api/write', { params }));
  }
  getAuditLogs(filters: Record<string, string>): Promise<LogsResponse<AuditLog>> { return firstValueFrom(this.http.get<LogsResponse<AuditLog>>('/api/logs', { params: filters })); }
  getPreventiveLogs(filters: Record<string, string>): Promise<LogsResponse<PreventiveLog>> { return firstValueFrom(this.http.get<LogsResponse<PreventiveLog>>('/api/preventive/logs', { params: filters })); }
  exportAuditLogs(filters: Record<string, string>): Promise<Blob> { return firstValueFrom(this.http.get('/api/logs/export', { params: filters, responseType: 'blob' })); }
  exportPreventiveLogs(filters: Record<string, string>): Promise<Blob> { return firstValueFrom(this.http.get('/api/preventive/logs/export', { params: filters, responseType: 'blob' })); }
  clearAllLogs(): Promise<unknown> { return firstValueFrom(this.http.post('/api/logs/clear', {})); }
  clearAuditLogs(): Promise<unknown> { return firstValueFrom(this.http.post('/api/logs/audit/clear', {})); }
  clearPreventiveLogs(): Promise<unknown> { return firstValueFrom(this.http.post('/api/preventive/logs/clear', {})); }

  plcIdsFromConfig(config: ConfigPayload | null | undefined): string[] {
    return (config?.plcs || []).map((plc) => plc.id);
  }

  liveValue(plcId: string, fieldName: string): unknown {
    return this.liveSnapshot()?.values?.[`${plcId}.${fieldName}`]?.value;
  }
}
