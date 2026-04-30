import { Component, computed, effect, inject, signal } from '@angular/core';
import { NgFor } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { MachineRecord } from '../core/models';

@Component({
  standalone: true,
  imports: [NgFor, FormsModule, PageShellComponent],
  template: `
    <app-page-shell
      pageTitle="Widget"
      pageSubtitle="Genera il link del widget macchina per OEE, buoni, scarti e allarmi attivi"
    >
      <section class="card stack">
        <div class="builder-shell">
          <section class="builder-panel">
            <div class="builder-title">
              <p class="eyebrow">Configuratore</p>
              <h3>Nuovo widget macchina</h3>
              <p>
                Scegli la macchina. Il widget viene generato in base alla sola
                macchina selezionata.
              </p>
            </div>

            <div class="builder-grid">
              <div class="field">
                <label>Macchina</label>
                <select [ngModel]="selectedMachineId()" (ngModelChange)="selectedMachineId.set($event || '')">
                  <option *ngFor="let machine of machines(); trackBy: trackMachine" [value]="machine.id">
                    {{ machine.id }} {{ machine.name || '' }}
                  </option>
                </select>
              </div>

              <div class="field compact-toggle">
                <label>Modalità</label>
                <label class="switch-row">
                  <input type="checkbox" [ngModel]="compact()" (ngModelChange)="compact.set(!!$event)" />
                  <span>Compatta</span>
                </label>
                <small>{{ compact() ? 'Ideale per mini finestra o PWA' : 'Versione completa con più respiro visivo' }}</small>
              </div>
            </div>
          </section>

          <section class="builder-panel accent">
            <p class="eyebrow">Anteprima</p>

            <div class="machine-chip">
              <strong>{{ selectedLabel() || 'Nessuna macchina selezionata' }}</strong>
              <span>{{ compact() ? 'Widget compatto' : 'Widget completo' }}</span>
            </div>

            <div class="machine-summary">
              <div class="summary-row">
                <span>Contenuto</span>
                <strong>OEE, buoni, scarti, totale, allarmi</strong>
              </div>
              <div class="summary-row">
                <span>Configurazione</span>
                <strong>Solo macchina selezionata</strong>
              </div>
            </div>
          </section>
        </div>

        <div class="preview-grid">
          <article class="preview-card">
            <span class="preview-label">URL widget</span>
            <code>{{ widgetUrl() }}</code>
          </article>

          <article class="preview-card">
            <span class="preview-label">Destinazione</span>
            <strong>{{ selectedLabel() || 'Nessuna macchina selezionata' }}</strong>
            <span class="small">Pronto da aprire in una nuova finestra o da usare come base PWA dedicata.</span>
          </article>
        </div>

        <div class="actions wrap">
          <a class="button-link" [href]="widgetUrl()" target="_blank" rel="noopener noreferrer">Apri widget</a>
        </div>
      </section>
    </app-page-shell>
  `,
  styles: [`
    .builder-shell {
      display: grid;
      grid-template-columns: minmax(0, 1.45fr) minmax(280px, 0.95fr);
      gap: 1rem;
    }

    .builder-panel {
      display: grid;
      gap: 1rem;
      padding: 1.1rem 1.2rem;
      border-radius: 22px;
      background:
        radial-gradient(circle at top right, rgba(59, 130, 246, 0.10), transparent 34%),
        rgba(15, 23, 42, 0.6);
      border: 1px solid rgba(148, 163, 184, 0.12);
    }

    .builder-panel.accent {
      background:
        radial-gradient(circle at top left, rgba(34, 197, 94, 0.16), transparent 36%),
        rgba(12, 20, 36, 0.78);
    }

    .builder-title h3 {
      margin: 0;
      font-size: 1.1rem;
      color: var(--text-main, #f8fafc);
    }

    .builder-title p:last-child {
      margin: 0.35rem 0 0;
      color: var(--text-soft, #94a3b8);
      line-height: 1.5;
    }

    .eyebrow {
      margin: 0 0 0.35rem;
      color: #7dd3fc;
      font-size: 0.72rem;
      letter-spacing: 0.16em;
      text-transform: uppercase;
    }

    .builder-grid {
      display: grid;
      grid-template-columns: minmax(260px, 1fr) minmax(220px, 280px);
      gap: 1rem;
      align-items: end;
    }

    .field {
      min-width: 0;
    }

    .field label {
      display: block;
      margin-bottom: 0.45rem;
      color: var(--text-soft, #94a3b8);
      font-weight: 700;
    }

    .compact-toggle small {
      display: block;
      margin-top: 0.55rem;
      color: var(--text-soft, #94a3b8);
      line-height: 1.45;
    }

    .switch-row {
      display: inline-flex;
      align-items: center;
      gap: 0.55rem;
      margin: 0;
    }

    .machine-chip {
      display: grid;
      gap: 0.25rem;
      padding: 0.95rem 1rem;
      border-radius: 18px;
      background: rgba(8, 15, 28, 0.5);
      border: 1px solid rgba(34, 197, 94, 0.16);
    }

    .machine-chip strong {
      color: var(--text-main, #f8fafc);
      font-size: 1rem;
    }

    .machine-chip span {
      color: #86efac;
      font-size: 0.82rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }

    .machine-summary {
      display: grid;
      gap: 0.8rem;
    }

    .summary-row {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      align-items: start;
      color: var(--text-soft, #94a3b8);
      font-size: 0.92rem;
    }

    .summary-row strong {
      color: var(--text-main, #f8fafc);
      text-align: right;
      font-size: 0.92rem;
    }

    .preview-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 1rem;
    }

    .preview-card {
      display: grid;
      gap: 0.55rem;
      padding: 1rem 1.1rem;
      border-radius: 20px;
      background:
        linear-gradient(180deg, rgba(15, 23, 42, 0.76), rgba(9, 18, 36, 0.92));
      border: 1px solid rgba(148, 163, 184, 0.12);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    }

    .preview-label {
      color: var(--text-soft, #94a3b8);
      font-size: 0.8rem;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }

    code {
      word-break: break-all;
      color: #bfdbfe;
      font-size: 0.92rem;
    }

    .button-link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 46px;
      padding: 0.78rem 1.15rem;
      border-radius: 14px;
      text-decoration: none;
      font-weight: 700;
      background: #22c55e;
      color: #06210f;
      border: 1px solid #22c55e;
      box-shadow: 0 14px 30px rgba(34, 197, 94, 0.18);
    }

    @media (max-width: 980px) {
      .builder-shell,
      .builder-grid {
        grid-template-columns: 1fr;
      }
    }

    @media (max-width: 760px) {
      .preview-grid {
        grid-template-columns: 1fr;
      }
    }
  `],
})
export class WidgetMenuPageComponent {
  private static readonly STORAGE_MACHINE_KEY = 'widget_menu_machine_id';
  private static readonly STORAGE_COMPACT_KEY = 'widget_menu_compact';
  private readonly api = inject(ApiService);

