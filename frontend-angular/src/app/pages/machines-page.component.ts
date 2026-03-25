import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { MachineRecord, MachineStation, PlcConfigRecord, PlcDataType, PlcField } from '../core/models';
import { ToastService } from '../core/toast.service';

type StationFieldKey =
  | 'good_var'
  | 'scrap_var'
  | 'cycle_time_var'
  | 'planned_time_var'
  | 'run_time_var'
  | 'down_time_var';

type StationScaleKey =
  | 'planned_time_scale'
  | 'run_time_scale'
  | 'down_time_scale';

interface StationModalState {
  machineIndex: number;
  stationIndex: number;
  title: string;
  plcId: string;
  fields: Record<StationFieldKey, string>;
  scales: Record<StationScaleKey, number>;
  plannedTimeHours: number | null;
  idealCycleTime: number | null;
}

@Component({
  standalone: true,
  selector: 'app-machines-page',
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page">
      <div class="page-head">
        <div>
          <h1>Gestione macchine</h1>
          <p>Configurazione macchine e stazioni</p>
        </div>

        <div class="actions">
          <button class="btn ghost" (click)="load()">Ricarica</button>
          <button class="btn primary" (click)="save()">Salva macchine</button>
        </div>
      </div>

      <div class="toolbar-row">
        <button class="btn ghost" (click)="addMachine()">+ Macchina</button>
      </div>

      <div *ngFor="let machine of machines(); let mi = index" class="card section-card">
        <div class="machine-row">
          <div class="field">
            <label>ID macchina</label>
            <input [(ngModel)]="machine.id" />
          </div>

          <div class="field">
            <label>Nome macchina</label>
            <input [(ngModel)]="machine.name" />
          </div>

          <div class="row-actions">
            <button class="btn ghost" (click)="addStation(mi)">+ Stazione</button>
            <button class="btn danger" (click)="removeMachine(mi)">Rimuovi macchina</button>
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>ID stazione</th>
                <th>Nome</th>
                <th>PLC</th>
                <th>Good Var</th>
                <th>Scrap Var</th>
                <th>CycleTime</th>
                <th>Variabili</th>
                <th></th>
              </tr>
            </thead>

            <tbody>
              <tr *ngFor="let station of machine.stations; let si = index">
                <td>
                  <input [(ngModel)]="station.id" />
                </td>
                <td>
                  <input [(ngModel)]="station.name" />
                </td>
                <td>
                  <select [(ngModel)]="station.plc_id" (ngModelChange)="onStationPlcChange(mi, si, $event)">
                    <option *ngFor="let option of plcOptions()" [value]="option">{{ option || '(seleziona PLC)' }}</option>
                  </select>
                </td>
                <td>
                  <select [(ngModel)]="station.good_var" [disabled]="!station.plc_id">
                    <option *ngFor="let option of countFieldOptions(station.plc_id)" [value]="option">{{ option || '(vuoto)' }}</option>
                  </select>
                </td>
                <td>
                  <select [(ngModel)]="station.scrap_var" [disabled]="!station.plc_id">
                    <option *ngFor="let option of countFieldOptions(station.plc_id)" [value]="option">{{ option || '(vuoto)' }}</option>
                  </select>
                </td>
                <td>
                  <select [(ngModel)]="station.cycle_time_var" [disabled]="!station.plc_id">
                    <option *ngFor="let option of cycleTimeFieldOptions(station.plc_id)" [value]="option">{{ option || '(vuoto)' }}</option>
                  </select>
                </td>
                <td class="actions-col wide">
                  <button class="btn ghost small" (click)="openStationVars(mi, si)">Altre variabili</button>
                </td>
                <td class="actions-col">
                  <button class="btn danger small" (click)="removeStation(mi, si)">X</button>
                </td>
              </tr>

              <tr *ngIf="!machine.stations?.length">
                <td colspan="8" class="empty-row">Nessuna stazione configurata</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div *ngIf="!machines().length" class="card section-card empty-card">
        Nessuna macchina configurata
      </div>
    </div>

    <div class="modal-backdrop" *ngIf="stationVars()" (click)="closeStationVars()"></div>

    <section class="modal vars-modal" *ngIf="stationVars() as modal">
      <div class="modal-head">
        <div>
          <h2>{{ modal.title }}</h2>
          <p>Seleziona le variabili PLC per i contatori e le variabili di supporto OEE. Ideal Cycle Time e manuale.</p>
        </div>
        <div class="actions">
          <button class="btn ghost small" (click)="toggleInfo()">
            {{ infoOpen() ? 'Nascondi info' : 'Info' }}
          </button>
          <button class="btn ghost small" (click)="closeStationVars()">Chiudi</button>
        </div>
      </div>

      <div class="info-box" *ngIf="infoOpen()">
        <strong>Come compilare i campi OEE</strong>
        <p>Questi campi servono a dire al supervisore quali dati usare per calcolare Availability, Performance, Quality e OEE della stazione.</p>
        <ul>
          <li><code>Planned Time</code>: tempo pianificato della stazione, inserito manualmente in ore. Esempio: turno da 8 ore = <code>8</code>.</li>
          <li><code>Run Time Var</code>: variabile PLC che contiene il tempo in cui la macchina ha realmente lavorato.</li>
          <li><code>Down Time Var</code>: variabile PLC che contiene il tempo di fermo macchina.</li>
          <li><code>Ideal Cycle Time</code>: tempo ciclo ideale per pezzo, configurato manualmente in secondi per pezzo.</li>
        </ul>
        <p>Gli scale servono a convertire il valore grezzo letto dal PLC nel tempo reale usato dal calcolo OEE.</p>
        <ul>
          <li><code>Planned Time</code>: si inserisce manualmente in ore, non arriva dal PLC</li>
          <li><code>scale = 1</code>: il PLC manda gia secondi reali</li>
          <li><code>scale = 0.001</code>: il PLC manda millisecondi</li>
          <li><code>scale = 0.1</code>: il PLC manda decimi di secondo</li>
          <li><code>scale = 60</code>: il PLC manda minuti e vuoi convertirli in secondi</li>
        </ul>
        <p>Per Run Time e Down Time il valore usato nel calcolo e sempre: <code>valore PLC x scale</code>.</p>
        <p>In pratica:</p>
        <ul>
          <li>se il PLC manda gia secondi, lascia lo scale a <code>1</code></li>
          <li>se il PLC manda millisecondi, usa <code>0.001</code></li>
          <li>se il PLC manda minuti, usa <code>60</code></li>
        </ul>
      </div>

      <div class="modal-grid">
        <div class="field">
          <label>Planned Time (ore)</label>
          <input [(ngModel)]="modal.plannedTimeHours" type="number" min="0.01" step="0.25" placeholder="Es. 8" />
        </div>

        <div class="field">
          <label>Run Time</label>
          <select [(ngModel)]="modal.fields.run_time_var">
            <option *ngFor="let option of timeFieldOptions(modal.plcId)" [value]="option">{{ option || '(vuoto)' }}</option>
          </select>
        </div>

        <div class="field">
          <label>Down Time</label>
          <select [(ngModel)]="modal.fields.down_time_var">
            <option *ngFor="let option of timeFieldOptions(modal.plcId)" [value]="option">{{ option || '(vuoto)' }}</option>
          </select>
        </div>

        <div class="field">
          <label>Ideal Cycle Time</label>
          <input [(ngModel)]="modal.idealCycleTime" type="number" min="0.0001" step="0.01" placeholder="Es. 1.25" />
        </div>
      </div>

      <div class="modal-grid scales-grid">
        <div class="field">
          <label>Run Time Scale</label>
          <input [(ngModel)]="modal.scales.run_time_scale" type="number" min="0.0001" step="0.1" />
        </div>

        <div class="field">
          <label>Down Time Scale</label>
          <input [(ngModel)]="modal.scales.down_time_scale" type="number" min="0.0001" step="0.1" />
        </div>

      </div>

      <div class="actions">
        <button class="btn ghost" (click)="closeStationVars()">Annulla</button>
        <button class="btn primary" (click)="saveStationVars()">Applica variabili</button>
      </div>
    </section>
  `,
  styles: [`
    :host {
      display: block;
    }

    .page {
      padding: 20px;
      color: #e8eefc;
    }

    .page-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 18px;
    }

    .page-head h1 {
      margin: 0;
      font-size: 32px;
      font-weight: 700;
      color: #f4f7ff;
    }

    .page-head p,
    .modal-head p {
      margin: 6px 0 0;
      color: #8ea3c7;
      font-size: 14px;
    }

    .actions,
    .toolbar-row,
    .row-actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }

    .toolbar-row {
      margin-bottom: 16px;
    }

    .card.section-card {
      background: rgba(7, 18, 46, 0.95);
      border: 1px solid rgba(90, 121, 170, 0.18);
      border-radius: 18px;
      padding: 18px;
      margin-bottom: 18px;
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.03);
    }

    .machine-row {
      display: grid;
      grid-template-columns: 220px 1fr auto;
      gap: 14px;
      align-items: end;
      margin-bottom: 16px;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .field label {
      font-size: 12px;
      color: #8ea3c7;
      font-weight: 600;
    }

    .table-wrap {
      overflow-x: auto;
      border: 1px solid rgba(90, 121, 170, 0.18);
      border-radius: 14px;
      background: rgba(3, 15, 40, 0.9);
    }

    .data-table {
      width: 100%;
      min-width: 1120px;
      border-collapse: collapse;
    }

    .data-table thead th {
      text-align: left;
      font-size: 12px;
      font-weight: 700;
      color: #8ea3c7;
      background: rgba(15, 31, 67, 0.95);
      border-bottom: 1px solid rgba(90, 121, 170, 0.18);
      padding: 12px 14px;
      white-space: nowrap;
    }

    .data-table tbody td {
      padding: 10px 12px;
      border-bottom: 1px solid rgba(90, 121, 170, 0.12);
      vertical-align: middle;
    }

    .data-table tbody tr:hover {
      background: rgba(25, 55, 112, 0.16);
    }

    input,
    select {
      width: 100%;
      background: rgba(6, 20, 50, 0.95);
      color: #eef4ff;
      border: 1px solid rgba(90, 121, 170, 0.22);
      border-radius: 10px;
      padding: 10px 12px;
      outline: none;
      box-sizing: border-box;
    }

    input:focus,
    select:focus {
      border-color: #22c55e;
      box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.15);
    }

    .actions-col {
      width: 70px;
    }

    .actions-col.wide {
      width: 110px;
    }

    .btn {
      border: 1px solid rgba(90, 121, 170, 0.22);
      background: rgba(9, 21, 49, 0.95);
      color: #eef4ff;
      border-radius: 12px;
      padding: 10px 14px;
      cursor: pointer;
      font-weight: 600;
    }

    .btn:hover {
      filter: brightness(1.08);
    }

    .btn.primary {
      background: #22c55e;
      color: #06210f;
      border-color: #22c55e;
    }

    .btn.ghost {
      background: rgba(9, 21, 49, 0.95);
    }

    .btn.danger {
      background: rgba(127, 29, 29, 0.22);
      color: #fecaca;
      border-color: rgba(248, 113, 113, 0.28);
    }

    .btn.small {
      padding: 6px 10px;
      border-radius: 10px;
    }

    .message {
      margin-bottom: 16px;
      padding: 12px 16px;
      border-radius: 14px;
      font-weight: 500;
      border: 1px solid transparent;
    }

    .message.ok {
      background: rgba(7, 82, 68, 0.25);
      color: #86efac;
      border-color: rgba(16, 185, 129, 0.2);
    }

    .message.error {
      background: rgba(127, 29, 29, 0.22);
      color: #fecaca;
      border-color: rgba(248, 113, 113, 0.28);
    }

    .empty-row,
    .empty-card {
      color: #8ea3c7;
    }

    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(2, 6, 23, 0.7);
      z-index: 40;
    }

    .modal.vars-modal {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: min(980px, calc(100vw - 32px));
      max-height: calc(100vh - 32px);
      overflow: auto;
      background: rgba(8, 18, 44, 0.98);
      border: 1px solid rgba(90, 121, 170, 0.2);
      border-radius: 20px;
      padding: 18px;
      z-index: 41;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
    }

    .modal-head {
      display: flex;
      justify-content: space-between;
      gap: 14px;
      align-items: flex-start;
      margin-bottom: 16px;
    }

    .modal-head h2 {
      margin: 0;
      font-size: 20px;
    }

    .modal-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 16px;
    }

    .info-box {
      margin-bottom: 16px;
      padding: 14px 16px;
      border-radius: 16px;
      border: 1px solid rgba(90, 121, 170, 0.18);
      background: rgba(15, 31, 67, 0.72);
      color: #dbe7ff;
    }

    .info-box strong {
      display: block;
      margin-bottom: 8px;
      color: #f4f7ff;
    }

    .info-box p {
      margin: 0 0 8px;
      color: inherit;
    }

    .info-box ul {
      margin: 0 0 8px;
      padding-left: 18px;
    }

    .info-box li + li {
      margin-top: 4px;
    }

    .info-box code {
      background: rgba(2, 6, 23, 0.38);
      border: 1px solid rgba(148, 163, 184, 0.18);
      border-radius: 8px;
      padding: 2px 6px;
      color: #f8fafc;
    }

    .scales-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    @media (max-width: 980px) {
      .page-head {
        flex-direction: column;
        align-items: stretch;
      }

      .machine-row,
      .modal-grid,
      .scales-grid {
        grid-template-columns: 1fr;
      }
    }

    :host-context([data-theme='light']) .page {
      color: #0f172a;
    }

    :host-context([data-theme='light']) .page-head h1,
    :host-context([data-theme='light']) .modal-head h2 {
      color: #0f172a;
    }

    :host-context([data-theme='light']) .page-head p,
    :host-context([data-theme='light']) .modal-head p,
    :host-context([data-theme='light']) .field label,
    :host-context([data-theme='light']) .empty-row,
    :host-context([data-theme='light']) .empty-card {
      color: #475569;
    }

    :host-context([data-theme='light']) .info-box {
      background: rgba(244, 236, 226, 0.98);
      border-color: rgba(148, 163, 184, 0.28);
      color: #334155;
    }

    :host-context([data-theme='light']) .info-box strong,
    :host-context([data-theme='light']) .info-box code {
      color: #0f172a;
    }

    :host-context([data-theme='light']) .card.section-card,
    :host-context([data-theme='light']) .modal.vars-modal {
      background: rgba(255, 250, 244, 0.96);
      border-color: rgba(148, 163, 184, 0.28);
      box-shadow: 0 14px 34px rgba(71, 85, 105, 0.14);
    }

    :host-context([data-theme='light']) .table-wrap {
      background: rgba(250, 245, 238, 0.98);
      border-color: rgba(148, 163, 184, 0.28);
    }

    :host-context([data-theme='light']) .data-table thead th {
      color: #475569;
      background: rgba(244, 236, 226, 0.98);
      border-bottom-color: rgba(148, 163, 184, 0.28);
    }

    :host-context([data-theme='light']) .data-table tbody td {
      border-bottom-color: rgba(148, 163, 184, 0.2);
    }

    :host-context([data-theme='light']) .data-table tbody tr:hover {
      background: rgba(59, 130, 246, 0.08);
    }

    :host-context([data-theme='light']) input,
    :host-context([data-theme='light']) select {
      background: rgba(250, 245, 238, 0.98);
      color: #0f172a;
      border-color: rgba(148, 163, 184, 0.34);
    }

    :host-context([data-theme='light']) .btn {
      background: rgba(250, 245, 238, 0.98);
      color: #0f172a;
      border-color: rgba(148, 163, 184, 0.34);
    }

    :host-context([data-theme='light']) .btn.ghost {
      background: rgba(244, 236, 226, 0.98);
    }

    :host-context([data-theme='light']) .btn.danger {
      background: rgba(254, 242, 242, 0.96);
      color: #b91c1c;
      border-color: rgba(239, 68, 68, 0.28);
    }
  `]
})
export class MachinesPageComponent {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);

  readonly machines = signal<MachineRecord[]>([]);
  readonly plcs = signal<PlcConfigRecord[]>([]);
  readonly stationVars = signal<StationModalState | null>(null);
  readonly infoOpen = signal(false);

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    try {
      const [machinesData, configData] = await Promise.all([
        this.api.getMachines(),
        this.api.getConfig(),
      ]);
      const rows = Array.isArray(machinesData?.machines) ? machinesData.machines : [];
      this.plcs.set(Array.isArray(configData?.plcs) ? configData.plcs : []);
      this.machines.set(rows.map((m) => this.normalizeMachine(m)));
      this.toast.success('Macchine caricate');
    } catch (error: any) {
      this.toast.error(error?.message || 'Errore nel caricamento macchine');
    }
  }

  async save(): Promise<void> {
    try {
      await this.api.saveMachines({ machines: this.machines() });
      this.toast.success('Macchine salvate');
    } catch (error: any) {
      this.toast.error(error?.message || 'Errore nel salvataggio macchine');
    }
  }

  addMachine(): void {
    this.machines.update((list) => [
      ...list,
      {
        id: '',
        name: '',
        stations: [],
      },
    ]);
  }

  removeMachine(index: number): void {
    this.machines.update((list) => list.filter((_, i) => i !== index));
  }

  addStation(machineIndex: number): void {
    this.machines.update((list) => {
      const copy = [...list];
      const machine = { ...copy[machineIndex] };
      const stations = [...(machine.stations || [])];

      stations.push({
        id: '',
        name: '',
        plc_id: '',
        good_var: '',
        scrap_var: '',
        cycle_time_var: '',
        planned_time_var: '',
        planned_time_hours: 8,
        run_time_var: '',
        down_time_var: '',
        ideal_cycle_time: null,
        planned_time_scale: 1,
        run_time_scale: 1,
        down_time_scale: 1,
      });

      machine.stations = stations;
      copy[machineIndex] = machine;
      return copy;
    });
  }

  removeStation(machineIndex: number, stationIndex: number): void {
    this.machines.update((list) => {
      const copy = [...list];
      const machine = { ...copy[machineIndex] };
      machine.stations = (machine.stations || []).filter((_, i) => i !== stationIndex);
      copy[machineIndex] = machine;
      return copy;
    });
  }

  openStationVars(machineIndex: number, stationIndex: number): void {
    const machine = this.machines()[machineIndex];
    const station = machine?.stations?.[stationIndex];
    if (!machine || !station) return;

    const plcId = String(station.plc_id || '').trim();
    if (!plcId) {
      this.toast.error('Seleziona prima un PLC per la stazione');
      return;
    }

    if (!this.findPlc(plcId)) {
      this.toast.error('PLC non trovato in configurazione');
      return;
    }

    const title = `Variabili stazione: ${machine.id || '-'} / ${station.id || '-'}${station.name ? ` - ${station.name}` : ''}`;
    this.stationVars.set({
      machineIndex,
      stationIndex,
      title,
      plcId,
      fields: {
        good_var: this.defaultFieldValue(plcId, station.good_var, ['GoodCount']),
        scrap_var: this.defaultFieldValue(plcId, station.scrap_var, ['ScrapCount']),
        cycle_time_var: this.defaultFieldValue(plcId, station.cycle_time_var, ['CycleTime']),
        planned_time_var: '',
        run_time_var: this.defaultFieldValue(plcId, station.run_time_var, ['RunTime', 'OperatingTime']),
        down_time_var: this.defaultFieldValue(plcId, station.down_time_var, ['DownTime', 'StopTime']),
      },
      scales: {
        planned_time_scale: this.toScale(station.planned_time_scale),
        run_time_scale: this.toScale(station.run_time_scale),
        down_time_scale: this.toScale(station.down_time_scale),
      },
      plannedTimeHours: this.toReal(station.planned_time_hours) ?? 8,
      idealCycleTime: this.toReal(station.ideal_cycle_time),
    });
    this.infoOpen.set(false);
  }

  closeStationVars(): void {
    this.stationVars.set(null);
    this.infoOpen.set(false);
  }

  toggleInfo(): void {
    this.infoOpen.update((open) => !open);
  }

  saveStationVars(): void {
    const modal = this.stationVars();
    if (!modal) return;
    if (this.toReal(modal.plannedTimeHours) === null) {
      this.toast.error('Planned Time è obbligatorio e deve essere un numero di ore maggiore di zero');
      return;
    }
    if (this.toReal(modal.idealCycleTime) === null) {
      this.toast.error('Ideal Cycle Time è obbligatorio e deve essere un numero reale maggiore di zero');
      return;
    }

    this.machines.update((list) => {
      const copy = [...list];
      const machine = { ...copy[modal.machineIndex] };
      const stations = [...(machine.stations || [])];
      const station = { ...stations[modal.stationIndex] };

      station.good_var = modal.fields.good_var || '';
      station.scrap_var = modal.fields.scrap_var || '';
      station.cycle_time_var = modal.fields.cycle_time_var || '';
      station.planned_time_var = '';
      station.planned_time_hours = this.toReal(modal.plannedTimeHours);
      station.run_time_var = modal.fields.run_time_var || '';
      station.down_time_var = modal.fields.down_time_var || '';
      station.ideal_cycle_time = this.toReal(modal.idealCycleTime);

      station.planned_time_scale = 1;
      station.run_time_scale = this.toScale(modal.scales.run_time_scale);
      station.down_time_scale = this.toScale(modal.scales.down_time_scale);

      stations[modal.stationIndex] = station;
      machine.stations = stations;
      copy[modal.machineIndex] = machine;
      return copy;
    });

    this.closeStationVars();
    this.toast.success('Variabili stazione aggiornate (salva per applicare)');
  }

  plcOptions(): string[] {
    const ids = this.plcs()
      .map((plc) => String(plc.id || '').trim())
      .filter(Boolean);
    return ['', ...ids];
  }

  onStationPlcChange(machineIndex: number, stationIndex: number, plcId: string): void {
    this.machines.update((list) => {
      const copy = [...list];
      const machine = { ...copy[machineIndex] };
      const stations = [...(machine.stations || [])];
      const station = { ...stations[stationIndex] };
      const normalizedPlcId = String(plcId || '').trim();

      station.plc_id = normalizedPlcId;
      station.good_var = this.defaultFieldValue(normalizedPlcId, station.good_var, ['GoodCount']);
      station.scrap_var = this.defaultFieldValue(normalizedPlcId, station.scrap_var, ['ScrapCount']);
      station.cycle_time_var = this.defaultFieldValue(normalizedPlcId, station.cycle_time_var, ['CycleTime']);
      station.planned_time_var = '';
      station.run_time_var = this.defaultFieldValue(normalizedPlcId, station.run_time_var, ['RunTime', 'OperatingTime']);
      station.down_time_var = this.defaultFieldValue(normalizedPlcId, station.down_time_var, ['DownTime', 'StopTime']);

      stations[stationIndex] = station;
      machine.stations = stations;
      copy[machineIndex] = machine;
      return copy;
    });
  }

  fieldOptions(plcId: string): string[] {
    return this.fieldOptionsByFilter(plcId, () => true);
  }

  countFieldOptions(plcId: string): string[] {
    return this.fieldOptionsByFilter(plcId, (field, plc) => {
      if (!this.isRegisterField(field, plc)) return false;
      return field.data_type === 'UINT16'
        || field.data_type === 'INT16'
        || field.data_type === 'UINT32'
        || field.data_type === 'INT32';
    });
  }

  cycleTimeFieldOptions(plcId: string): string[] {
    return this.fieldOptionsByFilter(plcId, (field, plc) => {
      if (!this.isRegisterField(field, plc)) return false;
      return field.data_type === 'REAL' || field.data_type === 'LREAL';
    });
  }

  timeFieldOptions(plcId: string): string[] {
    return this.fieldOptionsByFilter(plcId, (field, plc) => {
      if (!this.isRegisterField(field, plc)) return false;
      return this.isNumericTimeFieldType(field.data_type);
    });
  }

  private findPlc(plcId: string): PlcConfigRecord | undefined {
    const target = plcId.trim().toLowerCase();
    return this.plcs().find((plc) => String(plc.id || '').trim().toLowerCase() === target);
  }

  private fieldOptionsByFilter(
    plcId: string,
    predicate: (field: PlcField, plc: PlcConfigRecord) => boolean,
  ): string[] {
    const plc = this.findPlc(plcId);
    const names = (plc?.dm_fields || [])
      .filter((field) => !!plc && predicate(field, plc))
      .map((field) => String(field.name || '').trim())
      .filter(Boolean);
    return ['', ...names];
  }

  private isRegisterField(field: PlcField, plc: PlcConfigRecord): boolean {
    if (plc.protocol !== 'MODBUS_TCP') return true;
    return field.data_type !== 'BOOL_BIT';
  }

  private isNumericTimeFieldType(type: PlcDataType): boolean {
    return type === 'UINT16' || type === 'INT16' || type === 'UINT32' || type === 'INT32' || type === 'REAL' || type === 'LREAL';
  }

  private normalizeMachine(m: any): MachineRecord {
    return {
      id: m?.id ?? '',
      name: m?.name ?? '',
      stations: Array.isArray(m?.stations) ? m.stations.map((s: any) => this.normalizeStation(s)) : [],
    };
  }

  private normalizeStation(s: any): MachineStation {
    return {
      id: s?.id ?? '',
      name: s?.name ?? '',
      plc_id: s?.plc_id ?? '',
      good_var: s?.good_var ?? '',
      scrap_var: s?.scrap_var ?? '',
      cycle_time_var: s?.cycle_time_var ?? '',
      planned_time_var: s?.planned_time_var ?? '',
      planned_time_hours: this.toReal(s?.planned_time_hours),
      run_time_var: s?.run_time_var ?? '',
      down_time_var: s?.down_time_var ?? '',
      ideal_cycle_time: this.toReal(s?.ideal_cycle_time),
      planned_time_scale: this.toScale(s?.planned_time_scale),
      run_time_scale: this.toScale(s?.run_time_scale),
      down_time_scale: this.toScale(s?.down_time_scale),
    };
  }

  private toScale(value: unknown): number {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 1;
  }

  private toReal(value: unknown): number | null {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  private defaultFieldValue(plcId: string, currentValue: string | undefined, defaults: string[]): string {
    const normalizedCurrent = String(currentValue || '').trim();
    if (normalizedCurrent) return normalizedCurrent;

    const options = this.fieldOptions(plcId).map((value) => String(value || '').trim().toLowerCase());
    for (const candidate of defaults) {
      const index = options.indexOf(candidate.trim().toLowerCase());
      if (index > -1) return this.fieldOptions(plcId)[index];
    }
    return '';
  }
}
