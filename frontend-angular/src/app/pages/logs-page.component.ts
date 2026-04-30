import { Component, inject, signal } from '@angular/core';
import { NgClass, NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { AuditLog, PreventiveLog } from '../core/models';
import { ToastService } from '../core/toast.service';

type LogMode = 'audit' | 'preventive';
type QuickFilter = 'today' | 's1' | 's2' | 's3' | null;

@Component({
  standalone: true,
  imports: [NgIf, NgFor, NgClass, FormsModule, PageShellComponent],
  template: `
    <app-page-shell pageTitle="Log" pageSubtitle="Audit log e storico eventi allarmi preventiva">
      <ng-container *ngIf="auth.canSeeLogs(); else forbidden">
        <section class="card stack">
          <div class="toolbar wrap">
            <div class="mode-switch">
              <button class="mode-btn" [ngClass]="{ active: mode() === 'audit' }" (click)="setMode('audit')">Audit</button>
              <button class="mode-btn" [ngClass]="{ active: mode() === 'preventive' }" (click)="setMode('preventive')">Allarmi Preventiva</button>
            </div>
            <span class="small mode-hint">{{ mode() === 'audit' ? 'Audit (config/login/reset)' : 'Preallarmi, allarmi e reset preventiva' }}</span>
          </div>

          <div class="filters-bar">
            <div class="filters-main">
              <input class="filter-q" [(ngModel)]="filters.q" placeholder="utente / azione / entità / dettaglio..." (keydown.enter)="applySearch()" />
              <input class="filter-dt" [(ngModel)]="filters.since" type="datetime-local" (keydown.enter)="applySearch()" />
              <input class="filter-dt" [(ngModel)]="filters.until" type="datetime-local" (keydown.enter)="applySearch()" />
              <button class="primary" (click)="applySearch()">Cerca</button>
              <button (click)="reload()">Ricarica</button>
            </div>
            <button *ngIf="auth.isSuperAdmin()" (click)="clearSelected()">Azzera log</button>
          </div>

          <div class="toolbar wrap">
            <div class="segmented" aria-label="Filtri rapidi log">
              <button class="seg-btn" [ngClass]="{ active: quickFilter() === 'today' }" (click)="toggleQuickFilter('today')">Oggi</button>
              <button class="seg-btn" [ngClass]="{ active: quickFilter() === 's1' }" (click)="toggleQuickFilter('s1')">1° turno (06-14)</button>
              <button class="seg-btn" [ngClass]="{ active: quickFilter() === 's2' }" (click)="toggleQuickFilter('s2')">2° turno (14-22)</button>
              <button class="seg-btn" [ngClass]="{ active: quickFilter() === 's3' }" (click)="toggleQuickFilter('s3')">3° turno (22-06)</button>
            </div>
            <span class="small" [ngClass]="{ 'status-ok': statusOk(), 'status-ko': !statusOk() }">{{ status() }}</span>
          </div>

          <div class="toolbar wrap bottom-bar">
            <div class="toolbar wrap">
              <button (click)="prevPage()" [disabled]="currentOffset() <= 0">◀ Prev</button>
              <button (click)="nextPage()" [disabled]="currentOffset() + logLimit >= total()">Next ▶</button>
              <button (click)="download('csv')">Scarica CSV</button>
              <button (click)="download('xlsx')">Scarica XLSX</button>
            </div>
            <span class="small">{{ metaText() }}</span>
          </div>

          <div class="table-wrap">
            <table *ngIf="mode() === 'audit'; else preventiveTable">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Utente</th>
                  <th>Azione</th>
                  <th>Entity</th>
                  <th>Dettaglio</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let row of auditRows()">
                  <td>{{ fmtTs(row.ts) }}</td>
                  <td>{{ row.username || '-' }}</td>
                  <td>{{ row.action }}</td>
                  <td>{{ row.entity }}</td>
                  <td>{{ row.detail }}</td>
                </tr>
                <tr *ngIf="!auditRows().length">
                  <td colspan="5">Nessun log audit trovato</td>
                </tr>
              </tbody>
            </table>

            <ng-template #preventiveTable>
              <table>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Utente</th>
                    <th>Alarm ID</th>
                    <th>PLC</th>
                    <th>Evento</th>
                    <th>Tag</th>
                    <th>Testo</th>
                  </tr>
                </thead>
                <tbody>
                  <tr *ngFor="let row of preventiveRows()">
                    <td>{{ fmtTs(row.ts) }}</td>
                    <td>{{ row.username || '-' }}</td>
                    <td>{{ row.alarm_id }}</td>
                    <td>{{ row.plc_id }}</td>
                    <td>{{ row.event || '-' }}</td>
                    <td>
                      <span class="badge" [class.badge-ok]="(logTag(row) === 'production')">
                        {{ logTagLabel(row) }}
                      </span>
                    </td>
                    <td>{{ row.text }}</td>
                  </tr>
                  <tr *ngIf="!preventiveRows().length">
                    <td colspan="7">Nessun log preventiva trovato</td>
                  </tr>
                </tbody>
              </table>
            </ng-template>
          </div>
        </section>
      </ng-container>

      <ng-template #forbidden>
        <section class="card">Accesso consentito a operator, maintenance, admin e superadmin.</section>
      </ng-template>
    </app-page-shell>
  `,
  styles: [`
    .mode-switch,
    .segmented {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .mode-btn,
    .seg-btn {
      border-radius: 999px;
      padding: 8px 14px;
      border: 1px solid rgba(129, 140, 248, 0.2);
      background: rgba(15, 23, 42, 0.38);
      color: inherit;
    }

    .mode-btn.active,
    .seg-btn.active {
      background: rgba(56, 189, 248, 0.16);
      border-color: rgba(56, 189, 248, 0.42);
      color: #dbeafe;
    }

    .mode-hint {
      color: #94a3b8;
    }

    .filters-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    .filters-main {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      flex: 1 1 820px;
    }

    .filter-q {
      flex: 1 1 360px;
      min-width: 260px;
      max-width: 420px;
    }

    .filter-dt {
      flex: 0 0 250px;
      min-width: 220px;
    }

    .status-ok {
      color: #86efac;
    }

    .status-ko {
      color: #fca5a5;
    }

    .bottom-bar {
      justify-content: space-between;
    }

    td,
    th {
      white-space: nowrap;
    }

    td:last-child,
    th:last-child {
      white-space: normal;
      min-width: 260px;
    }

    @media (max-width: 980px) {
      .filters-main {
        flex: 1 1 100%;
      }

      .filter-q,
      .filter-dt {
        max-width: none;
        flex: 1 1 100%;
      }
    }
  `],
})
export class LogsPageComponent {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);

  readonly auditRows = signal<AuditLog[]>([]);
  readonly preventiveRows = signal<PreventiveLog[]>([]);
  readonly mode = signal<LogMode>('audit');
  readonly quickFilter = signal<QuickFilter>(null);
  readonly total = signal(0);
  readonly auditOffset = signal(0);
  readonly preventiveOffset = signal(0);
  readonly status = signal('');
  readonly statusOk = signal(true);
  readonly logLimit = 200;

  filters = { q: '', since: '', until: '' };

  constructor() {
    void this.load(true);
  }

  async load(reset = false): Promise<void> {
    try {
      if (reset) {
        if (this.mode() === 'audit') this.auditOffset.set(0);
        else this.preventiveOffset.set(0);
      }

      const params = {
        limit: String(this.logLimit),
        offset: String(this.currentOffset()),
        ...this.filterParams(),
      };

      if (this.mode() === 'audit') {
        const response = await this.api.getAuditLogs(params);
        this.auditRows.set(response.items || []);
        this.total.set(Number(response.total || 0));
        this.setStatus('Log caricati', true);
      } else {
        const response = await this.api.getPreventiveLogs(params);
        this.preventiveRows.set(response.items || []);
        this.total.set(Number(response.total || 0));
        this.setStatus('Log preventiva caricati', true);
      }
    } catch (error) {
      this.setStatus(this.readError(error), false);
      this.toast.error(this.readError(error));
    }
  }

  setMode(mode: LogMode): void {
    if (this.mode() === mode) return;
    this.mode.set(mode);
    void this.load(true);
  }

  applySearch(): void {
    this.quickFilter.set(null);
    void this.load(true);
  }

  reload(): void {
    void this.load(true);
  }

  prevPage(): void {
    if (this.mode() === 'audit') this.auditOffset.set(Math.max(0, this.auditOffset() - this.logLimit));
    else this.preventiveOffset.set(Math.max(0, this.preventiveOffset() - this.logLimit));
    void this.load(false);
  }

  nextPage(): void {
    if (this.mode() === 'audit') this.auditOffset.set(this.auditOffset() + this.logLimit);
    else this.preventiveOffset.set(this.preventiveOffset() + this.logLimit);
    void this.load(false);
  }

  async clearSelected(): Promise<void> {
    const message = this.mode() === 'audit'
      ? "Confermi azzeramento del LOG AUDIT?\nVerrà aggiunto un messaggio di reset in testa al log."
      : "Confermi azzeramento del LOG ALLARMI PREVENTIVA?\nVerrà aggiunto un messaggio di reset in testa al log.";
    if (!window.confirm(message)) return;

    try {
      if (this.mode() === 'audit') await this.api.clearAuditLogs();
      else await this.api.clearPreventiveLogs();
      this.toast.success('Log azzerati');
      await this.load(true);
    } catch (error) {
      this.toast.error(this.readError(error));
    }
  }

  async download(fmt: 'csv' | 'xlsx'): Promise<void> {
    try {
      const filters = { ...this.filterParams(), fmt };
      const blob = this.mode() === 'audit'
        ? await this.api.exportAuditLogs(filters)
        : await this.api.exportPreventiveLogs(filters);
      const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
      const base = this.mode() === 'audit' ? 'audit_logs_' : 'preventive_alarm_logs_';
      this.saveBlob(blob, `${base}${stamp}.${fmt}`);
      this.setStatus('Download avviato', true);
    } catch (error) {
      this.setStatus(`Errore download: ${this.readError(error)}`, false);
      this.toast.error(this.readError(error));
    }
  }

  toggleQuickFilter(which: Exclude<QuickFilter, null>): void {
    if (this.quickFilter() === which) {
      this.quickFilter.set(null);
      this.filters.since = '';
      this.filters.until = '';
      void this.load(true);
      return;
    }

    this.quickFilter.set(which);
    if (which === 'today') {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
      this.filters.since = this.toLocalDT(start);
      this.filters.until = this.toLocalDT(end);
      void this.load(true);
      return;
    }

    const { start, end } = this.shiftRange(which);
    this.filters.since = this.toLocalDT(start);
    this.filters.until = this.toLocalDT(end);
    void this.load(true);
  }

  currentOffset(): number {
    return this.mode() === 'audit' ? this.auditOffset() : this.preventiveOffset();
  }

  metaText(): string {
    const total = this.total();
    const from = total ? this.currentOffset() + 1 : 0;
    const to = Math.min(this.currentOffset() + this.logLimit, total);
    return `Mostro ${from}-${to} di ${total}`;
  }

  fmtTs(ts: string): string {
    if (!ts) return '';
    const source = String(ts).trim();
    const date = source.includes('T')
      ? new Date(source)
      : source.includes(' ')
        ? new Date(source.replace(' ', 'T') + 'Z')
        : new Date(source);
    return Number.isNaN(date.getTime()) ? source : date.toLocaleString();
  }

  logTag(row: PreventiveLog): string {
    return String(row.tag || 'maintenance').trim().toLowerCase() || 'maintenance';
  }

  logTagLabel(row: PreventiveLog): string {
    return this.logTag(row) === 'production' ? 'Produzione' : 'Manutenzione';
  }

  private filterParams(): Record<string, string> {
    return Object.fromEntries(Object.entries(this.filters).filter(([, value]) => !!value));
  }

  private shiftRange(which: Exclude<QuickFilter, 'today' | null>): { start: Date; end: Date } {
    const now = new Date();
    let base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    if (which === 's3' && now.getHours() < 6) {
      base = new Date(base.getTime() - 24 * 3600 * 1000);
    }

    if (which === 's1') {
      return {
        start: new Date(base.getFullYear(), base.getMonth(), base.getDate(), 6, 0, 0),
        end: new Date(base.getFullYear(), base.getMonth(), base.getDate(), 14, 0, 0),
      };
    }
    if (which === 's2') {
      return {
        start: new Date(base.getFullYear(), base.getMonth(), base.getDate(), 14, 0, 0),
        end: new Date(base.getFullYear(), base.getMonth(), base.getDate(), 22, 0, 0),
      };
    }

    const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 22, 0, 0);
    return { start, end: new Date(start.getTime() + 8 * 3600 * 1000) };
  }

  private toLocalDT(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  private saveBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  private setStatus(message: string, ok: boolean): void {
    this.status.set(message);
    this.statusOk.set(ok);
  }

  private readError(error: unknown): string {
    return ((error as { error?: { detail?: string } })?.error?.detail) || (error instanceof Error ? error.message : 'Errore');
  }
}