  readonly machines = signal<MachineRecord[]>([]);
  readonly selectedMachineId = signal('');
  readonly compact = signal(true);

  constructor() {
    if (typeof window !== 'undefined') {
      const savedMachineId = window.localStorage.getItem(WidgetMenuPageComponent.STORAGE_MACHINE_KEY) || '';
      const savedCompact = window.localStorage.getItem(WidgetMenuPageComponent.STORAGE_COMPACT_KEY);
      if (savedMachineId) {
        this.selectedMachineId.set(savedMachineId);
      }
      if (savedCompact !== null) {
        this.compact.set(savedCompact === '1');
      }
    }

    effect(() => {
      const machineId = this.selectedMachineId();
      const compact = this.compact();
      if (typeof window === 'undefined') {
        return;
      }
      if (machineId) {
        window.localStorage.setItem(WidgetMenuPageComponent.STORAGE_MACHINE_KEY, machineId);
      } else {
        window.localStorage.removeItem(WidgetMenuPageComponent.STORAGE_MACHINE_KEY);
      }
      window.localStorage.setItem(WidgetMenuPageComponent.STORAGE_COMPACT_KEY, compact ? '1' : '0');
    });

    void this.loadMachines();
  }

  readonly selectedLabel = computed(() => {
    const machine = this.machines().find((entry) => entry.id === this.selectedMachineId());
    return machine ? `${machine.id} ${machine.name || ''}`.trim() : '';
  });

  readonly widgetUrl = computed(() => {
    const machine = this.selectedMachineId();
    const params = new URLSearchParams();
    if (machine) {
      params.set('machine', machine);
    }
    if (this.compact()) {
      params.set('compact', '1');
    }
    const query = params.toString();
    const path = `/widget${query ? `?${query}` : ''}`;
    if (typeof window === 'undefined') {
      return path;
    }
    return `${window.location.origin}${path}`;
  });

  trackMachine(_: number, machine: MachineRecord): string {
    return machine.id;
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
}
