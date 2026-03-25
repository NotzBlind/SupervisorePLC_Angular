import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgxEchartsDirective, provideEcharts } from 'ngx-echarts';
import { EChartsOption } from 'echarts';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { ProductionHistoryFilterMachine, ProductionHistoryFilterPlc, ProductionHistoryItem, ShiftRecord } from '../core/models';
import { ToastService } from '../core/toast.service';

type ProductionMetric = 'total' | 'good' | 'good_scrap' | 'scrap';

@Component({
  standalone: true,
  imports: [CommonModule, FormsModule, PageShellComponent, NgxEchartsDirective],
  providers: [provideEcharts()],
  template: `
    <app-page-shell
      title="Storico"
      subtitle="Andamento produzione e OEE con grafici storici basati sui campioni salvati"
    >
      <div class="filters-card">
        <div class="filters-grid">
          <label class="filter-field">
            <span>Periodo</span>
            <select [(ngModel)]="selectedHours" (ngModelChange)="load()">
              <option [ngValue]="6">Ultime 6 ore</option>
              <option [ngValue]="24">Ultime 24 ore</option>
              <option [ngValue]="72">Ultimi 3 giorni</option>
              <option [ngValue]="168">Ultimi 7 giorni</option>
            </select>
          </label>

          <label class="filter-field">
            <span>Macchina</span>
            <select [(ngModel)]="selectedMachineId" (ngModelChange)="onMachineChange()">
              <option value="">Tutte le macchine</option>
              <option *ngFor="let machine of machines()" [value]="machine.id">{{ machine.name || machine.id }}</option>
            </select>
          </label>

          <label class="filter-field">
            <span>Turno</span>
            <select [(ngModel)]="selectedShiftId" (ngModelChange)="load()">
              <option value="">Tutti i turni</option>
              <option *ngFor="let shift of shifts()" [value]="shift.id">{{ shift.name }}</option>
            </select>
          </label>

          <label class="filter-field">
            <span>PLC</span>
            <select [(ngModel)]="selectedPlcId" (ngModelChange)="load()">
              <option value="">Tutti i PLC</option>
              <option *ngFor="let plc of filteredPlcs()" [value]="plc.id">
                {{ plc.id }}<span *ngIf="plc.machine_name"> - {{ plc.machine_name }}</span>
              </option>
            </select>
          </label>

          <label class="filter-field">
            <span>Produzione</span>
            <select [ngModel]="selectedProductionMetric" (ngModelChange)="onProductionMetricChange($event)">
              <option value="total">Produzione totale</option>
              <option value="good">Solo buoni</option>
              <option value="good_scrap">Buoni + scarti</option>
              <option value="scrap">Solo scarti</option>
            </select>
          </label>

          <div class="filter-actions">
            <button (click)="load()">Ricarica</button>
          </div>
        </div>
      </div>

      <div class="stats-grid">
        <article class="stat-card">
          <span class="stat-label">Campioni</span>
          <strong>{{ items().length }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">Produzione media</span>
          <strong>{{ averageProductionLabel() }}</strong>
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
              <h3>Produzione</h3>
              <p>Tempo sull'asse X, valore sull'asse Y</p>
            </div>
            <strong>{{ latestProductionLabel() }}</strong>
          </div>

          <div class="empty-chart" *ngIf="!bucketedItems().length">Nessun dato disponibile nel periodo selezionato</div>
          <div echarts *ngIf="bucketedItems().length" class="echart-host" [options]="productionChartOptions()"></div>
        </section>

        <section class="chart-card">
          <div class="chart-head">
            <div>
              <h3>OEE</h3>
              <p>Tempo sull'asse X, valore sull'asse Y</p>
            </div>
            <strong>{{ latestOeeLabel() }}</strong>
          </div>

          <div class="empty-chart" *ngIf="!oeeChartData().length">Nessun dato OEE disponibile nel periodo selezionato</div>
          <div echarts *ngIf="oeeChartData().length" class="echart-host" [options]="oeeChartOptions()"></div>
        </section>
      </div>

      <section class="card table-card">
        <div class="chart-head">
          <div>
            <h3>Ultimi campioni</h3>
            <p>Riepilogo cronologico dei dati salvati</p>
          </div>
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
              <tr *ngFor="let item of latestItems()">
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
    .stat-label, .chart-head p { color: #8ea3c7; font-size: 13px; }
    .stat-card strong { display: block; margin-top: 8px; font-size: 28px; color: #f8fafc; }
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
    .echart-host {
      height: 320px;
      width: 100%;
      border-radius: 18px;
      overflow: hidden;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.3), rgba(15, 23, 42, 0.08));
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
  `],
})
export class HistoryPageComponent {
  readonly api = inject(ApiService);
  readonly toast = inject(ToastService);

  readonly items = signal<ProductionHistoryItem[]>([]);
  readonly machines = signal<ProductionHistoryFilterMachine[]>([]);
  readonly plcs = signal<ProductionHistoryFilterPlc[]>([]);
  readonly shifts = signal<ShiftRecord[]>([]);
  readonly productionMetricTick = signal(0);

  selectedHours = 24;
  selectedMachineId = '';
  selectedShiftId = '';
  selectedPlcId = '';
  selectedProductionMetric: ProductionMetric = 'total';

  readonly filteredPlcs = computed(() => {
    const machineId = this.selectedMachineId;
    return this.plcs().filter((plc) => !machineId || plc.machine_id === machineId);
  });

