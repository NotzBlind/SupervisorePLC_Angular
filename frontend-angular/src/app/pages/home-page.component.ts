import { Component, computed, effect, inject, signal } from '@angular/core';
import { DecimalPipe, NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgxEchartsDirective, provideEcharts } from 'ngx-echarts';
import { EChartsOption } from 'echarts';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { LiveMachineSummary, MachineRecord, PreventiveAlarm } from '../core/models';

@Component({
  standalone: true,
  imports: [NgIf, NgFor, FormsModule, DecimalPipe, PageShellComponent, NgxEchartsDirective],
  providers: [provideEcharts()],
  template: `
    <app-page-shell
      pageTitle="Dashboard"
      pageSubtitle="Gauge in alto e allarmi preventiva attivi in tabella sotto, come nella vecchia versione"
    >
      <section class="card stack">
        <div class="toolbar wrap">
          <div>
            <label>Vista</label>
            <select [ngModel]="mode()" (ngModelChange)="onModeChange($event)">
              <option value="machine">Macchina</option>
              <option value="station">Stazione</option>
            </select>
          </div>

          <div>
            <label>Selezione</label>
            <select [(ngModel)]="selectionModel">
              <option *ngFor="let option of options(); trackBy: trackOption" [value]="option.id">
                {{ option.label }}
              </option>
            </select>
          </div>

          <div>
            <label>Riepilogo</label>
            <div class="small" style="padding-top:.7rem">
              {{ selectedLabel() || '-' }}
            </div>
          </div>

        </div>

        <div class="gauge-grid">
          <div class="gauge-card" *ngFor="let gauge of gaugeCards(); trackBy: trackGauge">
            <div echarts class="gauge-chart" [options]="gauge.baseOption" [merge]="gauge.mergeOption"></div>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat">
            <span>Pezzi buoni</span>
            <strong>{{ displayedStats().good | number:'1.0-0' }}</strong>
          </div>
          <div class="stat">
            <span>Pezzi scarto</span>
            <strong>{{ displayedStats().scrap | number:'1.0-0' }}</strong>
          </div>
        <div class="stat">
          <span>Totale pezzi</span>
          <strong>{{ displayedStats().total | number:'1.0-0' }}</strong>
        </div>
        </div>

        <div class="small">
          Suggerimento: puoi passare da <strong>Macchina</strong> a
          <strong>Stazione</strong> per vedere i gauge sul singolo PLC della
          stazione.
        </div>
      </section>

      <section class="card stack" style="margin-top:1rem">
        <div class="toolbar wrap">
          <div>
            <h3 style="margin:0">
              Allarmi Preventiva
              <span class="status-box" style="margin-left:.4rem">
                {{ activeAlarms().length }}
              </span>
            </h3>
          </div>

          <div class="actions wrap">
            <button (click)="refreshActive()">Aggiorna</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Data/Ora</th>
                <th>Tag</th>
                <th>ID</th>
                <th>Testo</th>
                <th>Contatore</th>
                <th>Stato</th>
                <th>Azione</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let item of activeAlarms()" [class.alarm-pre]="item.state === 'prealarm'" [class.alarm-live]="item.state !== 'prealarm'">
                <td>{{ alarmTriggeredAtLabel(item) }}</td>
                <td>
                  <span
                    class="badge"
                    [class.badge-ok]="((item.tag || 'maintenance') === 'production')"
                  >
                    {{ item.tag === 'production' ? 'Produzione' : 'Manutenzione' }}
                  </span>
                </td>
                <td class="mono">{{ alarmIdLabel(item) }}</td>
                <td>{{ item.text || '-' }}</td>
                <td class="mono">{{ counterLabel(item) }}</td>
                <td>{{ item.state === 'prealarm' ? 'Pre allarme' : 'Allarme' }}</td>
                <td>
                  <button class="primary" (click)="reset(item)">Reset</button>
                </td>
              </tr>

              <tr *ngIf="!activeAlarms().length">
                <td colspan="7" class="center small">Nessun allarme attivo</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div
        class="modal-backdrop"
        *ngIf="resetOpen()"
        (click)="closeResetDialog()"
      ></div>

      <section class="modal reset-modal" *ngIf="resetOpen()">
        <div class="modal-head">
          <h2>Login</h2>
          <button class="icon" (click)="closeResetDialog()">✕</button>
        </div>

        <p class="small">
          Conferma le credenziali per resettare l'allarme
          (richiesto anche se sei già loggato).
        </p>

        <div class="reset-form-grid">
          <input
            [(ngModel)]="resetUsername"
            autocomplete="username"
            placeholder="Username"
          />
          <input
            [(ngModel)]="resetPassword"
            type="password"
            autocomplete="current-password"
            placeholder="Password"
            (keyup.enter)="confirmReset()"
          />
        </div>

        <div class="error" *ngIf="resetError()">{{ resetError() }}</div>

        <div class="actions wrap" style="align-items:center">
          <button class="primary" (click)="confirmReset()">Login</button>
          <span class="small">
            Se non hai utenti, crea il primo via /docs endpoint users (bootstrap).
          </span>
        </div>
      </section>
    </app-page-shell>
  `,
  styles: [`
    .toolbar label {
      display: block;
      margin-bottom: 8px;
      color: var(--muted, #8ea3c7);
      font-weight: 600;
    }

    .toolbar .small {
      display: inline-block;
    }

    .gauge-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
    }

    .gauge-card {
      display: flex;
      justify-content: center;
      align-items: center;
      min-height: 170px;
      padding: 10px;
    }

    .gauge-chart {
      width: 100%;
      height: 170px;
    }

    .reset-modal {
      max-width: 680px;
      width: min(92vw, 680px);
    }

    .alarm-pre td {
      box-shadow: inset 0 0 0 1px rgba(249, 115, 22, 0.5);
      background: rgba(249, 115, 22, 0.08);
    }

    .alarm-live td {
      box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.55);
      background: rgba(239, 68, 68, 0.10);
    }

    :host-context(html[data-theme='light']) .toolbar .small {
      padding: 10px 14px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.92);
      color: #0f172a;
      text-shadow: none;
      border-color: rgba(148, 163, 184, 0.26);
      border-style: solid;
      border-width: 1px;
      font-weight: 600;
    }

    :host-context(html[data-theme='light']) .stats-grid .stat strong {
      color: #0f172a;
      text-shadow: none;
    }

    :host-context(html[data-theme='light']) .stats-grid .stat span {
      color: #334155;
      font-weight: 600;
    }

    .reset-form-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1rem;
      margin: 0.75rem 0;
    }

    @media (max-width: 900px) {
      .gauge-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 700px) {
      .reset-form-grid {
        grid-template-columns: 1fr;
      }

      .gauge-grid {
        grid-template-columns: 1fr;
      }

      .gauge-card {
        min-height: 150px;
      }

      .gauge-chart {
        height: 150px;
      }
    }
  `],
})
export class HomePageComponent {
  private static readonly GAUGE_RED_MAX = 40;
  private static readonly GAUGE_ORANGE_MAX = 70;
  private readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);

  readonly machines = signal<MachineRecord[]>([]);
  readonly activeManual = signal<PreventiveAlarm[]>([]);
  readonly stableLiveMachines = signal<Record<string, LiveMachineSummary>>({});
  readonly stablePreventiveAlarms = signal<PreventiveAlarm[]>([]);

  readonly mode = signal<'machine' | 'station'>('machine');
  readonly selectedId = signal('');

  readonly resetOpen = signal(false);
  readonly resetError = signal('');
  readonly resetTargetId = signal('');
  readonly displayedGaugeMetrics = signal({
    oee: 0,
    availability: 0,
    performance: 0,
    quality: 0,
  });
  readonly displayedStats = signal({
    good: 0,
    scrap: 0,
    total: 0,
  });

  resetUsername = '';
  resetPassword = '';

  constructor() {
    void this.loadMachines();
    void this.refreshActive();

    effect(() => {
      const currentOptions = this.options();
      const selectedId = this.selectedId();
      if (currentOptions.length && !currentOptions.some((x) => x.id === selectedId)) {
        this.selectedId.set(currentOptions[0].id);
      }
    }, { allowSignalWrites: true });

    effect(() => {
      const m = this.metrics();
      const next = {
        oee: Number(m.oee || 0),
        availability: Number(m.availability || 0),
        performance: Number(m.performance || 0),
        quality: Number(m.quality || 0),
      };
      const current = this.displayedGaugeMetrics();
      if (
        current.oee === next.oee &&
        current.availability === next.availability &&
        current.performance === next.performance &&
        current.quality === next.quality
      ) {
        return;
      }
      this.displayedGaugeMetrics.set(next);
    }, { allowSignalWrites: true });

    effect(() => {
      const m = this.metrics();
      const next = {
        good: Number(m.good || 0),
        scrap: Number(m.scrap || 0),
        total: Number(m.total || 0),
      };
      const current = this.displayedStats();
      if (
        current.good === next.good &&
        current.scrap === next.scrap &&
        current.total === next.total
      ) {
        return;
      }
      this.displayedStats.set(next);
    }, { allowSignalWrites: true });

    effect(() => {
      const machines = this.liveMachineMap();
      if (!Object.keys(machines).length) {
        return;
      }
      this.stableLiveMachines.set(machines);
    }, { allowSignalWrites: true });

    effect(() => {
      const alarms = this.livePreventiveAlarms();
      const current = this.stablePreventiveAlarms();
      if (this.sameAlarmList(current, alarms)) {
        return;
      }
      this.stablePreventiveAlarms.set(alarms);
    }, { allowSignalWrites: true });

  }

  readonly livePreventiveAlarms = computed(() => this.api.liveSnapshot()?.preventive_alarms?.active || []);

  readonly activeAlarms = computed(() => {
    const live = this.stablePreventiveAlarms();
    return live.length ? live : this.activeManual();
  });

  readonly liveMachineMap = computed<Record<string, LiveMachineSummary>>(() => {
    return this.api.liveSnapshot()?.machines || {};
  });

  readonly displayMachineMap = computed<Record<string, LiveMachineSummary>>(() => {
    const liveMachines = this.liveMachineMap();
    if (Object.keys(liveMachines).length) {
      return liveMachines;
    }
    return this.stableLiveMachines();
  });

  readonly effectiveSelectedId = computed(() => {
    const selectedId = this.selectedId();
    const options = this.options();
    if (selectedId && options.some((x) => x.id === selectedId)) {
      return selectedId;
    }
    return options[0]?.id || '';
  });

  readonly options = computed(() => {
    const mode = this.mode();
    const liveMachines = this.displayMachineMap();
    const liveEntries = Object.entries(liveMachines);

    if (mode === 'machine' && liveEntries.length) {
      return liveEntries.map(([id, machine]) => ({
        id,
        label: `${id} ${machine?.name || ''}`.trim(),
      }));
    }

    if (mode === 'station' && liveEntries.length) {
      return liveEntries.flatMap(([machineId, machine]) =>
        (machine.stations || []).map((station) => ({
          id: `${machineId}::${station.id}`,
          label: `${machineId} - ${station.name || station.id}`.trim(),
        })),
      );
    }

    if (mode === 'machine') {
      return this.machines().map((machine) => ({
        id: machine.id,
        label: `${machine.id} ${machine.name || ''}`.trim(),
      }));
    }

    return this.machines().flatMap((machine) =>
      machine.stations.map((station) => ({
        id: `${machine.id}::${station.id}`,
        label: `${machine.id} — ${station.name || station.id}`.trim(),
      })),
    );
  });

  readonly selectedLabel = computed(() => {
    return this.options().find((x) => x.id === this.effectiveSelectedId())?.label || '';
  });

  readonly metrics = computed(() => {
    const machineMap = this.displayMachineMap();
    const mode = this.mode();
    const selectedId = this.effectiveSelectedId();

    if (mode === 'machine') {
      const machine = machineMap[selectedId];
      const totals = machine?.totals;

      return {
        good: Number(totals?.good || 0),
        scrap: Number(totals?.scrap || 0),
        total: Number(totals?.total || 0),
        oee: Number(totals?.oee_overall || 0),
        availability: Number(totals?.availability || 0),
        performance: Number(totals?.performance || 0),
        quality: Number(totals?.quality || 0),
      };
    }

    const [machineId, stationId] = selectedId.split('::');
    const station = machineMap[machineId]?.stations?.find((item: any) => item.id === stationId);

    return {
      good: Number(station?.good || 0),
      scrap: Number(station?.scrap || 0),
      total: Number(station?.total || 0),
      oee: Number(station?.oee || 0),
      availability: Number(station?.availability || 0),
      performance: Number(station?.performance || 0),
      quality: Number(station?.quality || 0),
    };
  });

  readonly gauges = computed(() => {
    const m = this.displayedGaugeMetrics();
    return [
      { label: 'OEE%', value: this.clamp(m.oee) },
      { label: 'A%', value: this.clamp(m.availability) },
      { label: 'P%', value: this.clamp(m.performance) },
      { label: 'Q%', value: this.clamp(m.quality) },
    ];
  });

  readonly gaugeCards = computed(() =>
    this.gauges().map((gauge) => ({
      key: gauge.label,
      baseOption: this.gaugeBaseOption(gauge.label),
      mergeOption: this.gaugeMergeOption(gauge),
    })),
  );

  gaugeBaseOption(label: string): EChartsOption {
    return {
      animation: false,
      series: [
        {
          type: 'gauge',
          startAngle: 210,
          endAngle: -30,
          min: 0,
          max: 100,
          radius: '98%',
          center: ['50%', '58%'],
          progress: {
            show: true,
            width: 18,
            roundCap: true,
          },
          axisLine: {
            lineStyle: {
              width: 18,
              color: [[1, 'rgba(255,255,255,0.12)']],
            },
          },
          splitLine: { show: false },
          axisTick: { show: false },
          axisLabel: { show: false },
          pointer: {
            show: false,
          },
          anchor: {
            show: false,
          },
          detail: {
            valueAnimation: false,
            offsetCenter: [0, '8%'],
            color: '#f8fafc',
            fontSize: 22,
            fontWeight: 800,
          },
          title: {
            offsetCenter: [0, '34%'],
            color: '#cbd5e1',
            fontSize: 12,
            fontWeight: 700,
          },
          itemStyle: {
            shadowBlur: 18,
            shadowColor: 'rgba(255,255,255,0.06)',
          },
          data: [{ value: 0, name: label }],
        },
      ],
    };
  }

  gaugeMergeOption(gauge: { label: string; value: number }): EChartsOption {
    const value = this.clamp(gauge.value);
    const color = this.gaugeColor(value);
    return {
      series: [
        {
          progress: {
            itemStyle: { color },
          },
          detail: {
            formatter: () => `${value.toFixed(1)}%`,
          },
          itemStyle: {
            shadowBlur: 18,
            shadowColor: `${color}44`,
          },
          data: [{ value, name: gauge.label }],
        },
      ],
    };
  }

  get selectionModel(): string {
    return this.effectiveSelectedId();
  }

  set selectionModel(value: string) {
    this.selectedId.set(String(value || ''));
  }

  async refreshActive(): Promise<void> {
    try {
      const response = await this.api.getPreventiveActive();
      this.activeManual.set(response.items || []);
    } catch {
      this.activeManual.set([]);
    }
  }

  onModeChange(value: 'machine' | 'station'): void {
    this.mode.set(value);
    this.selectedId.set('');
  }

  trackOption(_: number, option: { id: string }): string {
    return option.id;
  }

  trackGauge(_: number, gauge: { key: string }): string {
    return gauge.key;
  }

  reset(item: PreventiveAlarm): void {
    const alarmId = this.alarmIdLabel(item);
    if (!alarmId || alarmId === '-') {
      this.toast.error('ID allarme non valido');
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

      if (!alarmId) {
        throw new Error('ID allarme non valido');
      }

      if (!username || !password) {
        throw new Error('Inserisci username e password');
      }

      await this.api.resetPreventive(alarmId, username, password);
      await this.refreshActive();
      this.toast.success('Allarme resettato');
      this.closeResetDialog();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Errore durante il reset';
      this.resetError.set(msg);
      this.toast.error(msg);
    }
  }

  alarmTriggeredAtLabel(item: PreventiveAlarm): string {
    const x = item as any;
    return this.formatAlarmTimestamp(x.active_since || x.first_ts || x.ts);
  }

  alarmIdLabel(item: PreventiveAlarm): string {
    const x = item as any;
    return String(x.alarm_id || item.id || '-');
  }

  counterLabel(item: PreventiveAlarm): string {
    const x = item as any;

    const sourceName =
      x.counter_var ||
      x.counter_name ||
      x.source ||
      '-';

    const left =
      item.plc_id && sourceName !== '-'
        ? `${item.plc_id}.${sourceName}`
        : (item.plc_id || sourceName || '-');

    const current = x.counter_value ?? x.value ?? '-';
    const trigger = x.trigger ?? x.threshold ?? '-';

    return `${left} = ${current} / ${trigger}`;
  }

  private async loadMachines(): Promise<void> {
    try {
      const response = await this.api.getDashboardMachines();
      this.machines.set(response.machines || []);
    } catch {
      this.machines.set([]);
    }
  }

  private clamp(value: number): number {
    return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  }

  private gaugeColor(value: number): string {
    if (value >= HomePageComponent.GAUGE_ORANGE_MAX) {
      return '#22c55e';
    }
    if (value > HomePageComponent.GAUGE_RED_MAX) {
      return '#f59e0b';
    }
    return '#ef4444';
  }

  private sameAlarmList(a: PreventiveAlarm[], b: PreventiveAlarm[]): boolean {
    if (a.length !== b.length) {
      return false;
    }
    for (let index = 0; index < a.length; index += 1) {
      if (this.alarmSignature(a[index]) !== this.alarmSignature(b[index])) {
        return false;
      }
    }
    return true;
  }

  private alarmSignature(item: PreventiveAlarm | undefined): string {
    const entry = item as any;
    return [
      String(entry?.id || ''),
      String(entry?.alarm_id || ''),
      String(entry?.plc_id || ''),
      String(entry?.state || ''),
      String(entry?.text || ''),
      String(entry?.ts || ''),
      String(entry?.active_since || ''),
      String(entry?.counter_value ?? ''),
      String(entry?.trigger ?? ''),
    ].join('|');
  }

  private formatAlarmTimestamp(value: unknown): string {
    const raw = String(value || '').trim();
    if (!raw) return '-';

    const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) return raw;

    return parsed.toLocaleString('it-IT');
  }
}
