import { Component, HostListener, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { DecimalPipe, NgFor, NgIf } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { EChartsOption } from 'echarts';
import { NgxEchartsDirective, provideEcharts } from 'ngx-echarts';
import { ApiService } from '../core/api.service';
import { LiveMachineSummary, MachineRecord, PreventiveAlarm } from '../core/models';

@Component({
  standalone: true,
  imports: [NgIf, NgFor, DecimalPipe, NgxEchartsDirective],
  providers: [provideEcharts()],
  template: `
    <section
      class="widget-shell"
      [class.compact]="compact()"
      [class.tight]="tightLayout()"
      [class.ultra-tight]="ultraTightLayout()"
      [class.alarm-flash]="filteredAlarms().length > 0"
    >
      <div class="widget-scale-wrap" [style.height.px]="scaledFrameHeight()" [style.width.px]="scaledFrameWidth()">
        <div
          class="widget-frame"
          [style.width.px]="frameWidth()"
          [style.min-height.px]="frameHeight()"
          [style.transform]="'scale(' + effectiveWidgetScale() + ')'"
        >
          <header class="widget-head" *ngIf="!compact()">
            <div>
              <p class="eyebrow">Widget macchina</p>
              <h1>{{ machineTitle() }}</h1>
              <p class="subtitle">OEE, contatori e allarmi attivi della macchina con le sue stazioni associate</p>
            </div>
          </header>

          <section class="widget-card">
            <div class="compact-head" *ngIf="compact()">
              <div class="compact-title">{{ machineTitle() }}</div>
              <div class="compact-subtitle">Live macchina</div>
            </div>

            <div class="hero-grid">
              <article class="hero-gauge">
                <div class="gauge-title">OEE</div>
                <div echarts class="gauge-chart" [options]="gaugeBaseOption()" [merge]="gaugeMergeOption()"></div>
              </article>

              <div class="metrics-stack">
                <div class="counter-gauge-grid">
                  <article class="counter-gauge-card" *ngFor="let gauge of counterGaugeCards(); trackBy: trackCounterGauge">
                    <div class="counter-gauge-title">{{ gauge.title }}</div>
                    <div echarts class="counter-gauge-chart" [options]="gauge.baseOption" [merge]="gauge.mergeOption"></div>
                  </article>
                </div>

                <article class="alarms-summary" [class.has-alarms]="filteredAlarms().length > 0">
                  <div class="alarms-summary-label">
                    <span>Allarmi attivi</span>
                    <strong>{{ filteredAlarms().length > 0 ? 'Presenza allarmi' : 'Nessun allarme attivo' }}</strong>
                  </div>
                  <div class="alarms-summary-count">{{ filteredAlarms().length | number:'1.0-0' }}</div>
                </article>
              </div>
            </div>

            <section class="stations-block" *ngIf="stationCards().length">
              <div class="section-head">Stazioni associate</div>
              <div class="stations-grid">
                <article
                  class="station-card selector-card"
                  [class.active]="selectedStationId() === ''"
                  (click)="selectedStationId.set('')"
                >
                  <div class="station-name">Tutte</div>
                  <div class="station-meta">Vista macchina</div>
                  <div class="station-values">
                    <span>OEE <strong>{{ aggregateStationMetrics().oee | number:'1.1-1' }}%</strong></span>
                    <span>Buoni <strong>{{ aggregateStationMetrics().good | number:'1.0-0' }}</strong></span>
                    <span>Scarti <strong>{{ aggregateStationMetrics().scrap | number:'1.0-0' }}</strong></span>
                  </div>
                </article>
                <article
                  class="station-card selector-card"
                  *ngFor="let station of stationCards(); trackBy: trackStation"
                  [class.active]="station.id === selectedStationId()"
                  (click)="selectedStationId.set(station.id)"
                >
                  <div class="station-name">{{ station.name }}</div>
                  <div class="station-meta">{{ station.plcId }}</div>
                  <div class="station-values">
                    <span>OEE <strong>{{ station.oee | number:'1.1-1' }}%</strong></span>
                    <span>Buoni <strong>{{ station.good | number:'1.0-0' }}</strong></span>
                    <span>Scarti <strong>{{ station.scrap | number:'1.0-0' }}</strong></span>
                  </div>
                </article>
              </div>
            </section>

            <section class="alarms-block">
              <div class="section-head">Allarmi in corso</div>
              <div class="alarm-empty" *ngIf="!filteredAlarms().length">Nessun allarme attivo per questa macchina.</div>

              <div class="alarms-list" *ngIf="filteredAlarms().length">
                <article class="alarm-card" *ngFor="let alarm of filteredAlarms(); trackBy: trackAlarm">
                  <div class="alarm-top">
                    <strong>{{ alarmTitle(alarm) }}</strong>
                    <span class="alarm-badge" [class.prealarm]="alarm.state === 'prealarm'">
                      {{ alarm.state === 'prealarm' ? 'Preallarme' : 'Allarme' }}
                    </span>
                  </div>
                  <div class="alarm-body">
                    <span>{{ alarm.text || 'Evento attivo' }}</span>
                    <span>{{ alarm.plc_id || '-' }}</span>
                  </div>
                </article>
              </div>
            </section>

            <div class="widget-footer">
              <div class="zoom-controls">
                <button type="button" class="zoom-button" (click)="adjustZoom(-0.1)">-</button>
                <span class="zoom-value">{{ zoomPercent() }}%</span>
                <button type="button" class="zoom-button" (click)="adjustZoom(0.1)">+</button>
              </div>
              <button
                type="button"
                class="install-button"
                *ngIf="installAvailable()"
                (click)="installWidget()"
              >
                Installa widget
              </button>
            </div>
          </section>
        </div>
      </div>
    </section>
  `,
  styles: [`
    :host {
      display: block;
      min-height: 100vh;
      color: #e5eefc;
      background:
        radial-gradient(circle at top, rgba(34, 197, 94, 0.14), transparent 30%),
        linear-gradient(180deg, #0c1630 0%, #091224 100%);
    }

    .widget-shell {
      min-height: 100vh;
      padding: clamp(0.6rem, 1.5vw, 1.1rem);
      display: grid;
      gap: clamp(0.55rem, 1.2vw, 0.9rem);
      align-content: start;
      overflow: hidden;
    }

    .widget-shell.alarm-flash {
      animation: widgetAlarmFlash 1.2s ease-in-out infinite;
    }

    .widget-scale-wrap {
      position: relative;
      width: 100%;
      overflow: hidden;
    }

    .widget-frame {
      transform-origin: top left;
      will-change: transform;
    }

    .widget-shell.compact {
      padding: 0.1rem;
      gap: 0.1rem;
    }

    .widget-shell.tight {
      padding: clamp(0.35rem, 0.9vw, 0.55rem);
      gap: clamp(0.35rem, 0.9vw, 0.55rem);
    }

    .widget-shell.ultra-tight {
      padding: 0.08rem;
      gap: 0.08rem;
    }

    .widget-head,
    .widget-card {
      border-radius: 24px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      backdrop-filter: blur(16px);
      box-shadow: 0 18px 42px rgba(2, 6, 23, 0.26);
    }

    .widget-head {
      display: flex;
      align-items: start;
      justify-content: space-between;
      gap: 0.45rem;
      padding: 1rem 1.2rem;
      background: rgba(7, 14, 30, 0.72);
    }

    .install-button {
      flex: 0 0 auto;
      min-height: 20px;
      padding: 0.16rem 0.34rem;
      border-radius: 999px;
      border: 1px solid rgba(34, 197, 94, 0.28);
      background: rgba(34, 197, 94, 0.16);
      color: #bbf7d0;
      font-size: 0.46rem;
      font-weight: 800;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      cursor: pointer;
      line-height: 1;
    }

    .widget-footer {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      justify-content: flex-end;
      padding-top: 0.2rem;
    }

    .widget-shell.compact .widget-footer {
      justify-content: space-between;
      padding-top: 0.1rem;
    }

    .zoom-controls {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      padding: 0.12rem 0.18rem;
      border-radius: 999px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(15, 23, 42, 0.72);
    }

    .zoom-button {
      min-width: 20px;
      min-height: 20px;
      border: 0;
      border-radius: 999px;
      background: rgba(30, 41, 59, 0.96);
      color: #e5eefc;
      font-weight: 800;
      line-height: 1;
      cursor: pointer;
    }

    .zoom-value {
      min-width: 2.9rem;
      text-align: center;
      color: #bfdbfe;
      font-size: 0.52rem;
      font-weight: 700;
      letter-spacing: 0.05em;
    }

    .eyebrow {
      margin: 0 0 0.35rem;
      font-size: 0.72rem;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: #7dd3fc;
    }

    h1 {
      margin: 0;
      font-size: clamp(1.2rem, 2vw, 1.8rem);
    }

    .subtitle {
      margin: 0.35rem 0 0;
      color: #94a3b8;
    }

    .widget-card {
      padding: clamp(0.75rem, 1.5vw, 1rem);
      background: rgba(9, 18, 36, 0.88);
      display: grid;
      gap: clamp(0.7rem, 1.3vw, 1rem);
      position: relative;
      overflow: hidden;
    }

    .widget-card::before {
      content: '';
      position: absolute;
      inset: 0 0 auto 0;
      height: 1px;
      background: linear-gradient(90deg, rgba(125, 211, 252, 0.1), rgba(34, 197, 94, 0.22), rgba(125, 211, 252, 0.1));
      pointer-events: none;
    }

    .widget-shell.tight .widget-card,
    .widget-shell.tight .widget-head {
      border-radius: 18px;
    }

    .widget-shell.ultra-tight .widget-card,
    .widget-shell.ultra-tight .widget-head {
      border-radius: 14px;
    }

    .widget-shell.compact .widget-card {
      min-height: calc(100vh - 1.2rem);
      padding: 0.28rem;
      gap: 0.2rem;
    }

    .widget-shell.tight .widget-card {
      padding: 0.28rem;
      gap: 0.2rem;
    }

    .widget-shell.ultra-tight .widget-card {
      padding: 0.18rem;
      gap: 0.12rem;
    }

    .compact-head {
      display: grid;
      justify-items: center;
      text-align: center;
      gap: 0.02rem;
    }

    .compact-head .install-button {
      margin-top: 0.08rem;
    }

    .compact-title {
      font-size: clamp(0.7rem, 0.9vw, 0.82rem);
      font-weight: 800;
      line-height: 1;
    }

    .widget-shell.tight .compact-title {
      font-size: 0.96rem;
    }

    .widget-shell.ultra-tight .compact-title {
      font-size: 0.9rem;
    }

    .compact-subtitle {
      color: #94a3b8;
      font-size: 0.48rem;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      line-height: 1;
    }

    .hero-grid {
      display: grid;
      grid-template-columns: minmax(220px, 34%) 1fr;
      gap: 0.18rem;
      align-items: stretch;
    }

    .widget-shell.tight .hero-grid {
      gap: 0.55rem;
    }

    .hero-gauge {
      padding: 0.18rem 0.12rem 0;
      border-radius: 8px;
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.82), rgba(11, 18, 32, 0.96));
      border: 1px solid rgba(59, 130, 246, 0.14);
    }

    .widget-shell.tight .hero-gauge {
      padding: 0.65rem 0.45rem 0.15rem;
      border-radius: 16px;
    }

    .widget-shell.ultra-tight .hero-gauge {
      padding: 0.5rem 0.35rem 0.05rem;
      border-radius: 12px;
    }

    .gauge-title {
      text-align: center;
      color: #94a3b8;
      font-size: 0.54rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      line-height: 1;
      font-weight: 700;
    }

    .gauge-chart {
      width: 100%;
      height: clamp(82px, 15vh, 120px);
    }

    .widget-shell.tight .gauge-chart {
      height: clamp(150px, 28vh, 210px);
    }

    .widget-shell.ultra-tight .gauge-chart {
      height: clamp(120px, 24vh, 170px);
    }

    .counter-gauge-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(160px, 100%), 1fr));
      gap: 0.16rem;
    }

    .metrics-stack {
      display: grid;
      gap: 0.16rem;
    }

    .counter-gauge-card {
      border-radius: 8px;
      padding: 0.2rem 0.22rem;
      background: rgba(15, 23, 42, 0.72);
      border: 1px solid rgba(148, 163, 184, 0.08);
    }

    .widget-shell.tight .counter-gauge-card {
      border-radius: 14px;
      padding: 0.55rem 0.6rem;
    }

    .widget-shell.ultra-tight .counter-gauge-card {
      border-radius: 12px;
      padding: 0.45rem 0.5rem;
    }

    .counter-gauge-title {
      text-align: center;
      color: #94a3b8;
      font-size: 0.52rem;
      margin-bottom: 0;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      line-height: 1;
    }

    .counter-gauge-chart {
      width: 100%;
      height: clamp(50px, 9vh, 72px);
    }

    .widget-shell.tight .counter-gauge-chart {
      height: clamp(92px, 14vh, 120px);
    }

    .widget-shell.ultra-tight .counter-gauge-chart {
      height: clamp(78px, 12vh, 100px);
    }

    .alarms-summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.28rem;
      padding: 0.2rem 0.24rem;
      border-radius: 8px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(15, 23, 42, 0.66);
    }

    .widget-shell.tight .alarms-summary {
      padding: 0.65rem 0.75rem;
      border-radius: 14px;
    }

    .widget-shell.ultra-tight .alarms-summary {
      padding: 0.5rem 0.6rem;
      border-radius: 12px;
      gap: 0.55rem;
    }

    .alarms-summary.has-alarms {
      border-color: rgba(239, 68, 68, 0.28);
      background: rgba(127, 29, 29, 0.22);
      box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.1);
    }

    .alarms-summary-label {
      display: grid;
      gap: 0.04rem;
    }

    .alarms-summary-label span {
      color: #94a3b8;
      font-size: 0.5rem;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      line-height: 1;
    }

    .alarms-summary-label strong {
      color: #f8fafc;
      font-size: 0.64rem;
      line-height: 1;
    }

    .alarms-summary-count {
      font-size: clamp(0.72rem, 1vw, 0.92rem);
      font-weight: 800;
      color: #f8fafc;
      line-height: 1;
    }

    .section-head {
      color: #bfdbfe;
      font-size: 0.52rem;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      margin-bottom: 0.02rem;
      line-height: 1;
      font-weight: 800;
    }

    .stations-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 0.14rem;
    }

    .widget-shell.tight .stations-grid {
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 0.45rem;
    }

    .widget-shell.ultra-tight .stations-grid {
      grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
      gap: 0.35rem;
    }

    .station-card,
    .alarm-card {
      padding: 0.2rem 0.24rem;
      border-radius: 8px;
      background:
        linear-gradient(180deg, rgba(15, 23, 42, 0.82), rgba(11, 18, 32, 0.9));
      border: 1px solid rgba(148, 163, 184, 0.08);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    }

    .selector-card {
      cursor: pointer;
      transition: border-color .18s ease, background .18s ease, transform .18s ease, box-shadow .18s ease;
    }

    .selector-card:hover {
      border-color: rgba(96, 165, 250, 0.26);
      transform: translateY(-1px);
    }

    .selector-card.active {
      border-color: rgba(34, 197, 94, 0.34);
      background:
        linear-gradient(180deg, rgba(34, 197, 94, 0.14), rgba(11, 18, 32, 0.92));
      box-shadow:
        inset 0 1px 0 rgba(255, 255, 255, 0.04),
        0 10px 22px rgba(34, 197, 94, 0.1);
    }

    .widget-shell.tight .station-card,
    .widget-shell.tight .alarm-card {
      padding: 0.55rem 0.65rem;
      border-radius: 14px;
    }

    .widget-shell.ultra-tight .station-card,
    .widget-shell.ultra-tight .alarm-card {
      padding: 0.45rem 0.55rem;
      border-radius: 12px;
    }

    .station-name {
      font-weight: 800;
      color: #f8fafc;
      font-size: 0.64rem;
      line-height: 1;
    }

    .station-meta {
      color: #7dd3fc;
      font-size: 0.5rem;
      margin-top: 0.02rem;
      margin-bottom: 0.08rem;
      line-height: 1;
    }

    .station-values {
      display: grid;
      gap: 0.04rem;
      color: #cbd5e1;
      font-size: 0.56rem;
      line-height: 1.05;
    }

    .station-values strong {
      color: #f8fafc;
      margin-left: 0.25rem;
    }

    .alarm-card {
      border-left: 3px solid rgba(239, 68, 68, 0.5);
    }

    .alarm-empty {
      color: #94a3b8;
      padding: 0.02rem 0;
      font-size: 0.54rem;
      line-height: 1.05;
    }

    .alarms-list {
      display: grid;
      gap: 0.12rem;
    }

    .alarm-top,
    .alarm-body {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      align-items: start;
    }

    .alarm-top {
      margin-bottom: 0.04rem;
    }

    .alarm-body {
      color: #cbd5e1;
      font-size: 0.54rem;
      line-height: 1.05;
    }

    .alarm-badge {
      flex: 0 0 auto;
      padding: 0.08rem 0.18rem;
      border-radius: 999px;
      background: rgba(239, 68, 68, 0.18);
      color: #fecaca;
      font-size: 0.46rem;
      font-weight: 700;
      border: 1px solid rgba(239, 68, 68, 0.28);
      line-height: 1;
    }

    .alarm-badge.prealarm {
      background: rgba(249, 115, 22, 0.18);
      color: #fed7aa;
      border-color: rgba(249, 115, 22, 0.28);
    }

    @media (max-width: 900px) {
      .hero-grid {
        grid-template-columns: 1fr;
      }
    }

    @media (max-height: 760px) {
      .widget-shell.compact .compact-head {
        gap: 0.08rem;
      }

      .widget-shell.compact .compact-title {
        font-size: 0.98rem;
      }

      .widget-shell.compact .compact-subtitle {
        font-size: 0.66rem;
      }

      .widget-shell.compact .gauge-chart {
        height: clamp(150px, 28vh, 210px);
      }

      .widget-shell.compact .counter-gauge-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 640px) {
      .widget-shell {
        padding: 0.7rem;
      }

      .counter-gauge-grid {
        grid-template-columns: 1fr;
      }

      .gauge-chart {
        height: 220px;
      }

      .alarm-top,
      .alarm-body {
        flex-direction: column;
        gap: 0.35rem;
      }
    }

    @keyframes widgetAlarmFlash {
      0%, 100% {
        background:
          radial-gradient(circle at top, rgba(34, 197, 94, 0.14), transparent 30%),
          linear-gradient(180deg, #0c1630 0%, #091224 100%);
        box-shadow: inset 0 0 0 0 rgba(239, 68, 68, 0);
      }

      50% {
        background:
          radial-gradient(circle at top, rgba(239, 68, 68, 0.22), transparent 34%),
          linear-gradient(180deg, #1a1120 0%, #130b18 100%);
        box-shadow: inset 0 0 0 2px rgba(239, 68, 68, 0.25);
      }
    }
  `],
})
export class WidgetPageComponent implements OnInit, OnDestroy {
  private static readonly GAUGE_RED_MAX = 40;
  private static readonly GAUGE_ORANGE_MAX = 70;

  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly machines = signal<MachineRecord[]>([]);
  readonly selectedMachineId = signal('');
  readonly selectedStationId = signal('');
  readonly compact = signal(false);
  readonly manualZoom = signal(1);
  readonly viewportWidth = signal(typeof window !== 'undefined' ? window.innerWidth : 1280);
  readonly viewportHeight = signal(typeof window !== 'undefined' ? window.innerHeight : 800);
  readonly installAvailable = signal(false);

  private deferredInstallPrompt: any = null;
  private previousManifestHref: string | null = null;

  constructor() {
    void this.loadMachines();

    const params = this.route.snapshot.queryParamMap;
    const machine = String(params.get('machine') || params.get('id') || '').trim();
    const station = String(params.get('station') || '').trim();
    const compact = String(params.get('compact') || '').toLowerCase();

    if (machine) {
      this.selectedMachineId.set(machine);
    }

    if (station) {
      this.selectedStationId.set(station);
    }

    if (compact === '1' || compact === 'true' || compact === 'yes') {
      this.compact.set(true);
    }

    effect(() => {
      const machines = this.machineOptions();
      const selected = this.selectedMachineId();
      if (machines.length && !machines.some((entry) => entry.id === selected)) {
        this.selectedMachineId.set(machines[0]?.id || '');
      }
    }, { allowSignalWrites: true });

    effect(() => {
      const stations = this.stationCards();
      const selected = this.selectedStationId();
      if (stations.length && !stations.some((entry) => entry.id === selected)) {
        this.selectedStationId.set('');
      }
    }, { allowSignalWrites: true });

    effect(() => {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: {
          machine: this.selectedMachineId() || null,
          station: this.selectedStationId() || null,
          compact: this.compact() ? '1' : null,
        },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });
  }

  ngOnInit(): void {
    this.swapManifest(this.widgetManifestHref());
    window.addEventListener('beforeinstallprompt', this.handleBeforeInstallPrompt as EventListener);
    window.addEventListener('appinstalled', this.handleAppInstalled as EventListener);
  }

  ngOnDestroy(): void {
    window.removeEventListener('beforeinstallprompt', this.handleBeforeInstallPrompt as EventListener);
    window.removeEventListener('appinstalled', this.handleAppInstalled as EventListener);
    this.restoreManifest();
  }

  readonly liveMachineMap = computed<Record<string, LiveMachineSummary>>(() => this.api.liveSnapshot()?.machines || {});
  readonly tightLayout = computed(() => this.viewportWidth() < 980 || this.viewportHeight() < 760);
  readonly ultraTightLayout = computed(() => this.viewportWidth() < 700 || this.viewportHeight() < 620);
  readonly frameWidth = computed(() => this.compact() ? 620 : Math.max(this.viewportWidth() - 16, 760));
  readonly frameHeight = computed(() => this.compact() ? 760 : Math.max(this.viewportHeight() - 16, 760));
  readonly widgetScale = computed(() => {
    if (!this.compact()) return 1;
    const widthScale = Math.max(0.68, Math.min(1, this.viewportWidth() / this.frameWidth()));
    const heightScale = Math.max(0.68, Math.min(1, this.viewportHeight() / this.frameHeight()));
    return Math.min(widthScale, heightScale);
  });
  readonly effectiveWidgetScale = computed(() => this.widgetScale() * this.manualZoom());
  readonly scaledFrameWidth = computed(() => Math.round(this.frameWidth() * this.effectiveWidgetScale()));
  readonly scaledFrameHeight = computed(() => Math.round(this.frameHeight() * this.effectiveWidgetScale()));
  readonly zoomPercent = computed(() => Math.round(this.manualZoom() * 100));
  readonly widgetManifestHref = computed(() => {
    const params = new URLSearchParams();
    const machineId = this.selectedMachineId().trim();
    const stationId = this.selectedStationId().trim();
    if (machineId) {
      params.set('machine', machineId);
    }
    if (stationId) {
      params.set('station', stationId);
    }
    if (this.compact()) {
      params.set('compact', '1');
    }
    const query = params.toString();
    return query ? `manifest-widget.webmanifest?${query}` : 'manifest-widget.webmanifest';
  });

  readonly machineOptions = computed(() => {
    const liveEntries = Object.entries(this.liveMachineMap());
    if (liveEntries.length) {
      return liveEntries.map(([id, machine]) => ({ id, name: machine?.name || '' }));
    }
    return this.machines().map((machine) => ({ id: machine.id, name: machine.name || '' }));
  });

  private readonly manifestSyncEffect = effect(() => {
    this.swapManifest(this.widgetManifestHref());
  });
  private readonly titleSyncEffect = effect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    document.title = this.machineTitle();
  });

  readonly selectedMachineConfig = computed(() => {
    const id = this.selectedMachineId();
    return this.machines().find((entry) => entry.id === id) || null;
  });

  readonly selectedMachineLive = computed(() => {
    const id = this.selectedMachineId();
    return this.liveMachineMap()[id] || null;
  });

  readonly selectedStationLive = computed(() => {
    const stationId = this.selectedStationId();
    if (!stationId) {
      return null;
    }
    return this.selectedMachineLive()?.stations?.find((station) => station.id === stationId) || null;
  });

  readonly aggregateStationMetrics = computed(() => {
    const stations = this.selectedMachineLive()?.stations || [];
    if (stations.length) {
      const good = stations.reduce((sum, entry) => sum + Number(entry.good || 0), 0);
      const scrap = stations.reduce((sum, entry) => sum + Number(entry.scrap || 0), 0);
      const total = good + scrap;
      const weightedOeeSource = stations.reduce(
        (sum, entry) => sum + (Number(entry.oee || 0) * (Number(entry.good || 0) + Number(entry.scrap || 0))),
        0,
      );
      return {
        oee: total > 0 ? weightedOeeSource / total : 0,
        good,
        scrap,
        total,
      };
    }

    const live = this.selectedMachineLive();
    const totals = live?.totals;
    return {
      oee: Number(totals?.oee_overall || 0),
      good: Number(totals?.good || 0),
      scrap: Number(totals?.scrap || 0),
      total: Number(totals?.total || 0),
    };
  });

  readonly machineMetrics = computed(() => {
    const station = this.selectedStationLive();
    if (station) {
      const good = Number(station.good || 0);
      const scrap = Number(station.scrap || 0);
      return {
        oee: Number(station.oee || 0),
        good,
        scrap,
        total: good + scrap,
      };
    }

    return this.aggregateStationMetrics();
  });

  readonly stationCards = computed(() => {
    const live = this.selectedMachineLive();
    if (!live?.stations?.length) {
      return [];
    }
    return live.stations.map((station) => ({
      id: station.id,
      name: station.name || station.id,
      plcId: station.plc_id,
      oee: Number(station.oee || 0),
      good: Number(station.good || 0),
      scrap: Number(station.scrap || 0),
    }));
  });

  readonly filteredAlarms = computed(() => {
    const liveSnapshot = this.api.liveSnapshot();
    const alarms = liveSnapshot?.preventive_alarms?.active || [];
    const selectedStation = this.selectedStationLive();
    if (selectedStation?.plc_id) {
      const stationPlcId = String(selectedStation.plc_id || '').trim();
      return alarms.filter((alarm) => String(alarm.plc_id || '').trim() === stationPlcId);
    }

    const machineConfig = this.selectedMachineConfig();
    if (!machineConfig?.stations?.length) {
      return [] as PreventiveAlarm[];
    }
    const plcIds = new Set(machineConfig.stations.map((station) => String(station.plc_id || '').trim()).filter(Boolean));
    return alarms.filter((alarm) => plcIds.has(String(alarm.plc_id || '').trim()));
  });

  readonly counterGaugeCards = computed(() => {
    const metrics = this.machineMetrics();
    const items = [
      { key: 'good', title: 'Buoni', value: Number(metrics.good || 0), color: '#22c55e' },
      { key: 'scrap', title: 'Scarti', value: Number(metrics.scrap || 0), color: '#f59e0b' },
      { key: 'total', title: 'Totale', value: Number(metrics.total || 0), color: '#38bdf8' },
    ];

    return items.map((item) => ({
      key: item.key,
      title: item.title,
      baseOption: this.counterGaugeBaseOption(item.title),
      mergeOption: this.counterGaugeMergeOption(item.value, item.color),
    }));
  });

  machineTitle(): string {
    const selected = this.machineOptions().find((entry) => entry.id === this.selectedMachineId());
    const station = this.stationCards().find((entry) => entry.id === this.selectedStationId());
    const machineTitle = selected ? `${selected.id} ${selected.name || ''}`.trim() : 'Widget macchina';
    return station ? `${machineTitle} · ${station.name}` : machineTitle;
  }

  gaugeBaseOption(): EChartsOption {
    return {
      animation: false,
      series: [
        {
          type: 'gauge',
          startAngle: 210,
          endAngle: -30,
          min: 0,
          max: 100,
          radius: '96%',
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
          pointer: { show: false },
          anchor: { show: false },
          detail: {
            valueAnimation: false,
            offsetCenter: [0, '8%'],
            color: '#f8fafc',
            fontSize: 30,
            fontWeight: 800,
          },
          title: {
            show: false,
          },
          itemStyle: {
            shadowBlur: 18,
            shadowColor: 'rgba(255,255,255,0.06)',
          },
          data: [{ value: 0, name: 'OEE' }],
        },
      ],
    };
  }

  gaugeMergeOption(): EChartsOption {
    const value = this.clamp(this.machineMetrics().oee);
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
            shadowBlur: 20,
            shadowColor: `${color}44`,
          },
          data: [{ value, name: 'OEE' }],
        },
      ],
    };
  }

  counterGaugeBaseOption(title: string): EChartsOption {
    return {
      animation: false,
      series: [
        {
          type: 'gauge',
          startAngle: 210,
          endAngle: -30,
          min: 0,
          max: 100,
          radius: '92%',
          center: ['50%', '58%'],
          progress: {
            show: true,
            width: 12,
            roundCap: true,
          },
          axisLine: {
            lineStyle: {
              width: 12,
              color: [[1, 'rgba(255,255,255,0.12)']],
            },
          },
          splitLine: { show: false },
          axisTick: { show: false },
          axisLabel: { show: false },
          pointer: { show: false },
          anchor: { show: false },
          detail: {
            valueAnimation: false,
            offsetCenter: [0, '8%'],
            color: '#f8fafc',
            fontSize: 20,
            fontWeight: 800,
            formatter: () => '0',
          },
          title: {
            show: false,
          },
          data: [{ value: 0, name: title }],
        },
      ],
    };
  }

  counterGaugeMergeOption(value: number, color: string): EChartsOption {
    const max = this.counterGaugeMax(value);
    const percent = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
    return {
      series: [
        {
          max: 100,
          progress: {
            itemStyle: { color },
          },
          detail: {
            formatter: () => `${Math.round(value)}`,
          },
          itemStyle: {
            shadowBlur: 18,
            shadowColor: `${color}33`,
          },
          data: [{ value: percent, name: '' }],
        },
      ],
    };
  }

  alarmTitle(alarm: PreventiveAlarm): string {
    const stationName = this.stationNameByPlcId(alarm.plc_id);
    const alarmId = String(alarm.alarm_id || alarm.id || '').trim();
    return [stationName, alarmId].filter(Boolean).join(' - ') || 'Evento attivo';
  }

  trackStation(_: number, station: { id: string }): string {
    return station.id;
  }

  trackCounterGauge(_: number, gauge: { key: string }): string {
    return gauge.key;
  }

  trackAlarm(_: number, alarm: PreventiveAlarm): string {
    return [alarm.state || '', alarm.plc_id || '', alarm.alarm_id || alarm.id || '', alarm.ts || alarm.active_since || ''].join('|');
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.viewportWidth.set(window.innerWidth);
    this.viewportHeight.set(window.innerHeight);
  }

  adjustZoom(delta: number): void {
    const next = Math.max(0.8, Math.min(1.4, this.manualZoom() + delta));
    this.manualZoom.set(Number(next.toFixed(2)));
  }

  async installWidget(): Promise<void> {
    const prompt = this.deferredInstallPrompt;
    if (!prompt) {
      return;
    }

    prompt.prompt();
    try {
      await prompt.userChoice;
    } catch {
      // ignore install prompt errors
    }
    this.deferredInstallPrompt = null;
    this.installAvailable.set(false);
  }

  private stationNameByPlcId(plcId: string | undefined): string {
    const key = String(plcId || '').trim();
    if (!key) return '';
    const station = this.selectedMachineConfig()?.stations?.find((entry) => String(entry.plc_id || '').trim() === key);
    return station?.name || station?.id || '';
  }

  private async loadMachines(): Promise<void> {
    try {
      const response = await this.api.getDashboardMachines();
      const machines = response.machines || [];
      this.machines.set(machines);
      if (!this.selectedMachineId() && machines.length) {
        this.selectedMachineId.set(machines[0].id);
      }
    } catch {
      this.machines.set([]);
    }
  }

  private clamp(value: number): number {
    return Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  }

  private gaugeColor(value: number): string {
    if (value >= WidgetPageComponent.GAUGE_ORANGE_MAX) {
      return '#22c55e';
    }
    if (value > WidgetPageComponent.GAUGE_RED_MAX) {
      return '#f59e0b';
    }
    return '#ef4444';
  }

  private counterGaugeMax(value: number): number {
    if (value <= 0) return 10;
    if (value <= 5) return 5;
    return Math.ceil(value * 1.2);
  }

  private readonly handleBeforeInstallPrompt = (event: Event) => {
    event.preventDefault();
    this.deferredInstallPrompt = event;
    this.installAvailable.set(true);
  };

  private readonly handleAppInstalled = () => {
    this.deferredInstallPrompt = null;
    this.installAvailable.set(false);
  };

  private swapManifest(href: string): void {
    const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!manifestLink) {
      return;
    }
    if (this.previousManifestHref === null) {
      this.previousManifestHref = manifestLink.getAttribute('href');
    }
    manifestLink.setAttribute('href', href);
  }

  private restoreManifest(): void {
    if (!this.previousManifestHref) {
      return;
    }
    const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!manifestLink) {
      return;
    }
    manifestLink.setAttribute('href', this.previousManifestHref);
  }
}
