import { Component, inject, signal } from '@angular/core';
import { NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { CurrentShiftResponse, ShiftRecord } from '../core/models';
import { ToastService } from '../core/toast.service';

@Component({
  standalone: true,
  imports: [NgIf, NgFor, FormsModule, PageShellComponent],
  template: `
    <app-page-shell pageTitle="Turni" pageSubtitle="Visualizzazione e modifica per admin e superadmin">
      <section class="grid two-col" *ngIf="auth.canAdmin(); else forbidden">
        <div class="card stack">
          <div class="status-box" *ngIf="currentShift() as current">
            <strong>Turno attivo:</strong>
            <span *ngIf="current.shift; else noActiveShift">
              {{ current.shift.name }} · {{ current.shift.start_time }} - {{ current.shift.end_time }}
            </span>
            <ng-template #noActiveShift>Nessun turno attivo</ng-template>
          </div>

          <div class="toolbar wrap">
            <div>
              <h3 style="margin:0">Turni configurati</h3>
              <div class="small">Elenco turni con fascia oraria e giorni attivi. Ora sistema: {{ currentShiftNow() || '-' }}</div>
            </div>
            <span class="status-box">Totale: <strong>{{ shifts().length }}</strong></span>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Inizio</th>
                  <th>Fine</th>
                  <th>Giorni</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let shift of shifts()">
                  <td><strong>{{ shift.name }}</strong></td>
                  <td class="mono">{{ shift.start_time }}</td>
                  <td class="mono">{{ shift.end_time }}</td>
                  <td>{{ shiftDaysLabel(shift.days_mask) }}</td>
                  <td>
                    <div class="actions compact-actions">
                      <button (click)="edit(shift)">Modifica</button>
                      <button (click)="remove(shift.id)">Elimina</button>
                    </div>
                  </td>
                </tr>
                <tr *ngIf="!shifts().length">
                  <td colspan="5" class="center small">Nessun turno configurato</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <div class="card stack" *ngIf="auth.canAdmin(); else readonlyNotice">
          <div class="toolbar wrap">
            <div>
              <h3 style="margin:0">{{ form.id ? 'Aggiorna turno' : 'Nuovo turno' }}</h3>
              <div class="small">Configura nome, orari e giorni attivi del turno.</div>
            </div>
            <span class="status-box" *ngIf="form.id">ID: <strong>{{ form.id }}</strong></span>
          </div>

          <div class="grid form-grid">
            <div>
              <label>Nome</label>
              <input [(ngModel)]="form.name" placeholder="Es. 1° turno" />
            </div>
            <div>
              <label>Giorni attivi</label>
              <div class="days-grid">
                <label class="day-chip" *ngFor="let day of weekDays">
                  <input
                    type="checkbox"
                    [checked]="hasDay(day.bit)"
                    (change)="toggleDay(day.bit, $any($event.target).checked)"
                  />
                  <span>{{ day.label }}</span>
                </label>
              </div>
            </div>
          </div>

          <div class="grid time-grid">
            <div>
              <label>Inizio</label>
              <input [(ngModel)]="form.start_time" type="time" />
            </div>
            <div>
              <label>Fine</label>
              <input [(ngModel)]="form.end_time" type="time" />
            </div>
          </div>

          <div class="hint-box">
            <strong>Anteprima giorni</strong>
            <div class="small">{{ shiftDaysLabel(form.days_mask) }}</div>
            <div class="small">Il days mask viene calcolato automaticamente dai giorni selezionati.</div>
          </div>

          <div class="actions">
            <button (click)="resetForm()">Nuovo</button>
            <button class="primary" (click)="save()">Salva</button>
          </div>
        </div>
        <ng-template #readonlyNotice>
          <div class="card stack">
            <h3>Permessi</h3>
            <div class="small">Accesso in sola lettura.</div>
          </div>
        </ng-template>
      </section>
      <ng-template #forbidden><section class="card">Accesso consentito ad admin e superadmin.</section></ng-template>
    </app-page-shell>
  `,
  styles: [`
    .form-grid,
    .time-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .hint-box {
      border: 1px solid var(--border);
      border-radius: 16px;
      background: rgba(255,255,255,.03);
      padding: 12px 14px;
    }

    .hint-box strong {
      display: block;
      margin-bottom: 6px;
    }

    .compact-actions {
      margin-top: 0;
      justify-content: flex-start;
      gap: 8px;
    }

    .compact-actions button {
      padding: 8px 12px;
    }

    .days-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    .day-chip {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin: 0;
      padding: 8px 12px;
      border: 1px solid var(--border);
      border-radius: 999px;
      background: rgba(255,255,255,.03);
      color: var(--text);
      cursor: pointer;
    }

    .day-chip input {
      width: 16px;
      height: 16px;
      margin: 0;
      flex: 0 0 auto;
    }

    .day-chip span {
      line-height: 1;
      font-weight: 600;
    }

    @media (max-width: 780px) {
      .form-grid,
      .time-grid {
        grid-template-columns: 1fr;
      }
    }
  `],
})
export class ShiftsPageComponent {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);
  readonly shifts = signal<ShiftRecord[]>([]);
  readonly currentShift = signal<CurrentShiftResponse | null>(null);
  readonly weekDays = [
    { bit: 1, label: 'Lun' },
    { bit: 2, label: 'Mar' },
    { bit: 4, label: 'Mer' },
    { bit: 8, label: 'Gio' },
    { bit: 16, label: 'Ven' },
    { bit: 32, label: 'Sab' },
    { bit: 64, label: 'Dom' },
  ] as const;
  form: Partial<ShiftRecord> = { name: '', start_time: '08:00', end_time: '16:00', days_mask: 62 };
  constructor() { void this.load(); }
  async load(): Promise<void> {
    try {
      const [shiftsResponse, currentResponse] = await Promise.all([
        this.api.getShifts(),
        this.api.getCurrentShift(),
      ]);
      this.shifts.set(shiftsResponse.shifts || []);
      this.currentShift.set(currentResponse);
    } catch (error) { this.fail(error); }
  }
  edit(shift: ShiftRecord): void { this.form = { ...shift }; }
  resetForm(): void { this.form = { name: '', start_time: '08:00', end_time: '16:00', days_mask: 62 }; }
  async save(): Promise<void> { try { if (this.form.id) await this.api.updateShift(this.form.id, this.form); else await this.api.createShift(this.form); this.toast.success('Turno salvato'); this.resetForm(); await this.load(); } catch (error) { this.fail(error); } }
  async remove(id: number): Promise<void> { try { await this.api.deleteShift(id); this.toast.success('Turno eliminato'); await this.load(); } catch (error) { this.fail(error); } }
  currentShiftNow(): string {
    const value = String(this.currentShift()?.now || '').trim();
    return value || '';
  }
  hasDay(bit: number): boolean {
    const mask = Number(this.form.days_mask || 0);
    return (mask & bit) !== 0;
  }
  toggleDay(bit: number, checked: boolean): void {
    const current = Number(this.form.days_mask || 0);
    const next = checked ? (current | bit) : (current & ~bit);
    this.form = { ...this.form, days_mask: next };
  }
  shiftDaysLabel(mask: number | string | undefined): string {
    const days = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
    const value = Number(mask);
    if (!Number.isFinite(value) || value <= 0) return 'Nessun giorno selezionato';
    const active = days.filter((_, index) => (value & (1 << index)) !== 0);
    return active.length ? active.join(' · ') : 'Nessun giorno selezionato';
  }
  private fail(error: unknown): void { this.toast.error(((error as { error?: { detail?: string } })?.error?.detail) || (error instanceof Error ? error.message : 'Errore')); }
}