  readonly latestItems = computed(() => this.items().slice(-20).reverse());

  readonly bucketedItems = computed(() => {
    this.productionMetricTick();
    const rows = this.items();
    if (!rows.length) return [];

    const maxBuckets = 48;
    const bucketSize = Math.max(1, Math.ceil(rows.length / maxBuckets));
    const buckets: Array<{ label: string; production: number; oee: number | null }> = [];

    for (let index = 0; index < rows.length; index += bucketSize) {
      const slice = rows.slice(index, index + bucketSize);
      const label = this.formatTs(slice[slice.length - 1]?.ts || '');
      const production = slice.reduce((sum, item) => sum + this.productionValue(item), 0);
      const oeeValues = slice
        .map((item) => Number(item.oee))
        .filter((value) => Number.isFinite(value));
      const oee = oeeValues.length ? oeeValues.reduce((sum, value) => sum + value, 0) / oeeValues.length : null;
      buckets.push({ label, production, oee });
    }
    return buckets;
  });

  readonly oeeChartData = computed(() =>
    this.bucketedItems()
      .filter((bucket) => bucket.oee !== null)
      .map((bucket) => ({ label: bucket.label, value: Number(bucket.oee) })),
  );

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    try {
      const filters: Record<string, string> = { hours: String(this.selectedHours) };
      if (this.selectedMachineId) filters['machine_id'] = this.selectedMachineId;
      if (this.selectedShiftId) filters['shift_id'] = this.selectedShiftId;
      if (this.selectedPlcId) filters['plc_id'] = this.selectedPlcId;
      const response = await this.api.getProductionHistory(filters);
      this.items.set(response.items || []);
      this.machines.set(response.machines || []);
      this.plcs.set(response.plcs || []);
      this.shifts.set(response.shifts || []);
      if (this.selectedMachineId && !this.machines().some((item) => item.id === this.selectedMachineId)) {
        this.selectedMachineId = '';
      }
      if (this.selectedPlcId && !this.plcs().some((item) => item.id === this.selectedPlcId)) {
        this.selectedPlcId = '';
      }
    } catch (error: any) {
      this.toast.error(error?.message || 'Errore nel caricamento storico');
    }
  }

  onMachineChange(): void {
    if (this.selectedPlcId && !this.filteredPlcs().some((plc) => plc.id === this.selectedPlcId)) {
      this.selectedPlcId = '';
    }
    void this.load();
  }

  onProductionMetricChange(value: ProductionMetric): void {
    this.selectedProductionMetric = value;
    this.productionMetricTick.update((current) => current + 1);
  }

  latestTimestampLabel(): string {
    const last = this.items()[this.items().length - 1];
    return last ? this.formatTs(last.ts) : '-';
  }

  latestProductionLabel(): string {
    const last = this.items()[this.items().length - 1];
    return last ? String(this.productionValue(last)) : '-';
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

  productionChartOptions(): EChartsOption {
    const data = this.bucketedItems();
    return {
      animation: true,
      grid: { left: 56, right: 24, top: 28, bottom: 54 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: 'rgba(148, 163, 184, 0.22)',
        textStyle: { color: '#e2e8f0' },
        formatter: (params: any) => {
          const first = Array.isArray(params) ? params[0] : params;
          return `${first?.axisValueLabel || ''}<br/><strong>${first?.data ?? '-'}</strong>`;
        },
      },
      xAxis: {
        type: 'category',
        name: 'Tempo',
        nameLocation: 'middle',
        nameGap: 34,
        axisLabel: { color: '#8ea3c7', hideOverlap: true },
        axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.25)' } },
        data: data.map((item) => item.label),
      },
      yAxis: {
        type: 'value',
        name: 'Valore',
        nameGap: 18,
        axisLabel: { color: '#8ea3c7' },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.08)' } },
      },
      series: [{
        type: 'line',
        smooth: true,
        showSymbol: true,
        symbolSize: 7,
        itemStyle: { color: '#22c55e' },
        lineStyle: { color: '#22c55e', width: 3 },
        areaStyle: { color: 'rgba(34, 197, 94, 0.10)' },
        data: data.map((item) => item.production),
      }],
    };
  }

  oeeChartOptions(): EChartsOption {
    const data = this.oeeChartData();
    return {
      animation: true,
      grid: { left: 56, right: 24, top: 28, bottom: 54 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: 'rgba(148, 163, 184, 0.22)',
        textStyle: { color: '#e2e8f0' },
        formatter: (params: any) => {
          const first = Array.isArray(params) ? params[0] : params;
          return `${first?.axisValueLabel || ''}<br/><strong>${this.formatPercent(Number(first?.data || 0))}</strong>`;
        },
      },
      xAxis: {
        type: 'category',
        name: 'Tempo',
        nameLocation: 'middle',
        nameGap: 34,
        axisLabel: { color: '#8ea3c7', hideOverlap: true },
        axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.25)' } },
        data: data.map((item) => item.label),
      },
      yAxis: {
        type: 'value',
        name: 'Valore',
        min: 0,
        max: 100,
        nameGap: 18,
        axisLabel: { color: '#8ea3c7', formatter: (value: number) => `${value}%` },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.08)' } },
      },
      series: [{
        type: 'line',
        smooth: true,
        showSymbol: true,
        symbolSize: 7,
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
}
