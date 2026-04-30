import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ConfigPayload } from '../core/models';
import { ToastService } from '../core/toast.service';

type ArchiveProvider = 'mysql';

interface ArchiveDbEntry {
  enabled: boolean;
  provider: ArchiveProvider;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  table: string;
  sqlite_retention_days: number;
  batch_size: number;
  archive_interval_ms: number;
}

@Component({
  standalone: true,
  imports: [CommonModule, FormsModule],
  selector: 'app-history-archive-settings',
  template: `
    <section class="archive-panel" *ngIf="open && auth.canAdmin()">
      <div class="archive-head">
        <div>
          <h3>Archivio SQL storico</h3>
          <p>Gestione database esterni per archiviare lo storico fuori da SQLite.</p>
        </div>
        <button type="button" class="close-btn" (click)="close.emit()">Chiudi</button>
      </div>

      <div class="archive-status">
        <span class="status-dot" [class.on]="hasEnabledDb()"></span>
        <strong>{{ hasEnabledDb() ? 'Archivio database attivo' : 'Archivio database disattivo' }}</strong>
      </div>

      <section class="archive-section">
        <div class="archive-section-head">
          <h4>Tipo database</h4>
          <p>Seleziona il provider da aggiungere. Al momento è disponibile solo MySQL.</p>
        </div>
        <div class="provider-grid">
          <button
            type="button"
            class="provider-card"
            [class.active]="newDbProvider() === 'mysql'"
            (click)="newDbProvider.set('mysql')"
          >
            <div class="provider-card-title">MySQL</div>
            <div class="provider-card-copy">Provider attualmente supportato per l'archivio storico esterno.</div>
          </button>
        </div>
        <div class="archive-actions archive-actions-start">
          <button type="button" (click)="addNewDb()">Nuovo DB</button>
        </div>
      </section>

      <section class="archive-section">
        <div class="archive-section-head">
          <h4>Database configurati</h4>
          <p>Ogni configurazione è distinta per tipo database, host e porta.</p>
        </div>

        <div class="empty-box" *ngIf="!archiveEntries().length">
          Nessun database archivio configurato.
        </div>

        <div class="db-list" *ngIf="archiveEntries().length">
          <button
            *ngFor="let entry of archiveEntries(); let index = index"
            type="button"
            class="db-card"
            [class.active]="selectedDbIndex() === index"
            (click)="selectDb(index)"
          >
            <div class="db-card-top">
              <strong>{{ entry.provider.toUpperCase() }}</strong>
              <span class="db-badge" [class.on]="entry.enabled">{{ entry.enabled ? 'Attivo' : 'Disattivo' }}</span>
            </div>
            <div class="db-card-copy">{{ entry.host || 'host non impostato' }}:{{ entry.port || 3306 }}</div>
          </button>
        </div>
      </section>

      <section class="archive-section" *ngIf="selectedEntry(); let current">
        <div class="archive-section-head">
          <h4>{{ current.provider.toUpperCase() }}</h4>
          <p>Configurazione connessione e politica di archivio del database selezionato.</p>
        </div>

        <label class="archive-toggle">
          <span>Abilita {{ current.provider.toUpperCase() }}</span>
          <button
            type="button"
            class="toggle-btn"
            [class.on]="current.enabled"
            [attr.aria-pressed]="current.enabled"
            (click)="patchSelected({ enabled: !current.enabled })"
            title="Abilita archivio database"
          >
            <span></span>
          </button>
        </label>

        <div class="archive-grid">
          <label class="field">
            <span>Host</span>
            <input type="text" [ngModel]="current.host" (ngModelChange)="patchSelected({ host: (($event || '').trim()) })" />
          </label>

          <label class="field">
            <span>Porta</span>
            <input type="number" min="1" max="65535" [ngModel]="current.port" (ngModelChange)="patchSelected({ port: normalizePort($event) })" />
          </label>

          <label class="field">
            <span>Utente</span>
            <input type="text" [ngModel]="current.user" (ngModelChange)="patchSelected({ user: (($event || '').trim()) })" />
          </label>

          <label class="field">
            <span>Password</span>
            <input type="password" [ngModel]="current.password" (ngModelChange)="patchSelected({ password: ($event || '') })" />
          </label>

          <label class="field">
            <span>Database</span>
            <input type="text" [ngModel]="current.database" (ngModelChange)="patchSelected({ database: (($event || '').trim()) })" />
          </label>

          <label class="field">
            <span>Tabella</span>
            <input type="text" [ngModel]="current.table" (ngModelChange)="patchSelected({ table: (($event || '').trim()) || 'production_samples_archive' })" />
          </label>
        </div>

        <div class="archive-grid">
          <label class="field">
            <span>Retention SQLite (giorni)</span>
            <input type="number" min="1" [ngModel]="current.sqlite_retention_days" (ngModelChange)="patchSelected({ sqlite_retention_days: normalizeRetentionDays($event) })" />
          </label>

          <label class="field">
            <span>Batch archivio</span>
            <input type="number" min="100" max="5000" step="100" [ngModel]="current.batch_size" (ngModelChange)="patchSelected({ batch_size: normalizeBatchSize($event) })" />
          </label>

          <label class="field">
            <span>Intervallo archivio (ms)</span>
            <input type="number" min="1000" step="1000" [ngModel]="current.archive_interval_ms" (ngModelChange)="patchSelected({ archive_interval_ms: normalizeArchiveIntervalMs($event) })" />
          </label>
        </div>

        <div class="archive-help">
          <div><strong>Controllo duplicati</strong>: non puoi aggiungere due DB con lo stesso tipo, host e porta.</div>
          <div><strong>Database</strong>: nome del database già creato, ad esempio <code>supervisore_history</code>.</div>
          <div><strong>Tabella</strong>: il supervisore la crea da solo se non esiste.</div>
        </div>

        <div class="archive-actions">
          <button type="button" class="danger-light" (click)="removeSelectedDb()">Rimuovi DB</button>
          <button type="button" (click)="saveHistoryArchiveSettings()">Salva configurazione DB</button>
        </div>
      </section>
    </section>
  `,
  styles: [`
    .archive-panel {
      margin-bottom: 18px;
      padding: 18px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.95), rgba(9, 18, 38, 0.94));
      border-radius: 22px;
      box-shadow: 0 18px 50px rgba(2, 6, 23, 0.18);
      display: grid;
      gap: 16px;
    }
    .archive-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
    }
    .archive-head h3 {
      margin: 0 0 4px;
      font-size: 18px;
      color: #f8fafc;
    }
    .archive-head p {
      margin: 0;
      color: #8ea3c7;
      font-size: 13px;
    }
    .close-btn {
      border-radius: 12px;
      padding: 10px 14px;
      border: 1px solid rgba(148, 163, 184, 0.18);
      background: rgba(15, 23, 42, 0.68);
      color: #f8fafc;
      cursor: pointer;
      font-weight: 600;
    }
    .archive-status {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      color: #e2e8f0;
      font-size: 13px;
    }
    .status-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #64748b;
      box-shadow: 0 0 0 4px rgba(100, 116, 139, 0.16);
    }
    .status-dot.on {
      background: #22c55e;
      box-shadow: 0 0 0 4px rgba(34, 197, 94, 0.16);
    }
    .archive-section {
      display: grid;
      gap: 12px;
      padding: 14px;
      border-radius: 18px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(15, 23, 42, 0.38);
    }
    .archive-section-head h4 {
      margin: 0 0 4px;
      font-size: 15px;
      color: #f8fafc;
    }
    .archive-section-head p {
      margin: 0;
      color: #8ea3c7;
      font-size: 12px;
    }
    .provider-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 280px));
      gap: 12px;
    }
    .provider-card {
      text-align: left;
      display: grid;
      gap: 6px;
      padding: 14px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(15, 23, 42, 0.52);
      color: #e2e8f0;
      cursor: pointer;
      transition: border-color 0.18s ease, background 0.18s ease, transform 0.18s ease;
    }
    .provider-card:hover {
      background: rgba(15, 23, 42, 0.72);
      border-color: rgba(148, 163, 184, 0.24);
      transform: translateY(-1px);
    }
    .provider-card.active {
      border-color: rgba(34, 197, 94, 0.4);
      background: linear-gradient(180deg, rgba(9, 52, 40, 0.62), rgba(15, 23, 42, 0.78));
      box-shadow: inset 0 0 0 1px rgba(34, 197, 94, 0.14);
    }
    .provider-card-title {
      font-size: 15px;
      font-weight: 700;
      color: #f8fafc;
    }
    .provider-card-copy {
      font-size: 12px;
      line-height: 1.45;
      color: #8ea3c7;
    }
    .db-list {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }
    .db-card {
      text-align: left;
      display: grid;
      gap: 8px;
      padding: 14px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      background: rgba(15, 23, 42, 0.52);
      color: #e2e8f0;
      cursor: pointer;
      transition: border-color 0.18s ease, background 0.18s ease;
    }
    .db-card.active {
      border-color: rgba(56, 189, 248, 0.42);
      background: linear-gradient(180deg, rgba(12, 74, 110, 0.52), rgba(15, 23, 42, 0.82));
      box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.14);
    }
    .db-card-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .db-card-copy {
      font-size: 12px;
      color: #8ea3c7;
    }
    .db-badge {
      padding: 4px 8px;
      border-radius: 999px;
      background: rgba(100, 116, 139, 0.18);
      color: #cbd5e1;
      font-size: 11px;
      font-weight: 700;
    }
    .db-badge.on {
      background: rgba(34, 197, 94, 0.16);
      color: #bbf7d0;
    }
    .archive-toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 12px 14px;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.12);
      background: rgba(15, 23, 42, 0.48);
      color: #e2e8f0;
      font-size: 14px;
      font-weight: 600;
    }
    .toggle-btn {
      width: 54px;
      height: 32px;
      border: 0;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.35);
      padding: 3px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      transition: background 0.18s ease;
    }
    .toggle-btn span {
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background: #fff;
      transform: translateX(0);
      transition: transform 0.18s ease;
      box-shadow: 0 4px 10px rgba(15, 23, 42, 0.22);
    }
    .toggle-btn.on {
      background: linear-gradient(90deg, #22c55e, #0ea5e9);
    }
    .toggle-btn.on span {
      transform: translateX(22px);
    }
    .archive-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }
    .field {
      display: grid;
      gap: 8px;
      margin: 0;
    }
    .field span {
      color: #8ea3c7;
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    .field input {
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
    .field input:focus {
      border-color: rgba(255, 255, 255, 0.95);
      box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.14);
    }
    .archive-help {
      display: grid;
      gap: 6px;
      color: #94a3b8;
      font-size: 12px;
    }
    .archive-help code {
      color: #f8fafc;
      background: rgba(15, 23, 42, 0.72);
      padding: 2px 6px;
      border-radius: 6px;
    }
    .archive-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .archive-actions-start {
      justify-content: flex-start;
    }
    .danger-light {
      background: rgba(127, 29, 29, 0.18);
      border: 1px solid rgba(248, 113, 113, 0.28);
      color: #fecaca;
    }
    .empty-box {
      padding: 14px;
      border-radius: 14px;
      border: 1px dashed rgba(148, 163, 184, 0.2);
      color: #94a3b8;
      font-size: 13px;
    }
    @media (max-width: 720px) {
      .archive-head,
      .archive-toggle {
        align-items: flex-start;
        flex-direction: column;
      }
      .archive-actions {
        justify-content: stretch;
        flex-direction: column;
      }
      .archive-actions button,
      .close-btn {
        width: 100%;
      }
    }
  `],
})
export class HistoryArchiveSettingsComponent implements OnChanges {
  @Input() open = false;
  @Output() readonly close = new EventEmitter<void>();

  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);

  readonly archiveEntries = signal<ArchiveDbEntry[]>([]);
  readonly selectedDbIndex = signal(0);
  readonly newDbProvider = signal<ArchiveProvider>('mysql');

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open']?.currentValue && this.auth.canAdmin()) {
      void this.loadHistoryArchiveSettings();
    }
  }

  hasEnabledDb(): boolean {
    return this.archiveEntries().some((entry) => !!entry.enabled);
  }

  selectedEntry(): ArchiveDbEntry | null {
    const items = this.archiveEntries();
    const index = this.selectedDbIndex();
    return items[index] || null;
  }

  selectDb(index: number): void {
    this.selectedDbIndex.set(index);
  }

  addNewDb(): void {
    const next: ArchiveDbEntry = {
      enabled: false,
      provider: this.newDbProvider(),
      host: '',
      port: 3306,
      user: '',
      password: '',
      database: '',
      table: 'production_samples_archive',
      sqlite_retention_days: 7,
      batch_size: 500,
      archive_interval_ms: 60000,
    };
    this.archiveEntries.update((items) => [...items, next]);
    this.selectedDbIndex.set(this.archiveEntries().length - 1);
  }

  removeSelectedDb(): void {
    const index = this.selectedDbIndex();
    this.archiveEntries.update((items) => items.filter((_, itemIndex) => itemIndex !== index));
    this.selectedDbIndex.set(Math.max(0, index - 1));
  }

  patchSelected(patch: Partial<ArchiveDbEntry>): void {
    const index = this.selectedDbIndex();
    this.archiveEntries.update((items) =>
      items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
    );
  }

  async saveHistoryArchiveSettings(): Promise<void> {
    const entries = this.archiveEntries().map((item) => this.normalizeEntry(item));
    const duplicate = this.findDuplicate(entries);
    if (duplicate) {
      this.toast.error(`DB duplicato: ${duplicate.provider.toUpperCase()} ${duplicate.host}:${duplicate.port}`);
      return;
    }

    try {
      const config = await this.api.getConfig();
      const payload = entries.map((item) => ({
        enabled: item.enabled,
        provider: item.provider,
        host: item.host || null,
        port: item.port,
        user: item.user || null,
        password: item.password || null,
        database: item.database || null,
        table: item.table,
        sqlite_retention_days: item.sqlite_retention_days,
        batch_size: item.batch_size,
        archive_interval_ms: item.archive_interval_ms,
      }));
      config.history_archives = payload;
      config.history_archive = payload.find((item) => item.enabled) || {
        enabled: false,
        provider: 'mysql',
        host: null,
        port: 3306,
        user: null,
        password: null,
        database: null,
        table: 'production_samples_archive',
        sqlite_retention_days: 7,
        batch_size: 500,
        archive_interval_ms: 60000,
      };
      await this.api.saveConfig(config);
      this.toast.success('Configurazione DB archivio salvata');
      this.close.emit();
    } catch (error: any) {
      this.toast.error(this.readError(error, 'Errore nel salvataggio configurazione DB archivio'));
    }
  }

  normalizePort(value: unknown): number {
    return Math.max(1, Number(value) || 3306);
  }

  normalizeRetentionDays(value: unknown): number {
    return Math.max(1, Number(value) || 7);
  }

  normalizeBatchSize(value: unknown): number {
    return Math.max(100, Math.min(5000, Number(value) || 500));
  }

  normalizeArchiveIntervalMs(value: unknown): number {
    return Math.max(1000, Number(value) || 60000);
  }

  private async loadHistoryArchiveSettings(): Promise<void> {
    try {
      const config = await this.api.getConfig();
      const source = (config.history_archives?.length ? config.history_archives : (config.history_archive ? [config.history_archive] : []))
        .map((item) => this.normalizeEntry({
          enabled: !!item.enabled,
          provider: 'mysql',
          host: String(item.host || ''),
          port: this.normalizePort(item.port),
          user: String(item.user || ''),
          password: String(item.password || ''),
          database: String(item.database || ''),
          table: String(item.table || 'production_samples_archive'),
          sqlite_retention_days: this.normalizeRetentionDays(item.sqlite_retention_days),
          batch_size: this.normalizeBatchSize(item.batch_size),
          archive_interval_ms: this.normalizeArchiveIntervalMs(item.archive_interval_ms),
        }));
      this.archiveEntries.set(source);
      this.selectedDbIndex.set(0);
    } catch (error: any) {
      this.toast.error(this.readError(error, 'Errore nel caricamento configurazione DB archivio'));
    }
  }

  private normalizeEntry(entry: ArchiveDbEntry): ArchiveDbEntry {
    return {
      enabled: !!entry.enabled,
      provider: entry.provider === 'mysql' ? 'mysql' : 'mysql',
      host: String(entry.host || '').trim(),
      port: this.normalizePort(entry.port),
      user: String(entry.user || '').trim(),
      password: String(entry.password || ''),
      database: String(entry.database || '').trim(),
      table: String(entry.table || 'production_samples_archive').trim() || 'production_samples_archive',
      sqlite_retention_days: this.normalizeRetentionDays(entry.sqlite_retention_days),
      batch_size: this.normalizeBatchSize(entry.batch_size),
      archive_interval_ms: this.normalizeArchiveIntervalMs(entry.archive_interval_ms),
    };
  }

  private findDuplicate(entries: ArchiveDbEntry[]): ArchiveDbEntry | null {
    const seen = new Set<string>();
    for (const entry of entries) {
      const key = `${entry.provider}|${entry.host.toLowerCase()}|${entry.port}`;
      if (seen.has(key)) {
        return entry;
      }
      seen.add(key);
    }
    return null;
  }

  private readError(error: unknown, fallback: string): string {
    return ((error as { error?: { detail?: string } })?.error?.detail) || (error instanceof Error ? error.message : fallback);
  }
}
