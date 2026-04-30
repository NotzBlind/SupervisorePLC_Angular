import { Component, computed, inject, signal } from '@angular/core';
import { NgFor, NgIf, NgClass, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { PlcField, PlcMeta, PreventiveAlarm } from '../core/models';
import { ToastService } from '../core/toast.service';

interface PreventiveStoreAlarm {
  id: string;
  source_var: string;
  pre_alarm_value?: number | null;
  trigger_value: number;
  text: string;
  tag: 'maintenance' | 'production';
  enabled: boolean;
  reset_source_on_ack?: boolean;
}

interface PreventiveStoreEntry {
  alarm_output?: {
    var?: string;
    on_value?: number;
    off_value?: number;
  };
  alarms?: PreventiveStoreAlarm[];
}

interface PreventiveConfigResponse {
  plcs?: Record<string, PreventiveStoreEntry>;
}

@Component({
  standalone: true,
  imports: [NgIf, NgFor, NgClass, FormsModule, DatePipe, PageShellComponent],
  template: `
    <app-page-shell
      pageTitle="Allarmi preventiva"
      pageSubtitle="Configurazione uscite, regole di allarme e reset"
    >
      <div class="grid" *ngIf="auth.canOperate(); else forbidden">
        <section class="card stack">
          <div class="toolbar wrap">
            <div>
              <h3 style="margin:0">Allarmi attivi</h3>
              <div class="small">Vista operativa con reset rapido</div>
            </div>
            <div class="actions wrap">
              <span class="status-box" [class.status-ok]="activeAlarms().length === 0" [class.status-ko]="activeAlarms().length > 0">
                Attivi: <strong>{{ activeAlarms().length }}</strong>
              </span>
              <button (click)="loadActive()">Aggiorna</button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Inizio</th>
                  <th>Tag</th>
                  <th>ID</th>
                  <th>PLC</th>
                  <th>Testo</th>
                  <th>Valore</th>
                  <th>Stato</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let item of activeAlarms()" [ngClass]="activeAlarmVisualClass(item)">
                  <td>{{ alarmTriggeredAtLabel(item) }}</td>
                  <td>
                    <span class="badge" [class.badge-ok]="(item.tag || 'maintenance') === 'production'">
                      {{ item.tag === 'production' ? 'Produzione' : 'Manutenzione' }}
                    </span>
                  </td>
                  <td class="mono">{{ item.alarm_id || item.id }}</td>
                  <td class="mono">{{ item.plc_id || '-' }}</td>
                  <td>{{ item.text || '-' }}</td>
                  <td>{{ item.counter_value ?? '-' }}</td>
                  <td>{{ item.state === 'prealarm' ? 'Pre allarme' : 'Allarme' }}</td>
                  <td>
                    <button class="primary" (click)="reset(item)">Reset</button>
                  </td>
                </tr>
                <tr *ngIf="!activeAlarms().length">
                  <td colspan="8" class="center small">Nessun allarme attivo</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="card stack">
          <div class="toolbar wrap">
            <div>
              <h3 style="margin:0">Configurazione</h3>
              <div class="small">Un tab per ogni PLC</div>
            </div>
            <div class="actions wrap">
              <button (click)="reloadAll()">Ricarica</button>
              <button class="primary" (click)="newAlarm()">Nuovo allarme</button>
            </div>
          </div>

          <div class="tab-strip">
            <button
              *ngFor="let plc of plcs()"
              class="tab-btn"
              [class.active]="selectedPlc() === plc.id"
              (click)="selectPlc(plc.id)"
              type="button"
            >
              {{ plc.id }}
            </button>
          </div>

          <section class="card stack" *ngIf="currentPlcId() as plcId" style="padding:0.9rem">
            <div>
              <h4 style="margin:.1rem 0 .35rem">Uscita allarme</h4>
              <div class="small">Variabile scrivibile che si attiva quando esiste almeno un allarme attivo sul PLC.</div>
            </div>

            <div class="plc-form-grid grid">
              <div>
                <label>Variabile output</label>
                <select [(ngModel)]="output.var">
                  <option value="">(nessuna)</option>
                  <option *ngFor="let field of writableFields()" [value]="field.name">{{ field.name }}</option>
                </select>
              </div>
              <div>
                <label>Valore ON</label>
                <input type="number" [(ngModel)]="output.on_value" />
              </div>
              <div>
                <label>Valore OFF</label>
                <input type="number" [(ngModel)]="output.off_value" />
              </div>
            </div>

            <div class="actions wrap">
              <button class="primary" (click)="saveOutput()">Salva uscita</button>
            </div>
          </section>

          <section class="card stack" *ngIf="currentPlcId() as plcId" style="padding:0.9rem">
            <div class="toolbar wrap">
              <div>
                <h4 style="margin:.1rem 0 .35rem">Allarmi configurati</h4>
                <div class="small">Soglie e messaggi per {{ plcId }}</div>
              </div>
              <span class="status-box">Totale: <strong>{{ currentAlarms().length }}</strong></span>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                <tr>
                  <th>ID</th>
                  <th>Variabile contatore</th>
                  <th>Valore</th>
                  <th>Pre allarme</th>
                  <th>Trigger</th>
                  <th>Tag</th>
                  <th>Testo</th>
                  <th>Abilitato</th>
                  <th>Azioni</th>
                </tr>
              </thead>
              <tbody>
                  <tr *ngFor="let row of currentAlarms()">
                    <td class="mono">{{ row.id }}</td>
                    <td>{{ row.source_var }}</td>
                    <td>{{ currentAlarmValue(row) }}</td>
                    <td>{{ row.pre_alarm_value ?? '-' }}</td>
                    <td>{{ row.trigger_value }}</td>
                    <td>{{ row.tag }}</td>
                    <td>{{ row.text }}</td>
                    <td>{{ row.enabled ? 'Si' : 'No' }}</td>
                    <td>
                      <div class="actions wrap">
                        <button (click)="editAlarm(row)">Modifica</button>
                        <button (click)="deleteAlarm(row)">Elimina</button>
                      </div>
                    </td>
                  </tr>
                  <tr *ngIf="!currentAlarms().length">
                    <td colspan="9" class="center small">Nessun allarme configurato per questo PLC</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card stack" *ngIf="currentPlcId() as plcId" style="padding:0.9rem">
            <div class="toolbar wrap">
              <div>
                <h4 style="margin:.1rem 0 .35rem">Gestione allarme</h4>
                <div class="small">Il form compare solo quando premi Nuovo allarme o Modifica.</div>
              </div>
              <div class="actions wrap">
                <button class="primary" (click)="newAlarm()">Nuovo allarme</button>
                <button *ngIf="formVisible()" (click)="closeForm()">Chiudi</button>
              </div>
            </div>

            <div *ngIf="formVisible(); else hiddenForm">
              <div class="toolbar wrap form-head">
                <div>
                  <h4 style="margin:.1rem 0 .35rem">{{ editingId() ? 'Modifica allarme' : 'Nuovo allarme' }}</h4>
                  <div class="small">Configurazione per {{ plcId }}. Compila soglie, stato e comportamento di reset.</div>
                </div>
                <span *ngIf="editingId()" class="status-box">Editing: <strong>{{ editingId() }}</strong></span>
              </div>

              <div class="alarm-form-shell">
                <section class="alarm-form-panel">
                  <div class="alarm-panel-title">Identità</div>
                  <div class="plc-form-grid grid alarm-grid">
                    <div>
                      <label>ID allarme</label>
                      <input [(ngModel)]="alarmForm.id" [disabled]="!!editingId()" placeholder="Es. Prev001" />
                    </div>
                    <div>
                      <label>Variabile sorgente</label>
                      <select [(ngModel)]="alarmForm.source_var">
                        <option value="">Seleziona</option>
                        <option *ngFor="let field of sourceFields()" [value]="field.name">{{ field.name }}</option>
                      </select>
                    </div>
                    <div>
                      <label>Tag</label>
                      <select [(ngModel)]="alarmForm.tag">
                        <option value="maintenance">maintenance</option>
                        <option value="production">production</option>
                      </select>
                    </div>
                  </div>
                </section>

                <section class="alarm-form-panel">
                  <div class="alarm-panel-title">Soglie</div>
                  <div class="alarm-threshold-grid">
                    <div class="metric-box">
                      <label>Pre allarme</label>
                      <input type="number" [(ngModel)]="alarmForm.pre_alarm_value" placeholder="Opzionale" />
                    </div>
                    <div class="metric-box metric-box-strong">
                      <label>Trigger allarme</label>
                      <input type="number" [(ngModel)]="alarmForm.trigger_value" />
                    </div>
                  </div>
                </section>

                <section class="alarm-form-panel">
                  <div class="alarm-panel-title">Comportamento</div>
                  <div class="alarm-toggle-grid">
                    <div class="switch-field switch-card">
                      <label>Abilitato</label>
                      <label class="switch">
                        <input type="checkbox" [ngModel]="alarmForm.enabledSelect === '1'" (ngModelChange)="alarmForm.enabledSelect = $event ? '1' : '0'" />
                        <span class="switch-slider"></span>
                        <span class="switch-text">{{ alarmForm.enabledSelect === '1' ? 'Si' : 'No' }}</span>
                      </label>
                    </div>
                    <div class="switch-field switch-card">
                      <label>Reset DM a 0 su reset</label>
                      <label class="switch">
                        <input type="checkbox" [(ngModel)]="alarmForm.reset_source_on_ack" />
                        <span class="switch-slider"></span>
                        <span class="switch-text">{{ alarmForm.reset_source_on_ack ? 'Attivo' : 'Disattivo' }}</span>
                      </label>
                    </div>
                  </div>
                </section>

                <section class="alarm-form-panel">
                  <div class="alarm-panel-title">Messaggio</div>
                  <div>
                    <label>Testo allarme</label>
                    <textarea class="alarm-message-box" [(ngModel)]="alarmForm.text" placeholder="Messaggio da mostrare all'operatore"></textarea>
                  </div>
                </section>

                <div class="alarm-form-footer">
                  <button class="primary" (click)="saveAlarm()">{{ editingId() ? 'Salva modifiche' : 'Salva allarme' }}</button>
                  <button (click)="resetForm()">Pulisci</button>
                </div>
              </div>
            </div>

            <ng-template #hiddenForm>
              <div class="center small" style="padding:1rem;border:1px dashed rgba(255,255,255,.2);border-radius:12px">
                Premi <strong>Nuovo allarme</strong> o <strong>Modifica</strong> per aprire il form.
              </div>
            </ng-template>
          </section>
        </section>
      </div>

      <div class="modal-backdrop" *ngIf="resetOpen()" (click)="closeResetDialog()"></div>
      <section class="modal reset-modal" *ngIf="resetOpen()">
        <div class="modal-head">
          <h2>Login</h2>
          <button class="icon" (click)="closeResetDialog()">✕</button>
        </div>
        <p class="small">Conferma le credenziali per resettare l'allarme (richiesto anche se sei già loggato).</p>
        <div class="reset-form-grid">
          <input [(ngModel)]="resetUsername" autocomplete="username" placeholder="Username" />
          <input [(ngModel)]="resetPassword" type="password" autocomplete="current-password" placeholder="Password" (keyup.enter)="confirmReset()" />
        </div>
        <div class="error" *ngIf="resetError()">{{ resetError() }}</div>
        <div class="actions wrap" style="align-items:center">
          <button class="primary" (click)="confirmReset()">Login</button>
          <span class="small">Se non hai utenti, crea il primo via /docs endpoint users (bootstrap).</span>
        </div>
      </section>

      <ng-template #forbidden>
        <section class="card">Accesso consentito a operator, maintenance, admin e superadmin.</section>
      </ng-template>
    </app-page-shell>
  `,
  styles: [`
    .reset-modal{max-width:680px;width:min(92vw,680px)}
    .reset-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin:.75rem 0}
    @media (max-width: 700px){.reset-form-grid{grid-template-columns:1fr}}
    .alarm-pre td{ box-shadow: inset 0 0 0 1px rgba(249, 115, 22, 0.5); background: rgba(249, 115, 22, 0.08); }
    .alarm-live td{ box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.55); background: rgba(239, 68, 68, 0.10); }
    .form-head{margin-bottom:.25rem}
    .alarm-form-shell{display:grid;gap:1rem}
    .alarm-form-panel{
      border:1px solid var(--border, rgba(148,163,184,.2));
      background: color-mix(in srgb, var(--panel, #0f172a) 78%, transparent);
      border-radius:16px;
      padding:1rem;
    }
    .alarm-panel-title{
      font-size:.82rem;
      letter-spacing:.08em;
      text-transform:uppercase;
      color:var(--muted, #94a3b8);
      margin-bottom:.8rem;
      font-weight:700;
    }
    .alarm-grid{grid-template-columns:repeat(3, minmax(0, 1fr))}
    .alarm-threshold-grid{display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:1rem}
    .metric-box{
      border:1px solid var(--border, rgba(148,163,184,.2));
      border-radius:14px;
      padding:.9rem;
      background:rgba(255,255,255,.02);
    }
    .metric-box-strong{
      border-color:rgba(34,197,94,.35);
      box-shadow:inset 0 0 0 1px rgba(34,197,94,.08);
    }
    .alarm-toggle-grid{display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:1rem}
    .switch-field{display:flex;flex-direction:column;gap:.4rem;justify-content:flex-end}
    .switch-card{
      border:1px solid var(--border, rgba(148,163,184,.2));
      border-radius:14px;
      padding:.9rem;
      background:rgba(255,255,255,.02);
      min-height:88px;
    }
    .switch{display:inline-flex;align-items:center;gap:.7rem;cursor:pointer;user-select:none}
    .switch input{position:absolute;opacity:0;width:0;height:0}
    .switch-slider{
      position:relative;display:inline-block;width:48px;height:28px;border-radius:999px;
      background:rgba(148,163,184,.35);border:1px solid rgba(148,163,184,.42);transition:.18s ease;
    }
    .switch-slider::after{
      content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:999px;
      background:#fff;box-shadow:0 2px 8px rgba(15,23,42,.18);transition:.18s ease;
    }
    .switch input:checked + .switch-slider{
      background:rgba(34,197,94,.88);border-color:rgba(22,163,74,.95);
    }
    .switch input:checked + .switch-slider::after{ transform:translateX(20px); }
    .switch-text{ color:var(--muted, #94a3b8); font-size:.92rem; }
    .alarm-form-footer{display:flex;gap:.75rem;justify-content:flex-end;flex-wrap:wrap}
    .alarm-message-box{
      min-height:120px;
      resize:vertical;
      width:100%;
    }
    :host-context([data-theme='light']) .alarm-form-panel,
    :host-context([data-theme='light']) .metric-box,
    :host-context([data-theme='light']) .switch-card{
      background:rgba(250,245,238,.92);
      border-color:rgba(148,163,184,.28);
    }
    @media (max-width: 900px){
      .alarm-grid,.alarm-threshold-grid,.alarm-toggle-grid{grid-template-columns:1fr}
    }
  `],
})
export class PreventivePageComponent {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);
  readonly plcs = signal<PlcMeta[]>([]);
  readonly active = signal<PreventiveAlarm[]>([]);
  readonly config = signal<PreventiveConfigResponse>({ plcs: {} });
  readonly selectedPlc = signal('');
  readonly editingId = signal<string | null>(null);
  readonly formVisible = signal(false);

  output = { var: '', on_value: 1, off_value: 0 };
  alarmForm = this.emptyAlarmForm();

  constructor() {
    void this.boot();
  }

  readonly currentPlcId = computed(() => {
    const current = this.selectedPlc();
    if (current) return current;
    return this.plcs()[0]?.id || '';
  });

  readonly currentEntry = computed<PreventiveStoreEntry>(() => {
    const plcId = this.currentPlcId();
    return this.config().plcs?.[plcId] || { alarm_output: { var: '', on_value: 1, off_value: 0 }, alarms: [] };
  });

  readonly currentAlarms = computed(() => this.currentEntry().alarms || []);

  readonly writableFields = computed<PlcField[]>(() => {
    const plc = this.plcs().find((x) => x.id === this.currentPlcId());
    return (plc?.dm_fields || []).filter((field) => String(field.access || '').toUpperCase().includes('W'));
  });

  readonly sourceFields = computed<PlcField[]>(() => {
    const plc = this.plcs().find((x) => x.id === this.currentPlcId());
    return (plc?.dm_fields || []).filter((field) => {
      const type = String(field.data_type || '').toUpperCase();
      if (type.includes('BOOL')) return false;
      const access = String(field.access || '').toUpperCase();
      return access.includes('R') || access.includes('W');
    });
  });

  readonly activeAlarms = computed(() => {
    const live = this.api.liveSnapshot()?.preventive_alarms?.active || [];
    if (live.length) return live;
    return (this.active() || []).map((item) => ({ ...item, state: 'alarm' as const }));
  });

  async boot(): Promise<void> {
    try {
      const meta = await this.api.getPlcMeta();
      this.plcs.set(meta.plcs || []);
      this.selectedPlc.set(this.plcs()[0]?.id || '');
      await this.reloadAll();
    } catch (error) {
      this.fail(error);
    }
  }

  async reloadAll(): Promise<void> {
    try {
      await Promise.all([this.loadActive(), this.loadConfig()]);
      this.syncOutputFromConfig();
      this.ok('Configurazione preventiva caricata');
    } catch (error) {
      this.fail(error);
    }
  }

  async loadActive(): Promise<void> {
    try {
      this.active.set((await this.api.getPreventiveActive()).items || []);
    } catch (error) {
      this.fail(error);
    }
  }

  async loadConfig(): Promise<void> {
    try {
      this.config.set((await this.api.getPreventiveConfig()) as PreventiveConfigResponse);
      this.syncOutputFromConfig();
    } catch (error) {
      this.fail(error);
    }
  }

  selectPlc(plcId: string): void {
    this.selectedPlc.set(plcId);
    this.syncOutputFromConfig();
    this.editingId.set(null);
    this.formVisible.set(false);
    this.alarmForm = this.emptyAlarmForm();
  }

  newAlarm(): void {
    this.editingId.set(null);
    this.formVisible.set(true);
    this.alarmForm = this.emptyAlarmForm();
  }


  closeForm(): void {
    this.editingId.set(null);
    this.formVisible.set(false);
    this.alarmForm = this.emptyAlarmForm();
  }

  resetForm(): void {
    this.alarmForm = this.emptyAlarmForm();
  }

  editAlarm(row: PreventiveStoreAlarm): void {
    this.editingId.set(row.id);
    this.formVisible.set(true);
    this.alarmForm = {
      id: row.id,
      source_var: row.source_var,
      pre_alarm_value: row.pre_alarm_value ?? null,
      trigger_value: Number(row.trigger_value ?? 0),
      text: row.text,
      tag: row.tag || 'maintenance',
      enabledSelect: row.enabled ? '1' : '0',
      reset_source_on_ack: !!row.reset_source_on_ack,
    };
  }

  async saveOutput(): Promise<void> {
    try {
      await this.api.savePreventiveOutput(this.currentPlcId(), {
        var: this.output.var,
        on_value: Number(this.output.on_value ?? 1),
        off_value: Number(this.output.off_value ?? 0),
      });
      await this.loadConfig();
      this.ok('Uscita allarme salvata');
    } catch (error) {
      this.fail(error);
    }
  }

  async saveAlarm(): Promise<void> {
    try {
      const preAlarm = this.toOptionalInt(this.alarmForm.pre_alarm_value);
      const trigger = Number(this.alarmForm.trigger_value ?? 0);
      if (preAlarm !== null && preAlarm >= trigger) {
        throw new Error('Il valore di pre allarme deve essere minore del trigger');
      }
      await this.api.savePreventiveAlarm(this.currentPlcId(), {
        id: String(this.alarmForm.id || '').trim(),
        source_var: String(this.alarmForm.source_var || '').trim(),
        pre_alarm_value: preAlarm,
        trigger_value: trigger,
        text: String(this.alarmForm.text || '').trim(),
        tag: this.alarmForm.tag,
        enabled: this.alarmForm.enabledSelect === '1',
        reset_source_on_ack: !!this.alarmForm.reset_source_on_ack,
      });
      await this.loadConfig();
      this.editingId.set(null);
      this.formVisible.set(false);
      this.alarmForm = this.emptyAlarmForm();
      this.ok('Allarme salvato');
    } catch (error) {
      this.fail(error);
    }
  }

  async deleteAlarm(row: PreventiveStoreAlarm): Promise<void> {
    try {
      if (!confirm(`Eliminare ${row.id}?`)) return;
      await this.api.deletePreventiveAlarm(this.currentPlcId(), row.id);
      if (this.editingId() === row.id) this.newAlarm();
      await this.loadConfig();
      this.ok('Allarme eliminato');
    } catch (error) {
      this.fail(error);
    }
  }

  readonly resetOpen = signal(false);
  readonly resetError = signal('');
  readonly resetTargetId = signal('');
  resetUsername = '';
  resetPassword = '';

  reset(alarm: PreventiveAlarm): void {
    const alarmId = String(alarm.alarm_id || alarm.id || '');
    if (!alarmId) {
      this.fail(new Error('ID allarme non valido'));
      return;
    }
    this.resetTargetId.set(alarmId);
    this.resetUsername = this.auth.me()?.username || '';
    this.resetPassword = '';
    this.resetError.set('');
    this.resetOpen.set(true);
  }

  closeResetDialog(): void {
    this.resetOpen.set(false);
    this.resetError.set('');
    this.resetPassword = '';
  }

  async confirmReset(): Promise<void> {
    try {
      const alarmId = this.resetTargetId();
      const username = this.resetUsername.trim();
      const password = this.resetPassword;
      if (!alarmId) throw new Error('ID allarme non valido');
      if (!username || !password) throw new Error('Inserisci username e password');

      await this.api.resetPreventive(alarmId, username, password);
      await this.loadActive();
      this.ok('Allarme resettato');
      this.closeResetDialog();
    } catch (error) {
      const msg = ((error as { error?: { detail?: string } })?.error?.detail) || (error instanceof Error ? error.message : 'Errore');
      this.resetError.set(msg);
      this.toast.error(msg);
    }
  }

  private syncOutputFromConfig(): void {
    const current = this.currentEntry().alarm_output || {};
    this.output = {
      var: String(current.var || ''),
      on_value: Number(current.on_value ?? 1),
      off_value: Number(current.off_value ?? 0),
    };
  }

  private emptyAlarmForm(): {
    id: string;
    source_var: string;
    pre_alarm_value: number | null;
    trigger_value: number;
    text: string;
    tag: 'maintenance' | 'production';
    enabledSelect: '1' | '0';
    reset_source_on_ack: boolean;
  } {
    return {
      id: '',
      source_var: '',
      pre_alarm_value: null,
      trigger_value: 0,
      text: '',
      tag: 'maintenance',
      enabledSelect: '1',
      reset_source_on_ack: false,
    };
  }

  currentAlarmValue(row: PreventiveStoreAlarm): number | string {
    const plcId = this.currentPlcId();
    if (!plcId || !row.source_var) return '-';
    const value = this.api.liveValue(plcId, row.source_var);
    const num = Number(value);
    return Number.isFinite(num) ? num : '-';
  }

  activeAlarmVisualClass(alarm: PreventiveAlarm): string {
    const row = this.findAlarmConfig(alarm);
    if (!row) return '';
    const current = this.activeAlarmNumber(alarm);
    if (current === null) return '';
    if (current >= Number(row.trigger_value ?? 0)) return 'alarm-live';
    const pre = row.pre_alarm_value;
    if (pre !== null && pre !== undefined && current >= Number(pre)) return 'alarm-pre';
    return '';
  }

  private activeAlarmNumber(alarm: PreventiveAlarm): number | null {
    const current = Number(alarm.counter_value ?? alarm.current_value);
    return typeof current === 'number' ? current : null;
  }

  private findAlarmConfig(alarm: PreventiveAlarm): PreventiveStoreAlarm | null {
    const plcId = String(alarm.plc_id || '').trim();
    const alarmId = String(alarm.alarm_id || alarm.id || '').trim();
    if (!plcId || !alarmId) return null;
    const entry = this.config().plcs?.[plcId];
    const row = (entry?.alarms || []).find((item) => String(item.id || '').trim() === alarmId);
    return row || null;
  }

  private toOptionalInt(value: unknown): number | null {
    if (value === '' || value === null || value === undefined) return null;
    const num = Number(value);
    return Number.isFinite(num) ? Math.trunc(num) : null;
  }

  alarmTriggeredAtLabel(item: PreventiveAlarm): string {
    return this.formatAlarmTimestamp(item.active_since || item.first_ts || item.ts);
  }

  private formatAlarmTimestamp(value: unknown): string {
    const raw = String(value || '').trim();
    if (!raw) return '-';

    const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) return raw;

    return parsed.toLocaleString('it-IT');
  }

  private ok(msg: string): void {
    this.toast.success(msg);
  }

  private fail(error: unknown): void {
    this.toast.error(((error as { error?: { detail?: string } })?.error?.detail) || (error instanceof Error ? error.message : 'Errore'));
  }
}
