import { Component, computed, inject, signal } from '@angular/core';
import { NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { AppPreferencesService } from '../core/app-preferences.service';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';

@Component({
  standalone: true,
  imports: [NgFor, NgIf, FormsModule, PageShellComponent],
  template: `
    <app-page-shell
      pageTitle="Impostazioni"
      pageSubtitle="Preferenze notifiche browser e modalita debug"
    >
      <section class="card stack">
        <div class="section-head">
          <div>
            <h3>Notifiche browser</h3>
            <p>Avvisi desktop preventiva.</p>
          </div>
          <button
            type="button"
            class="notify-toggle"
            [class.on]="prefs.browserNotificationsEnabled()"
            [attr.aria-pressed]="prefs.browserNotificationsEnabled()"
            (click)="toggleBrowserNotifications()"
            aria-label="Attiva o disattiva notifiche"
            title="Notifiche browser"
          >
            <span></span>
          </button>
        </div>

        <div class="small status-line">
          Stato: {{ prefs.notificationStatusLabel() }}
        </div>

        <div class="small" *ngIf="prefs.notificationPermission() === 'denied'">
          Il browser ha bloccato le notifiche. Per riattivarle serve consentirle dalle impostazioni del browser.
        </div>
      </section>

      <section class="card stack" *ngIf="auth.canAdmin()">
        <div class="section-head">
          <div>
            <h3>Modalita debug</h3>
            <p>Usa un PLC reale come sorgente per simulare gli altri PLC configurati.</p>
          </div>
          <button
            type="button"
            class="notify-toggle"
            [class.on]="debugEnabled()"
            [attr.aria-pressed]="debugEnabled()"
            (click)="toggleDebugMode()"
            aria-label="Attiva o disattiva modalita debug"
            title="Modalita debug"
          >
            <span></span>
          </button>
        </div>

        <div class="small status-line">
          Stato: {{ debugEnabled() ? 'Attiva' : 'Disattiva' }}
        </div>

        <label class="field" *ngIf="debugPlcIds().length > 0">
          <span class="small label">PLC reale sorgente</span>
          <select
            class="debug-select"
            [value]="debugSourcePlcId()"
            [disabled]="debugEnabled() || !debugSelectablePlcIds().length"
            (change)="changeDebugSource(($any($event.target).value || '').trim())"
          >
            <option *ngFor="let plcId of debugSelectablePlcIds()" [value]="plcId">{{ plcId }}</option>
          </select>
        </label>

        <div class="small" *ngIf="debugPlcIds().length === 0">
          Nessun PLC configurato. Configura almeno un PLC per usare la modalita debug.
        </div>

        <div class="small" *ngIf="debugPlcIds().length > 0 && !debugSelectablePlcIds().length">
          Nessun PLC reale online disponibile come sorgente debug.
        </div>

        <div class="small" *ngIf="debugEnabled()">
          Per cambiare il PLC sorgente, disattiva prima la modalita debug.
        </div>

        <div class="small">
          Quando e attiva, il backend legge solo il PLC sorgente selezionato e replica i suoi valori sugli altri PLC in base alla stessa DM.
        </div>
      </section>

      <section class="card stack" *ngIf="auth.canAdmin()">
        <div class="section-head">
          <div>
            <h3>Intervalli runtime</h3>
            <p>Configura la frequenza live del supervisore e il campionamento dello storico.</p>
          </div>
        </div>

        <div class="runtime-grid">
          <label class="field">
            <span class="small label">Live refresh (ms)</span>
            <input class="debug-select" type="number" min="100" step="100" [(ngModel)]="livePollIntervalMs" />
          </label>

          <label class="field">
            <span class="small label">Storico sample (ms)</span>
            <input class="debug-select" type="number" min="1000" step="1000" [(ngModel)]="productionSampleIntervalMs" />
          </label>
        </div>

        <div class="actions">
          <button type="button" (click)="saveRuntimeSettings()">Salva intervalli</button>
        </div>

        <div class="small">
          Valori consigliati: live <strong>1000 ms</strong> e storico <strong>10000 ms</strong>.
        </div>
      </section>
    </app-page-shell>
  `,
  styles: [`
    .card {
      background: var(--panel-soft);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 16px;
      box-shadow: 0 14px 28px rgba(15, 23, 42, 0.14);
    }

    .stack {
      display: grid;
      gap: 12px;
      margin-bottom: 14px;
    }

    .field {
      display: grid;
      gap: 6px;
      margin: 0;
    }

    .label {
      display: block;
    }

    .section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }

    h3 {
      margin: 0 0 4px;
      font-size: 16px;
      color: var(--text-main);
    }

    p {
      margin: 0;
      color: var(--text-soft);
      font-size: 12px;
    }

    .notify-toggle {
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

    .notify-toggle span {
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background: #fff;
      transform: translateX(0);
      transition: transform 0.18s ease;
      box-shadow: 0 4px 10px rgba(15, 23, 42, 0.22);
    }

    .notify-toggle.on {
      background: linear-gradient(90deg, #22c55e, #0ea5e9);
    }

    .notify-toggle.on span {
      transform: translateX(22px);
    }

    .status-line {
      color: var(--text-main);
      font-size: 12px;
    }

    .small {
      color: var(--text-soft);
      font-size: 12px;
    }

    .debug-select {
      width: 100%;
      min-height: 40px;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--panel);
      color: var(--text-main);
      padding: 0 12px;
      font: inherit;
      outline: none;
      transition: border-color 0.18s ease, box-shadow 0.18s ease;
    }

    .debug-select:focus {
      border-color: rgba(255, 255, 255, 0.95);
      box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.18);
    }

    .runtime-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }

    @media (max-width: 700px) {
      .section-head {
        align-items: flex-start;
      }
    }

    @media (max-width: 430px) {
      .card {
        padding: 14px;
        border-radius: 14px;
      }

      .stack {
        gap: 10px;
        margin-bottom: 12px;
      }

      .section-head {
        gap: 12px;
      }

      h3 {
        font-size: 15px;
      }

      p,
      .small,
      .status-line {
        font-size: 11px;
      }

      .notify-toggle {
        width: 50px;
        height: 30px;
      }

      .notify-toggle span {
        width: 24px;
        height: 24px;
      }

      .notify-toggle.on span {
        transform: translateX(20px);
      }

      .debug-select {
        min-height: 38px;
        padding: 0 10px;
      }
    }
  `],
})
export class SettingsPageComponent {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly prefs = inject(AppPreferencesService);
  readonly toast = inject(ToastService);
  readonly debugEnabled = signal(false);
  readonly debugSourcePlcId = signal('');
  readonly debugPlcIds = signal<string[]>([]);
  readonly livePollIntervalMs = signal(1000);
  readonly productionSampleIntervalMs = signal(10000);
  readonly debugSelectablePlcIds = computed(() => {
    const configuredIds = this.debugPlcIds();
    const plcStatus = this.api.liveSnapshot()?.plc_status || {};
    return configuredIds.filter((plcId) => {
      const status = plcStatus[plcId];
      return !!status?.ok && !status?.debug_source_plc_id;
    });
  });

  constructor() {
    if (this.auth.canAdmin()) {
      void this.loadDebugState();
    }
  }

  toggleBrowserNotifications(): void {
    this.prefs.setBrowserNotificationsEnabled(!this.prefs.browserNotificationsEnabled());
  }

  async toggleDebugMode(): Promise<void> {
    const nextValue = !this.debugEnabled();
    try {
      const config = await this.api.getConfig();
      const plcIds = this.api.plcIdsFromConfig(config);
      const selectablePlcIds = this.resolveSelectableDebugPlcIds(plcIds);
      const sourcePlcId = this.resolveDebugSourcePlcId(selectablePlcIds, config.debug?.source_plc_id);

      if (nextValue && !sourcePlcId) {
        this.toast.error('Nessun PLC reale online disponibile per attivare la modalita debug');
        return;
      }

      config.debug = {
        ...(config.debug || { enabled: false }),
        enabled: nextValue,
        source_plc_id: sourcePlcId,
      };
      await this.api.saveConfig(config);
      this.debugPlcIds.set(plcIds);
      this.debugSourcePlcId.set(sourcePlcId);
      this.debugEnabled.set(nextValue);
      this.toast.success(`Modalita debug ${nextValue ? 'attivata' : 'disattivata'}`);
    } catch (error: any) {
      this.toast.error(this.readError(error, 'Errore nel salvataggio modalita debug'));
    }
  }

  async changeDebugSource(sourcePlcId: string): Promise<void> {
    const plcId = sourcePlcId.trim();
    if (this.debugEnabled()) return;
    if (!plcId || plcId === this.debugSourcePlcId()) return;
    if (!this.debugSelectablePlcIds().includes(plcId)) {
      this.toast.error('Puoi selezionare solo PLC reali attualmente online');
      return;
    }

    try {
      const config = await this.api.getConfig();
      config.debug = {
        ...(config.debug || { enabled: false }),
        enabled: !!config.debug?.enabled,
        source_plc_id: plcId,
      };
      await this.api.saveConfig(config);
      this.debugSourcePlcId.set(plcId);
      this.toast.success(`PLC debug sorgente impostato su ${plcId}`);
    } catch (error: any) {
      this.toast.error(this.readError(error, 'Errore nel salvataggio PLC debug'));
    }
  }

  async saveRuntimeSettings(): Promise<void> {
    const liveMs = Math.max(100, Number(this.livePollIntervalMs()) || 1000);
    const sampleMs = Math.max(1000, Number(this.productionSampleIntervalMs()) || 10000);
    try {
      const config = await this.api.getConfig();
      config.runtime = {
        live_poll_interval_ms: liveMs,
        production_sample_interval_ms: sampleMs,
      };
      await this.api.saveConfig(config);
      this.livePollIntervalMs.set(liveMs);
      this.productionSampleIntervalMs.set(sampleMs);
      this.toast.success('Intervalli runtime salvati');
    } catch (error: any) {
      this.toast.error(this.readError(error, 'Errore nel salvataggio intervalli runtime'));
    }
  }

  private async loadDebugState(): Promise<void> {
    try {
      const config = await this.api.getConfig();
      const plcIds = this.api.plcIdsFromConfig(config);
      const selectablePlcIds = this.resolveSelectableDebugPlcIds(plcIds);
      this.debugPlcIds.set(plcIds);
      this.debugSourcePlcId.set(this.resolveDebugSourcePlcId(selectablePlcIds, config.debug?.source_plc_id));
      this.debugEnabled.set(!!config.debug?.enabled);
      this.livePollIntervalMs.set(Math.max(100, Number(config.runtime?.live_poll_interval_ms || 1000)));
      this.productionSampleIntervalMs.set(Math.max(1000, Number(config.runtime?.production_sample_interval_ms || 10000)));
    } catch {
      this.debugPlcIds.set([]);
      this.debugSourcePlcId.set('');
      this.debugEnabled.set(false);
      this.livePollIntervalMs.set(1000);
      this.productionSampleIntervalMs.set(10000);
    }
  }

  private resolveDebugSourcePlcId(plcIds: string[], selected: string | null | undefined): string {
    const cleanSelected = (selected || '').trim();
    if (cleanSelected && plcIds.includes(cleanSelected)) return cleanSelected;
    return plcIds[0] || '';
  }

  private resolveSelectableDebugPlcIds(plcIds: string[]): string[] {
    const plcStatus = this.api.liveSnapshot()?.plc_status || {};
    return plcIds.filter((plcId) => {
      const status = plcStatus[plcId];
      return !!status?.ok && !status?.debug_source_plc_id;
    });
  }

  private readError(error: unknown, fallback: string): string {
    return ((error as { error?: { detail?: string } })?.error?.detail) || (error instanceof Error ? error.message : fallback);
  }
}
