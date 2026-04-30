import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgxEchartsDirective, provideEcharts } from 'ngx-echarts';
import { EChartsOption } from 'echarts';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ProductionHistoryFilterMachine, ProductionHistoryItem, ShiftRecord } from '../core/models';
import { ToastService } from '../core/toast.service';
import { HistoryArchiveSettingsComponent } from './history-archive-settings.component';

type ProductionMetric = 'total' | 'good' | 'good_scrap' | 'scrap';
type ProductionChartView = 'actual' | 'average';
type FullscreenChart = 'production' | 'oee' | null;
type ChartTooltipScope = 'production' | 'oee' | 'fullscreen';
type HistoryPeriodPreset = '6h' | '24h' | '3d' | '7d' | 'custom';

interface ChartTooltipState {
  scope: ChartTooltipScope;
  x: number;
  y: number;
  title: string;
  timestamp: string;
  value: string;
}

interface ChartZoomState {
  start: number;
  end: number;
}

interface ProductionBucket {
  ts: string;
  label: string;
  machineTotals: Record<string, number>;
  machineAverages: Record<string, number>;
}

interface ProductionSeries {
  id: string;
  name: string;
  color: string;
  data: Array<number | null>;
}

@Component({
  standalone: true,
  imports: [CommonModule, FormsModule, PageShellComponent, NgxEchartsDirective, HistoryArchiveSettingsComponent],
  providers: [provideEcharts()],
  template: `
    <app-page-shell
      [pageTitle]="pageTitle"
      [pageSubtitle]="pageSubtitle"
    >
      <app-history-archive-settings
        [open]="showArchiveSettings()"
        (close)="showArchiveSettings.set(false)"
      />

      <div class="filters-card">
        <div class="filters-head">
          <div>
            <h3>Filtri storico</h3>
            <p>Produzione, OEE, campioni salvati e configurazione archivio SQL.</p>
          </div>
          <button
            *ngIf="auth.canAdmin()"
            type="button"
            class="settings-gear-btn"
            (click)="toggleArchiveSettings()"
            [attr.aria-label]="showArchiveSettings() ? 'Chiudi impostazioni archivio SQL' : 'Apri impostazioni archivio SQL'"
            [attr.aria-expanded]="showArchiveSettings()"
            title="Impostazioni archivio SQL"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M10.3 3.2h3.4l.5 2.2a7.7 7.7 0 0 1 1.8.8l2-1.1 2.4 2.4-1.1 2a7.7 7.7 0 0 1 .8 1.8l2.2.5v3.4l-2.2.5a7.7 7.7 0 0 1-.8 1.8l1.1 2-2.4 2.4-2-1.1a7.7 7.7 0 0 1-1.8.8l-.5 2.2h-3.4l-.5-2.2a7.7 7.7 0 0 1-1.8-.8l-2 1.1-2.4-2.4 1.1-2a7.7 7.7 0 0 1-.8-1.8L2 13.7v-3.4l2.2-.5a7.7 7.7 0 0 1 .8-1.8l-1.1-2 2.4-2.4 2 1.1a7.7 7.7 0 0 1 1.8-.8l.5-2.2ZM12 8.8A3.2 3.2 0 1 0 12 15.2 3.2 3.2 0 0 0 12 8.8Z"/>
            </svg>
          </button>
        </div>
        <div class="filters-grid">
          <label class="filter-field">
            <span>Periodo</span>
            <select [ngModel]="selectedPeriodPreset" (ngModelChange)="onPeriodPresetChange($event)">
              <option [ngValue]="'6h'">Ultime 6 ore</option>
              <option [ngValue]="'24h'">Ultime 24 ore</option>
              <option [ngValue]="'3d'">Ultimi 3 giorni</option>
              <option [ngValue]="'7d'">Ultimi 7 giorni</option>
              <option [ngValue]="'custom'">Personalizzato</option>
            </select>
          </label>

          <label class="filter-field" *ngIf="selectedPeriodPreset === 'custom'">
            <span>Dal</span>
            <input type="datetime-local" [ngModel]="selectedSince" (ngModelChange)="onSinceChange($event)" />
          </label>

          <label class="filter-field" *ngIf="selectedPeriodPreset === 'custom'">
            <span>Al</span>
            <input type="datetime-local" [ngModel]="selectedUntil" (ngModelChange)="onUntilChange($event)" />
          </label>

          <label class="filter-field">
            <span>Macchina</span>
            <select [ngModel]="selectedMachineId" (ngModelChange)="onMachineChange($event)">
              <option *ngIf="canSelectAllMachines()" [ngValue]="''">Tutte le macchine</option>
              <option *ngFor="let machine of machines()" [ngValue]="machineValue(machine)">{{ machine.name || machine.id }}</option>
            </select>
          </label>

          <label class="filter-field">
            <span>Turno</span>
            <select [(ngModel)]="selectedShiftId" (ngModelChange)="load()">
              <option [ngValue]="''">Tutti i turni</option>
              <option *ngFor="let shift of shifts()" [ngValue]="shiftValue(shift)">{{ shift.name }}</option>
            </select>
          </label>

          <label class="filter-field">
            <span>Vista grafico</span>
            <select [(ngModel)]="selectedProductionView" (ngModelChange)="onProductionViewChange($event)">
              <option [ngValue]="'actual'">Produzione</option>
              <option [ngValue]="'average'">Produzione media</option>
            </select>
          </label>

          <label class="filter-field">
            <span>Tipo conteggio</span>
            <select [(ngModel)]="selectedProductionMetric" (ngModelChange)="onProductionMetricChange($event)">
              <option [ngValue]="'total'">Produzione totale</option>
              <option [ngValue]="'good'">Solo buoni</option>
              <option [ngValue]="'good_scrap'">Buoni + scarti</option>
              <option [ngValue]="'scrap'">Solo scarti</option>
            </select>
          </label>

          <div class="filter-actions">
            <button (click)="load()">Ricarica</button>
            <button class="danger-light" *ngIf="auth.canAdmin()" (click)="clearSamples()">Azzera campioni</button>
          </div>
        </div>
      </div>

      <div class="stats-grid">
        <article class="stat-card">
          <div class="stat-card-head">
            <span class="stat-label">Campioni</span>
            <span
              class="stat-info"
              tabindex="0"
              aria-label="Informazioni sul campionamento dello storico"
            >
              i
              <span class="stat-info-tooltip">
                Lo storico viene campionato soltanto quando i valori sono diversi dall'ultimo campione salvato.
              </span>
            </span>
          </div>
          <strong>{{ items().length }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">{{ productionSummaryTitle() }}</span>
          <strong>{{ productionSummaryLabel() }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">OEE medio</span>
          <strong>{{ averageOeeLabel() }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">Ultimo rilevamento</span>
          <strong>{{ latestTimestampLabel() }}</strong>
        </article>
      </div>

      <div class="chart-grid">
        <section class="chart-card">
          <div class="chart-head">
            <div>
              <h3>{{ productionChartTitle() }}</h3>
              <p>{{ productionChartSubtitle() }}</p>
            </div>
            <div class="chart-actions">
              <strong>{{ latestProductionLabel() }}</strong>
              <button type="button" class="chart-expand-btn icon-btn" (click)="openFullscreen('production')" aria-label="Apri grafico produzione a schermo intero" title="Schermo intero">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M9 4 4 9M20 9l-5-5M15 20l5-5M4 15l5 5"/>
                </svg>
              </button>
            </div>
          </div>

          <div class="empty-chart" *ngIf="!productionSeries().length">Nessun dato disponibile nel periodo selezionato</div>
          <div class="chart-host-wrap" *ngIf="productionSeries().length" (mouseleave)="hideChartTooltip('production')">
            <div
              echarts
              class="echart-host"
              [attr.title]="null"
              [options]="productionChartOptions()"
              (chartMouseOver)="onChartHover('production', 'production', $event)"
              (chartMouseMove)="onChartHover('production', 'production', $event)"
              (chartMouseOut)="hideChartTooltip('production')"
            ></div>
            <div
              class="chart-tooltip-overlay"
              *ngIf="chartTooltip()?.scope === 'production'"
              [style.left.px]="chartTooltip()!.x"
              [style.top.px]="chartTooltip()!.y"
            >
              <div class="chart-tooltip-title">{{ chartTooltip()!.title }}</div>
              <div class="chart-tooltip-ts">{{ chartTooltip()!.timestamp }}</div>
              <div class="chart-tooltip-value">{{ chartTooltip()!.value }}</div>
            </div>
          </div>
        </section>

        <section class="chart-card">
          <div class="chart-head">
            <div>
              <h3>OEE</h3>
              <p>Asse X: Tempo, asse Y: Percentuale</p>
            </div>
            <div class="chart-actions">
              <strong>{{ latestOeeLabel() }}</strong>
              <button type="button" class="chart-expand-btn icon-btn" (click)="openFullscreen('oee')" aria-label="Apri grafico OEE a schermo intero" title="Schermo intero">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M9 4 4 9M20 9l-5-5M15 20l5-5M4 15l5 5"/>
                </svg>
              </button>
            </div>
          </div>

          <div class="empty-chart" *ngIf="!oeeChartData().length">Nessun dato OEE disponibile nel periodo selezionato</div>
          <div class="chart-host-wrap" *ngIf="oeeChartData().length" (mouseleave)="hideChartTooltip('oee')">
            <div
              echarts
              class="echart-host"
              [attr.title]="null"
              [options]="oeeChartOptions()"
              (chartMouseOver)="onChartHover('oee', 'oee', $event)"
              (chartMouseMove)="onChartHover('oee', 'oee', $event)"
              (chartMouseOut)="hideChartTooltip('oee')"
            ></div>
            <div
              class="chart-tooltip-overlay"
              *ngIf="chartTooltip()?.scope === 'oee'"
              [style.left.px]="chartTooltip()!.x"
              [style.top.px]="chartTooltip()!.y"
            >
              <div class="chart-tooltip-title">{{ chartTooltip()!.title }}</div>
              <div class="chart-tooltip-ts">{{ chartTooltip()!.timestamp }}</div>
              <div class="chart-tooltip-value">{{ chartTooltip()!.value }}</div>
            </div>
          </div>
        </section>
      </div>

      <section class="card table-card">
        <div class="chart-head">
          <div>
            <h3>Ultimi campioni</h3>
            <p>Riepilogo cronologico dei dati salvati</p>
          </div>
          <button
            *ngIf="latestItems().length > 1"
            type="button"
            class="chart-expand-btn"
            (click)="toggleLatestSamplesExpanded()"
          >
            {{ latestSamplesExpanded() ? 'Riduci tabella' : 'Espandi tabella' }}
          </button>
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Data/Ora</th>
                <th>Macchina</th>
                <th>PLC</th>
                <th>Produzione</th>
                <th>Good</th>
                <th>Scrap</th>
                <th>OEE</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let item of visibleLatestItems()">
                <td>{{ formatTs(item.ts) }}</td>
                <td>{{ item.machine_name || item.machine_id || '-' }}</td>
                <td>{{ item.plc_id }}</td>
                <td>{{ item.total_count ?? '-' }}</td>
                <td>{{ item.good_count ?? '-' }}</td>
                <td>{{ item.scrap_count ?? '-' }}</td>
                <td>{{ item.oee === null || item.oee === undefined ? '-' : formatPercent(item.oee) }}</td>
              </tr>
              <tr *ngIf="!latestItems().length">
                <td colspan="7" class="empty-row">Nessun campione disponibile</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <div class="fullscreen-overlay" *ngIf="fullscreenChart() as chartKind" (click)="closeFullscreen()">
        <section class="fullscreen-card" (click)="$event.stopPropagation()">
          <div class="chart-head fullscreen-head">
            <div>
              <h3>{{ chartKind === 'production' ? 'Produzione' : 'OEE' }}</h3>
              <p>{{ chartKind === 'production' ? 'Dettaglio completo del grafico produzione' : 'Dettaglio completo del grafico OEE' }}</p>
            </div>
            <button type="button" class="chart-expand-btn" (click)="closeFullscreen()">Chiudi</button>
          </div>

          <div class="chart-host-wrap chart-host-wrap-fullscreen" (mouseleave)="hideChartTooltip('fullscreen')">
            <div
              echarts
              class="echart-host echart-host-fullscreen"
              [attr.title]="null"
              [options]="chartKind === 'production' ? productionChartOptions(true) : oeeChartOptions(true)"
              (chartDataZoom)="onChartZoom(chartKind, $event)"
              (chartMouseOver)="onChartHover('fullscreen', chartKind, $event)"
              (chartMouseMove)="onChartHover('fullscreen', chartKind, $event)"
              (chartMouseOut)="hideChartTooltip('fullscreen')"
            ></div>
            <div
              class="chart-tooltip-overlay"
              *ngIf="chartTooltip()?.scope === 'fullscreen'"
              [style.left.px]="chartTooltip()!.x"
              [style.top.px]="chartTooltip()!.y"
            >
              <div class="chart-tooltip-title">{{ chartTooltip()!.title }}</div>
              <div class="chart-tooltip-ts">{{ chartTooltip()!.timestamp }}</div>
              <div class="chart-tooltip-value">{{ chartTooltip()!.value }}</div>
            </div>
          </div>
        </section>
      </div>
    </app-page-shell>
  `,
  styles: [`
    .filters-card {
      margin-bottom: 18px;
      padding: 16px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.9), rgba(9, 18, 38, 0.82));
      border-radius: 20px;
      box-shadow: 0 18px 46px rgba(2, 6, 23, 0.14);
    }
    .filters-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 16px;
    }
    .filters-head h3 {
      margin: 0 0 4px;
      color: #f8fafc;
      font-size: 18px;
    }
    .filters-head p {
      margin: 0;
      color: #8ea3c7;
      font-size: 13px;
    }
    .filters-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 14px;
      align-items: end;
    }
    .filter-field {
      display: grid;
      gap: 8px;
    }
    .filter-field input,
    .filter-field select {
      width: 100%;
      min-height: 42px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 12px;
      background: rgba(15, 23, 42, 0.72);
      color: #f8fafc;
      padding: 0 12px;
      font: inherit;
      outline: none;
      transition: border-color 0.18s ease, box-shadow 0.18s ease;
    }
    .filter-field input:focus,
    .filter-field select:focus {
      border-color: rgba(255, 255, 255, 0.95);
      box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.14);
    }
    .filter-field span {
      color: #8ea3c7;
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    .filter-actions {
      display: flex;
      align-items: end;
      justify-content: flex-end;
      gap: 10px;
    }
    .settings-gear-btn {
      width: 42px;
      height: 42px;
      flex: 0 0 auto;
      border-radius: 14px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(15, 23, 42, 0.68);
      color: #f8fafc;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.18s ease, border-color 0.18s ease, transform 0.18s ease;
    }
    .settings-gear-btn:hover {
      background: rgba(30, 41, 59, 0.92);
      border-color: rgba(148, 163, 184, 0.28);
      transform: rotate(16deg);
    }
    .settings-gear-btn svg {
      width: 21px;
      height: 21px;
      fill: currentColor;
    }
    .danger-light {
      background: rgba(127, 29, 29, 0.18);
      border: 1px solid rgba(248, 113, 113, 0.28);
      color: #fecaca;
    }
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 16px;
      margin-bottom: 18px;
    }
    .stat-card, .chart-card, .table-card {
      border: 1px solid rgba(148, 163, 184, 0.16);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.94), rgba(9, 18, 38, 0.92));
      border-radius: 22px;
      padding: 18px;
      box-shadow: 0 18px 50px rgba(2, 6, 23, 0.18);
    }
    .stat-card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .stat-label, .chart-head p { color: #8ea3c7; font-size: 13px; }
    .stat-card strong { display: block; margin-top: 8px; font-size: 28px; color: #f8fafc; }
    .stat-info {
      position: relative;
      width: 20px;
      height: 20px;
      flex: 0 0 auto;
      border-radius: 999px;
      border: 1px solid rgba(148, 163, 184, 0.22);
      color: #cbd5e1;
      background: rgba(15, 23, 42, 0.7);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 700;
      cursor: help;
    }
    .stat-info-tooltip {
      position: absolute;
      top: calc(100% + 10px);
      right: 0;
      width: 250px;
      padding: 10px 12px;
      border-radius: 12px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(15, 23, 42, 0.97);
      color: #e2e8f0;
      font-size: 12px;
      font-weight: 500;
      line-height: 1.45;
      box-shadow: 0 16px 36px rgba(2, 6, 23, 0.26);
      opacity: 0;
      visibility: hidden;
      transform: translateY(-4px);
      transition: opacity 0.16s ease, transform 0.16s ease, visibility 0.16s ease;
      pointer-events: none;
      z-index: 5;
    }
    .stat-info:hover .stat-info-tooltip,
    .stat-info:focus .stat-info-tooltip,
    .stat-info:focus-within .stat-info-tooltip {
      opacity: 1;
      visibility: visible;
      transform: translateY(0);
    }
    .chart-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 18px;
      margin-bottom: 18px;
    }
    .chart-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 14px;
    }
    .chart-head h3 { margin: 0 0 6px; color: #f8fafc; font-size: 20px; }
    .chart-head strong { color: #e2e8f0; font-size: 18px; }
    .chart-actions {
      display: flex;
      flex-direction: column;
      gap: 10px;
      align-items: flex-end;
    }
    .chart-expand-btn {
      padding: 10px 14px;
      border-radius: 12px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(15, 23, 42, 0.68);
      color: #f8fafc;
      cursor: pointer;
      font-weight: 600;
    }
    .chart-expand-btn:hover {
      background: rgba(30, 41, 59, 0.92);
    }
    .icon-btn {
      width: 42px;
      height: 42px;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .icon-btn svg {
      width: 22px;
      height: 22px;
      stroke: currentColor;
      fill: none;
      stroke-width: 2.2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .chart-host-wrap {
      position: relative;
    }
    .chart-host-wrap-fullscreen {
      flex: 1;
    }
    .echart-host {
      height: 320px;
      width: 100%;
      border-radius: 18px;
      overflow: hidden;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.3), rgba(15, 23, 42, 0.08));
    }
    .chart-tooltip-overlay {
      position: absolute;
      z-index: 6;
      min-width: 150px;
      max-width: 240px;
      padding: 10px 12px;
      border-radius: 12px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(15, 23, 42, 0.96);
      color: #e2e8f0;
      pointer-events: none;
      transform: translate(14px, -110%);
      box-shadow: 0 16px 36px rgba(2, 6, 23, 0.26);
    }
    .chart-tooltip-title {
      font-size: 13px;
      font-weight: 700;
      margin-bottom: 4px;
      color: #f8fafc;
    }
    .chart-tooltip-ts {
      font-size: 12px;
      color: #94a3b8;
      margin-bottom: 6px;
    }
    .chart-tooltip-value {
      font-size: 13px;
      font-weight: 600;
      color: #e2e8f0;
    }
    .fullscreen-overlay {
      position: fixed;
      inset: 0;
      z-index: 1100;
      background: rgba(2, 6, 23, 0.78);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .fullscreen-card {
      width: min(1400px, 100%);
      height: min(88vh, 920px);
      border-radius: 26px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.98), rgba(9, 18, 38, 0.98));
      box-shadow: 0 26px 90px rgba(2, 6, 23, 0.42);
      padding: 22px;
      display: flex;
      flex-direction: column;
    }
    .fullscreen-head {
      margin-bottom: 18px;
    }
    .echart-host-fullscreen {
      flex: 1;
      height: auto;
      min-height: 520px;
    }
    .empty-chart, .empty-row {
      color: #8ea3c7;
      text-align: center;
      padding: 28px 12px;
    }
    .table-wrap { overflow: auto; }
    .data-table { width: 100%; border-collapse: collapse; }
    .data-table th, .data-table td {
      padding: 12px 10px;
      border-bottom: 1px solid rgba(148, 163, 184, 0.12);
      text-align: left;
    }
    .data-table th { color: #cbd5e1; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; }
    .data-table td { color: #e2e8f0; }
    @media (max-width: 700px) {
      .filters-head {
        align-items: stretch;
        flex-direction: column;
      }
    }
  `],
})
export class HistoryPageComponent implements OnDestroy {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);
  private loadRequestId = 0;
  readonly pageTitle = 'Storico';
  readonly pageSubtitle = 'Andamento produzione e OEE con grafici storici basati sui campioni salvati';

  readonly items = signal<ProductionHistoryItem[]>([]);
  readonly machines = signal<ProductionHistoryFilterMachine[]>([]);
  readonly shifts = signal<ShiftRecord[]>([]);
  readonly productionMetricTick = signal(0);
  readonly productionViewTick = signal(0);
  readonly fullscreenChart = signal<FullscreenChart>(null);
  readonly chartTooltip = signal<ChartTooltipState | null>(null);
  readonly productionZoom = signal<ChartZoomState>({ start: 0, end: 100 });
  readonly oeeZoom = signal<ChartZoomState>({ start: 0, end: 100 });
  readonly latestSamplesExpanded = signal(false);
  readonly showArchiveSettings = signal(false);
  private readonly autoRefreshHandle = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void this.load();
    }
  }, 10000);

  selectedHours = 24;
  selectedPeriodPreset: HistoryPeriodPreset = '24h';
  selectedMachineId = '';
  selectedShiftId = '';
  selectedSince = '';
  selectedUntil = '';
  selectedProductionView: ProductionChartView = 'actual';
  selectedProductionMetric: ProductionMetric = 'total';

  readonly latestItems = computed(() => this.items().slice(-20).reverse());
  readonly visibleLatestItems = computed(() => {
    const rows = this.latestItems();
    return this.latestSamplesExpanded() ? rows : rows.slice(0, 1);
  });

  readonly bucketedItems = computed(() => {
    this.productionMetricTick();
    const rows = this.items();
    if (!rows.length) return [];

    const maxBuckets = 48;
    const bucketSize = Math.max(1, Math.ceil(rows.length / maxBuckets));
    const buckets: Array<{ ts: string; label: string; production: number; oee: number | null }> = [];

    for (let index = 0; index < rows.length; index += bucketSize) {
      const slice = rows.slice(index, index + bucketSize);
      const ts = String(slice[slice.length - 1]?.ts || '');
      const label = this.formatTs(ts);
      const production = slice.reduce((sum, item) => sum + this.productionValue(item), 0);
      const oeeValues = slice
        .map((item) => Number(item.oee))
        .filter((value) => Number.isFinite(value));
      const oee = oeeValues.length ? oeeValues.reduce((sum, value) => sum + value, 0) / oeeValues.length : null;
      buckets.push({ ts, label, production, oee });
    }
    return buckets;
  });

  readonly bucketedProductionData = computed(() => {
    this.productionMetricTick();
    this.productionViewTick();
    const rows = this.items();
    if (!rows.length) return [] as ProductionBucket[];

    const maxBuckets = 48;
    const bucketSize = Math.max(1, Math.ceil(rows.length / maxBuckets));
    const buckets: ProductionBucket[] = [];

    for (let index = 0; index < rows.length; index += bucketSize) {
      const slice = rows.slice(index, index + bucketSize);
      const ts = String(slice[slice.length - 1]?.ts || '');
      const label = this.formatTs(ts);
      const totals: Record<string, number> = {};
      const counts: Record<string, number> = {};

      for (const item of slice) {
        const machineId = String(item.machine_id || '').trim();
        if (!machineId) continue;
        totals[machineId] = (totals[machineId] || 0) + this.productionValue(item);
        counts[machineId] = (counts[machineId] || 0) + 1;
      }

      const averages: Record<string, number> = {};
      for (const machineId of Object.keys(totals)) {
        averages[machineId] = counts[machineId] ? totals[machineId] / counts[machineId] : 0;
      }

      buckets.push({
        ts,
        label,
        machineTotals: totals,
        machineAverages: averages,
      });
    }

    return buckets;
  });

  readonly productionSeries = computed(() => {
    this.productionViewTick();
    const buckets = this.bucketedProductionData();
    const rows = this.items();
    const machineMap = new Map(this.machines().map((machine) => [String(machine.id), machine.name || machine.id]));
    const visibleMachineIds = this.selectedMachineId
      ? [this.selectedMachineId]
      : Array.from(
          new Set(
            this.items()
              .map((item) => String(item.machine_id || '').trim())
              .filter(Boolean),
          ),
        );

    const palette = ['#22c55e', '#38bdf8', '#f59e0b', '#ef4444', '#a78bfa', '#14b8a6', '#f97316', '#e879f9'];
    if (this.selectedProductionView === 'actual') {
      return visibleMachineIds
        .map((machineId, index) => ({
          id: machineId,
          name: machineMap.get(machineId) || machineId,
          color: palette[index % palette.length],
          data: rows.map((item) => {
            const itemMachineId = String(item.machine_id || '').trim();
            if (itemMachineId !== machineId) return null;
            return Math.round(this.productionValue(item));
          }),
        }))
        .filter((series) => series.data.some((value) => value !== null));
    }

    return visibleMachineIds
      .map((machineId, index) => {
        const values = buckets.map((bucket) => {
          const raw = this.selectedProductionView === 'average'
            ? bucket.machineAverages[machineId]
            : bucket.machineTotals[machineId];
          if (raw === null || raw === undefined) return null;
          return this.selectedProductionView === 'average'
            ? Number(raw.toFixed(1))
            : Math.round(raw);
        });
        return {
          id: machineId,
          name: machineMap.get(machineId) || machineId,
          color: palette[index % palette.length],
          data: values,
        };
      })
      .filter((series) => series.data.some((value) => value !== null));
  });

  readonly oeeChartData = computed(() =>
    this.items()
      .filter((item) => item.oee !== null && item.oee !== undefined)
      .map((item) => ({ ts: String(item.ts || ''), label: this.formatTs(item.ts), value: Number(item.oee) })),
  );

  constructor() {
    void this.load();
  }

  toggleArchiveSettings(): void {
    this.showArchiveSettings.update((value) => !value);
  }

  toggleLatestSamplesExpanded(): void {
    this.latestSamplesExpanded.update((value) => !value);
  }

  ngOnDestroy(): void {
    window.clearInterval(this.autoRefreshHandle);
  }

  async load(): Promise<void> {
    const requestId = ++this.loadRequestId;
    try {
      const filters: Record<string, string> = { hours: String(this.selectedHours) };
      if (this.selectedPeriodPreset === 'custom') {
        if (this.selectedSince) filters['since'] = this.selectedSince;
        if (this.selectedUntil) filters['until'] = this.selectedUntil;
      }
      if (this.selectedMachineId) filters['machine_id'] = this.selectedMachineId;
      if (this.selectedShiftId) filters['shift_id'] = this.selectedShiftId;
      const response = await this.api.getProductionHistory(filters);
      if (requestId !== this.loadRequestId) {
        return;
      }
      this.items.set(response.items || []);
      this.machines.set(response.machines || []);
      this.shifts.set(response.shifts || []);
      if (this.selectedShiftId && !this.shifts().some((item) => String(item.id) === this.selectedShiftId)) {
        this.selectedShiftId = '';
      }
      if (!this.canSelectAllMachines()) {
        const machineIds = this.machines().map((item) => this.machineValue(item));
        if (!this.selectedMachineId && machineIds.length) {
          this.selectedMachineId = machineIds[0];
          if (requestId === this.loadRequestId) {
            void this.load();
          }
          return;
        }
        if (this.selectedMachineId && !machineIds.includes(this.selectedMachineId)) {
          this.selectedMachineId = machineIds[0] || '';
          if (this.selectedMachineId && requestId === this.loadRequestId) {
            void this.load();
          }
          return;
        }
      }
    } catch (error: any) {
      if (requestId !== this.loadRequestId) {
        return;
      }
      this.toast.error(error?.message || 'Errore nel caricamento storico');
    }
  }

  async clearSamples(): Promise<void> {
    if (!this.auth.canAdmin()) return;
    const confirmed = window.confirm('Vuoi davvero azzerare tutti i campioni dello storico?');
    if (!confirmed) return;

    try {
      await this.api.clearProductionHistory();
      this.items.set([]);
      this.latestSamplesExpanded.set(false);
      this.chartTooltip.set(null);
      this.productionZoom.set({ start: 0, end: 100 });
      this.oeeZoom.set({ start: 0, end: 100 });
      this.toast.success('Campioni storico azzerati');
      await this.load();
    } catch (error: any) {
      this.toast.error(error?.message || 'Errore durante l\'azzeramento dei campioni');
    }
  }

  onMachineChange(value: string): void {
    this.selectedMachineId = String(value || '');
    void this.load();
  }

  onPeriodPresetChange(value: HistoryPeriodPreset): void {
    this.selectedPeriodPreset = value;
    if (value === 'custom') {
      const now = new Date();
      if (!this.selectedUntil) {
        this.selectedUntil = this.toDateTimeLocal(now);
      }
      if (!this.selectedSince) {
        const since = new Date(now.getTime() - (this.selectedHours * 3600 * 1000));
        this.selectedSince = this.toDateTimeLocal(since);
      }
    } else {
      this.selectedHours = this.hoursForPreset(value);
      this.selectedSince = '';
      this.selectedUntil = '';
    }
    void this.load();
  }

  onSinceChange(value: string): void {
    this.selectedSince = String(value || '');
    void this.load();
  }

  onUntilChange(value: string): void {
    this.selectedUntil = String(value || '');
    void this.load();
  }

  private hoursForPreset(value: Exclude<HistoryPeriodPreset, 'custom'>): number {
    switch (value) {
      case '6h':
        return 6;
      case '3d':
        return 72;
      case '7d':
        return 168;
      case '24h':
      default:
        return 24;
    }
  }

  private toDateTimeLocal(value: Date): string {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    const hours = String(value.getHours()).padStart(2, '0');
    const minutes = String(value.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  }

  onProductionMetricChange(value: ProductionMetric): void {
    this.selectedProductionMetric = value;
    this.productionMetricTick.update((current) => current + 1);
  }

  onProductionViewChange(value: ProductionChartView): void {
    this.selectedProductionView = value;
    if (!this.canSelectAllMachines() && !this.selectedMachineId) {
      const firstMachine = this.machines()[0];
      this.selectedMachineId = firstMachine ? this.machineValue(firstMachine) : '';
      void this.load();
    }
    this.productionViewTick.update((current) => current + 1);
  }

  openFullscreen(chart: Exclude<FullscreenChart, null>): void {
    this.fullscreenChart.set(chart);
  }

  closeFullscreen(): void {
    this.fullscreenChart.set(null);
  }

  latestTimestampLabel(): string {
    const last = this.items()[this.items().length - 1];
    return last ? this.formatTs(last.ts) : '-';
  }

  latestProductionLabel(): string {
    const series = this.productionSeries();
    if (!series.length) return '-';
    if (series.length > 1) return `${series.length} macchine`;
    const values = [...series[0].data].reverse().find((value) => value !== null && value !== undefined);
    return values === undefined ? '-' : this.formatProductionLabel(Number(values));
  }

  latestOeeLabel(): string {
    const last = [...this.items()].reverse().find((item) => item.oee !== null && item.oee !== undefined);
    return last ? this.formatPercent(Number(last.oee)) : '-';
  }

  averageProductionLabel(): string {
    const rows = this.items();
    if (!rows.length) return '-';
    const avg = rows.reduce((sum, item) => sum + this.productionValue(item), 0) / rows.length;
    return avg.toFixed(1);
  }

  productionSummaryTitle(): string {
    if (this.selectedProductionView === 'average' && !this.selectedMachineId) {
      return 'Media per macchina';
    }
    return this.selectedProductionView === 'average' ? 'Produzione media' : 'Produzione totale';
  }

  productionSummaryLabel(): string {
    const rows = this.items();
    if (!rows.length) return '-';
    if (this.selectedProductionView === 'average' && !this.selectedMachineId) {
      return `${this.productionSeries().length} macchine`;
    }
    if (this.selectedProductionView === 'average') {
      const avg = rows.reduce((sum, item) => sum + this.productionValue(item), 0) / rows.length;
      return this.formatProductionLabel(avg);
    }
    const total = rows.reduce((sum, item) => sum + this.productionValue(item), 0);
    return this.formatProductionLabel(total);
  }

  productionChartTitle(): string {
    return this.selectedProductionView === 'average' ? 'Produzione media' : 'Produzione';
  }

  productionChartSubtitle(): string {
    if (!this.selectedMachineId && this.productionSeries().length > 1) {
      return this.selectedProductionView === 'average'
        ? 'Asse X: Tempo, asse Y: Valore medio. Una serie per macchina.'
        : 'Asse X: Tempo, asse Y: Valore. Una serie per macchina.'
    }
    return this.selectedProductionView === 'average'
      ? 'Asse X: Tempo, asse Y: Valore medio'
      : 'Asse X: Tempo, asse Y: Valore';
  }

  averageOeeLabel(): string {
    const values = this.items()
      .map((item) => Number(item.oee))
      .filter((value) => Number.isFinite(value));
    if (!values.length) return '-';
    return this.formatPercent(values.reduce((sum, value) => sum + value, 0) / values.length);
  }

  formatTs(value: string): string {
    const parsed = new Date(String(value || '').replace(' ', 'T'));
    return Number.isNaN(parsed.getTime()) ? String(value || '-') : parsed.toLocaleString('it-IT');
  }

  formatPercent(value: number): string {
    return `${Number(value || 0).toFixed(1)}%`;
  }

  formatProductionLabel(value: number): string {
    return this.selectedProductionView === 'average'
      ? Number(value || 0).toFixed(1)
      : String(Math.round(Number(value || 0)));
  }

  formatAxisTs(value: string): string {
    const parsed = new Date(String(value || '').replace(' ', 'T'));
    if (Number.isNaN(parsed.getTime())) return String(value || '-');

    const day = parsed.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
    const time = parsed.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    return `${day}\n${time}`;
  }

  shiftValue(shift: ShiftRecord): string {
    return String(shift.id);
  }

  machineValue(machine: ProductionHistoryFilterMachine): string {
    return String(machine.id);
  }

  canSelectAllMachines(): boolean {
    return this.selectedProductionView === 'average';
  }

  productionChartOptions(fullscreen = false): EChartsOption {
    const rows = this.items();
    const bucketedData = this.bucketedProductionData();
    const series = this.productionSeries();
    const zoom = this.productionZoom();
    const xAxisPoints = this.selectedProductionView === 'average' ? bucketedData : rows.map((item) => ({ ts: String(item.ts || ''), label: this.formatTs(item.ts) }));
    return {
      aria: { enabled: false },
      animation: true,
      grid: { left: fullscreen ? 84 : 64, right: 24, top: 28, bottom: fullscreen ? 96 : 54 },
      color: series.map((item) => item.color),
      legend: series.length > 1 ? {
        top: 0,
        right: 0,
        textStyle: { color: '#cbd5e1' },
        itemWidth: 12,
        itemHeight: 12,
      } : undefined,
      tooltip: {
        show: false,
      },
      dataZoom: fullscreen ? [
        {
          type: 'inside',
          xAxisIndex: 0,
          filterMode: 'none',
          start: zoom.start,
          end: zoom.end,
        },
        {
          type: 'slider',
          xAxisIndex: 0,
          height: 22,
          bottom: 28,
          borderColor: 'rgba(148, 163, 184, 0.18)',
          backgroundColor: 'rgba(15, 23, 42, 0.72)',
          fillerColor: 'rgba(34, 197, 94, 0.18)',
          handleStyle: { color: '#22c55e' },
          moveHandleStyle: { color: '#22c55e' },
          textStyle: { color: '#94a3b8' },
          filterMode: 'none',
          start: zoom.start,
          end: zoom.end,
        },
      ] : undefined,
      xAxis: {
        type: 'category',
        name: 'Tempo',
        nameLocation: 'middle',
        nameGap: fullscreen ? 78 : 44,
        nameTextStyle: { color: '#cbd5e1', fontWeight: 700, fontSize: 12 },
        axisLabel: {
          color: '#8ea3c7',
          hideOverlap: true,
          interval: 'auto',
          fontSize: 11,
          lineHeight: 15,
          margin: 14,
          formatter: (_value: string, index: number) => this.formatAxisTs(xAxisPoints[index]?.ts || _value),
        },
        axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.25)' } },
        axisTick: { show: false },
        data: xAxisPoints.map((item) => item.label),
      },
      yAxis: {
        type: 'value',
        name: this.selectedProductionView === 'average' ? 'MEDIA' : 'VALORE',
        nameLocation: 'middle',
        nameGap: fullscreen ? 54 : 40,
        nameRotate: 90,
        nameTextStyle: { color: '#cbd5e1', fontWeight: 700, fontSize: 12 },
        axisLabel: {
          color: '#8ea3c7',
          fontSize: 11,
          margin: 10,
          rotate: 0,
          formatter: (value: number) => `${Math.round(Number(value || 0))}`,
        },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.08)' } },
      },
      series: series.map((item) => ({
        id: item.id,
        name: item.name,
        type: 'line',
        smooth: false,
        showSymbol: true,
        showAllSymbol: true,
        symbol: 'circle',
        symbolSize: 7,
        sampling: 'none',
        progressive: 0,
        connectNulls: false,
        itemStyle: { color: item.color },
        lineStyle: { color: item.color, width: 3 },
        areaStyle: series.length === 1 ? { color: `${item.color}1A` } : undefined,
        data: item.data,
      })),
    };
  }

  oeeChartOptions(fullscreen = false): EChartsOption {
    const data = this.oeeChartData();
    const zoom = this.oeeZoom();
    return {
      aria: { enabled: false },
      animation: true,
      grid: { left: fullscreen ? 84 : 64, right: 24, top: 28, bottom: fullscreen ? 96 : 54 },
      tooltip: {
        show: false,
      },
      dataZoom: fullscreen ? [
        {
          type: 'inside',
          xAxisIndex: 0,
          filterMode: 'none',
          start: zoom.start,
          end: zoom.end,
        },
        {
          type: 'slider',
          xAxisIndex: 0,
          height: 22,
          bottom: 28,
          borderColor: 'rgba(148, 163, 184, 0.18)',
          backgroundColor: 'rgba(15, 23, 42, 0.72)',
          fillerColor: 'rgba(56, 189, 248, 0.18)',
          handleStyle: { color: '#38bdf8' },
          moveHandleStyle: { color: '#38bdf8' },
          textStyle: { color: '#94a3b8' },
          filterMode: 'none',
          start: zoom.start,
          end: zoom.end,
        },
      ] : undefined,
      xAxis: {
        type: 'category',
        name: 'Tempo',
        nameLocation: 'middle',
        nameGap: fullscreen ? 78 : 44,
        nameTextStyle: { color: '#cbd5e1', fontWeight: 700, fontSize: 12 },
        axisLabel: {
          color: '#8ea3c7',
          hideOverlap: true,
          interval: 'auto',
          fontSize: 11,
          lineHeight: 15,
          margin: 14,
          formatter: (_value: string, index: number) => this.formatAxisTs(data[index]?.ts || _value),
        },
        axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.25)' } },
        axisTick: { show: false },
        data: data.map((item) => item.label),
      },
      yAxis: {
        type: 'value',
        name: 'PERCENTUALE',
        min: 0,
        max: 100,
        nameLocation: 'middle',
        nameGap: fullscreen ? 54 : 40,
        nameRotate: 90,
        nameTextStyle: { color: '#cbd5e1', fontWeight: 700, fontSize: 12 },
        axisLabel: { color: '#8ea3c7', fontSize: 11, margin: 10, formatter: (value: number) => `${value}%` },
        axisTick: { show: false },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.08)' } },
      },
      series: [{
        name: 'OEE',
        type: 'line',
        smooth: false,
        showSymbol: true,
        showAllSymbol: true,
        symbol: 'circle',
        symbolSize: 7,
        sampling: 'none',
        progressive: 0,
        itemStyle: { color: '#38bdf8' },
        lineStyle: { color: '#38bdf8', width: 3 },
        areaStyle: { color: 'rgba(56, 189, 248, 0.10)' },
        data: data.map((item) => item.value),
      }],
    };
  }

  private productionValue(item: ProductionHistoryItem): number {
    if (this.selectedProductionMetric === 'good') return Number(item.good_count || 0);
    if (this.selectedProductionMetric === 'good_scrap') return Number(item.good_count || 0) + Number(item.scrap_count || 0);
    if (this.selectedProductionMetric === 'scrap') return Number(item.scrap_count || 0);
    return Number(item.total_count || 0);
  }

  onChartHover(scope: ChartTooltipScope, kind: 'production' | 'oee', event: any): void {
    const point = this.resolveTooltipPoint(kind, event);
    if (!point) {
      return;
    }
    this.chartTooltip.set({
      scope,
      x: point.x,
      y: point.y,
      title: point.title,
      timestamp: this.formatTs(point.ts),
      value: kind === 'oee' ? this.formatPercent(point.value) : this.formatProductionLabel(point.value),
    });
  }

  hideChartTooltip(scope: ChartTooltipScope): void {
    if (this.chartTooltip()?.scope === scope) {
      this.chartTooltip.set(null);
    }
  }

  onChartZoom(kind: 'production' | 'oee', event: any): void {
    const payload = Array.isArray(event?.batch) && event.batch.length ? event.batch[0] : event;
    const next: ChartZoomState = {
      start: Number(payload?.start ?? 0),
      end: Number(payload?.end ?? 100),
    };
    if (kind === 'production') {
      const current = this.productionZoom();
      if (current.start !== next.start || current.end !== next.end) {
        this.productionZoom.set(next);
      }
      return;
    }

    const current = this.oeeZoom();
    if (current.start !== next.start || current.end !== next.end) {
      this.oeeZoom.set(next);
    }
  }

  private resolveTooltipPoint(kind: 'production' | 'oee', event: any): { ts: string; value: number; x: number; y: number; title: string } | null {
    const dataIndex = Number(event?.dataIndex ?? -1);
    if (!Number.isFinite(dataIndex) || dataIndex < 0) {
      return null;
    }

    const offsetX = Number(event?.event?.offsetX ?? event?.offsetX ?? 0);
    const offsetY = Number(event?.event?.offsetY ?? event?.offsetY ?? 0);

    if (kind === 'production') {
      const machineId = String(event?.seriesId || '').trim();
      const machineName = String(event?.seriesName || 'Produzione');
      if (!machineId) {
        return null;
      }

      if (this.selectedProductionView === 'actual') {
        const point = this.items()[dataIndex];
        if (!point) {
          return null;
        }
        return {
          ts: String(point.ts || ''),
          value: this.productionValue(point),
          x: offsetX,
          y: offsetY,
          title: machineName,
        };
      }

      const point = this.bucketedProductionData()[dataIndex];
      if (!point) {
        return null;
      }
      const rawValue = point.machineAverages[machineId];
      if (rawValue === null || rawValue === undefined) {
        return null;
      }
      return {
        ts: String(point.ts || ''),
        value: Number(rawValue),
        x: offsetX,
        y: offsetY,
        title: machineName,
      };
    }

    const point = this.oeeChartData()[dataIndex];
    if (!point) {
      return null;
    }
    const value = Number(point.value ?? 0);

    return {
      ts: String(point.ts || ''),
      value,
      x: offsetX,
      y: offsetY,
      title: 'OEE',
    };
  }
}
