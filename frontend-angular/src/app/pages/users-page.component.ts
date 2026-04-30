import { Component, computed, inject, signal } from '@angular/core';
import { NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { MachineRecord, UserRecord } from '../core/models';
import { ToastService } from '../core/toast.service';

@Component({
  standalone: true,
  imports: [NgIf, NgFor, FormsModule, PageShellComponent],
  template: `
    <app-page-shell
      pageTitle="Gestione utenti"
      pageSubtitle="Tabella utenti come nella versione precedente e form visibile solo quando premi Nuovo o Modifica"
    >
      <section class="card stack" *ngIf="auth.canAdmin(); else forbidden">
        <div class="toolbar wrap">
          <div>
            <h3 style="margin:0">Utenti</h3>
            <div class="small">Crea, modifica, attiva o disattiva gli utenti. Il form si apre solo quando serve.</div>
          </div>
          <div class="actions wrap">
            <button (click)="load()">Ricarica</button>
            <button class="primary" (click)="openNew()">Nuovo utente</button>
          </div>
        </div>

        <div class="table-wrap">
          <table style="min-width: 860px;">
            <thead>
              <tr>
                <th>Username</th>
                <th>Ruolo</th>
                <th>Attivo</th>
                <th>Macchine</th>
                <th>Idle (min)</th>
                <th>Creato</th>
                <th>Aggiornato</th>
                <th>Azioni</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let user of users()">
                <td class="mono">{{ user.username }}</td>
                <td>{{ user.role }}</td>
                <td>
                  <span class="badge" [class.badge-ok]="!!user.is_active">{{ user.is_active ? 'Si' : 'No' }}</span>
                </td>
                <td>{{ isOperator(user) ? (machineLabels(user.assigned_machine_ids || []) || '-') : '-' }}</td>
                <td>{{ idleMinutes(user) }}</td>
                <td class="mono">{{ user.created_at || '-' }}</td>
                <td class="mono">{{ user.updated_at || '-' }}</td>
                <td>
                  <div class="actions wrap">
                    <button (click)="edit(user)">Modifica</button>
                    <button (click)="toggleActive(user)">{{ user.is_active ? 'Disattiva' : 'Attiva' }}</button>
                    <button class="danger" (click)="remove(user)">Elimina</button>
                  </div>
                </td>
              </tr>
              <tr *ngIf="!users().length">
                <td colspan="8" class="center small">Nessun utente configurato</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card stack" *ngIf="auth.canAdmin() && formOpen()" style="margin-top:1rem">
        <div class="toolbar wrap">
          <div>
            <h3 style="margin:0">{{ editingUsername() ? 'Modifica utente' : 'Nuovo utente' }}</h3>
            <div class="small">{{ editingUsername() ? ('Modifica: ' + editingUsername()) : 'Compila i campi e salva il nuovo utente' }}</div>
          </div>
          <div class="actions wrap">
            <button (click)="closeForm()">Chiudi</button>
          </div>
        </div>

        <div class="form-grid">
          <div>
            <label>Username</label>
            <input [(ngModel)]="form.username" [disabled]="!!editingUsername()" placeholder="es: mario" />
          </div>
          <div>
            <label>Password {{ editingUsername() ? '(lascia vuoto per non cambiare)' : '' }}</label>
            <input [(ngModel)]="form.password" type="password" placeholder="password" />
          </div>
          <div>
            <label>Ruolo</label>
            <select [(ngModel)]="form.role" (ngModelChange)="onRoleChange($event)">
              <option value="viewer">viewer</option>
              <option value="operator">operator</option>
              <option value="maintenance">maintenance</option>
              <option value="admin">admin</option>
              <option *ngIf="auth.isSuperAdmin()" value="superadmin">superadmin</option>
            </select>
          </div>
          <div *ngIf="form.role === 'operator'">
            <label>Macchine associate</label>
            <div class="multi-picker">
              <button
                type="button"
                class="multi-picker-trigger"
                [class.open]="machinePickerOpen()"
                (click)="toggleMachinePicker()"
              >
                <span class="picker-placeholder" *ngIf="!form.assigned_machine_ids.length">Seleziona una o piu macchine</span>
                <span class="picker-chips" *ngIf="form.assigned_machine_ids.length">
                  <span class="picker-chip" *ngFor="let machineId of form.assigned_machine_ids">
                    {{ machineLabel(machineId) }}
                  </span>
                </span>
                <span class="picker-caret">{{ machinePickerOpen() ? '▲' : '▼' }}</span>
              </button>

              <div class="multi-picker-menu" *ngIf="machinePickerOpen()">
                <button
                  type="button"
                  class="multi-picker-option"
                  [class.selected]="isMachineAssigned(machine.id)"
                  *ngFor="let machine of machines()"
                  (click)="toggleAssignedMachine(machine.id)"
                >
                  <span class="multi-picker-check">{{ isMachineAssigned(machine.id) ? '✓' : '' }}</span>
                  <span>{{ machineLabel(machine.id) }}</span>
                </button>
              </div>
            </div>
            <div class="small">Selezionate: {{ machineLabels(form.assigned_machine_ids) || 'Nessuna' }}</div>
          </div>
          <div>
            <label>Idle timeout (min)</label>
            <input [(ngModel)]="form.idle_timeout_minutes" type="number" min="0" />
          </div>
          <div>
            <label>Stato</label>
            <select [(ngModel)]="form.is_active_num">
              <option [ngValue]="1">Attivo</option>
              <option [ngValue]="0">Disattivo</option>
            </select>
          </div>
        </div>

        <div class="actions wrap">
          <button (click)="openNew()">Nuovo</button>
          <button class="primary" (click)="save()">Salva</button>
        </div>
      </section>

      <ng-template #forbidden>
        <section class="card">Accesso consentito solo ad admin e superadmin.</section>
      </ng-template>
    </app-page-shell>
  `,
  styles: [`
    .form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
    .danger{background:#7f1d1d;color:#fff;border-color:#7f1d1d}
    .multi-picker{position:relative}
    .multi-picker-trigger{width:100%;min-height:46px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:14px;background:var(--panel-soft);color:var(--text-main);text-align:left}
    .multi-picker-trigger.open{border-color:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,.15)}
    .picker-placeholder{color:var(--text-soft)}
    .picker-chips{display:flex;flex-wrap:wrap;gap:8px;flex:1}
    .picker-chip{display:inline-flex;align-items:center;padding:6px 10px;border-radius:999px;background:rgba(14,165,233,.14);border:1px solid rgba(14,165,233,.24);color:var(--text-main);font-size:12px}
    .picker-caret{flex:0 0 auto;color:var(--text-soft);font-size:11px}
    .multi-picker-menu{position:absolute;top:calc(100% + 8px);left:0;right:0;z-index:12;display:grid;gap:6px;max-height:220px;overflow:auto;padding:10px;border:1px solid var(--border);border-radius:14px;background:var(--panel);box-shadow:0 18px 36px rgba(15,23,42,.28)}
    .multi-picker-option{width:100%;display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid transparent;border-radius:12px;background:transparent;color:var(--text-main);text-align:left}
    .multi-picker-option:hover{background:var(--panel-soft);border-color:var(--border)}
    .multi-picker-option.selected{background:rgba(34,197,94,.14);border-color:rgba(34,197,94,.3)}
    .multi-picker-check{width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;background:rgba(148,163,184,.18);font-size:12px;font-weight:700}
    .multi-picker-option.selected .multi-picker-check{background:#22c55e;color:#052e16}
    .small{font-size:12px;color:var(--text-soft)}
    @media (max-width: 800px){.form-grid{grid-template-columns:1fr}}
  `],
})
export class UsersPageComponent {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);
  readonly users = signal<UserRecord[]>([]);
  readonly machines = signal<MachineRecord[]>([]);
  readonly formOpen = signal(false);
  readonly editingUsername = signal('');
  readonly machinePickerOpen = signal(false);

  form = this.emptyForm();

  constructor() {
    void this.load();
  }

  readonly canCreateSuperadmin = computed(() => this.auth.isSuperAdmin());

  async load(): Promise<void> {
    try {
      const [usersRes, machinesRes] = await Promise.all([
        this.api.getUsers(),
        this.api.getMachines(),
      ]);
      this.users.set((usersRes.users || []).map((user) => this.normalizeUser(user)));
      this.machines.set(machinesRes.machines || []);
      this.toast.success('Utenti caricati');
    } catch (error) {
      this.fail(error);
    }
  }

  openNew(): void {
    this.editingUsername.set('');
    this.form = this.emptyForm();
    this.machinePickerOpen.set(false);
    this.formOpen.set(true);
  }

  edit(user: UserRecord): void {
    this.editingUsername.set(user.username);
    this.form = {
      username: user.username,
      password: '',
      role: this.normalizeRole(user.role),
      assigned_machine_ids: [...this.normalizeAssignedMachineIds(user)],
      is_active_num: user.is_active ? 1 : 0,
      idle_timeout_minutes: this.idleMinutes(user),
    };
    this.machinePickerOpen.set(false);
    this.formOpen.set(true);
    this.toast.info(`Modifica: ${user.username}`);
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.editingUsername.set('');
    this.machinePickerOpen.set(false);
    this.form = this.emptyForm();
  }

  idleMinutes(user: UserRecord): number {
    const v = Number(user.idle_timeout_minutes ?? 0);
    return Number.isFinite(v) ? v : 0;
  }

  async save(): Promise<void> {
    try {
      const username = this.form.username.trim();
      if (!username) throw new Error('Username obbligatorio');
      if (!this.editingUsername() && !this.form.password) throw new Error('Password obbligatoria');
      if (this.form.role === 'superadmin' && !this.auth.isSuperAdmin()) throw new Error('Solo il superadmin puo creare o modificare superadmin');

      await this.api.upsertUser({
        username,
        password: this.form.password,
        role: this.form.role,
        is_active: this.form.is_active_num,
        assigned_machine_ids: this.form.role === 'operator' ? [...this.form.assigned_machine_ids] : [],
        idle_timeout_minutes: Number(this.form.idle_timeout_minutes || 0),
      });

      this.toast.success('Utente salvato');
      const savedUsername = username;
      this.closeForm();
      await this.load();

      if (this.auth.me()?.username === savedUsername) {
        await this.auth.refreshMe();
      }
    } catch (error) {
      this.fail(error);
    }
  }

  async toggleActive(user: UserRecord): Promise<void> {
    try {
      if (user.role === 'superadmin' && !this.auth.isSuperAdmin()) {
        throw new Error('Solo il superadmin puo modificare un superadmin');
      }
      await this.api.upsertUser({
        username: user.username,
        password: '',
        role: user.role,
        is_active: user.is_active ? 0 : 1,
        assigned_machine_ids: user.role === 'operator' ? this.normalizeAssignedMachineIds(user) : [],
        idle_timeout_minutes: this.idleMinutes(user),
      });
      this.toast.success(`Aggiornato: ${user.username}`);
      this.closeForm();
      await this.load();
      if (this.auth.me()?.username === user.username) {
        await this.auth.refreshMe();
      }
    } catch (error) {
      this.fail(error);
    }
  }

  async remove(user: UserRecord): Promise<void> {
    try {
      if (user.role === 'superadmin' && !this.auth.isSuperAdmin()) {
        throw new Error('Solo il superadmin puo eliminare un superadmin');
      }
      const ok = typeof window !== 'undefined' ? window.confirm(`Eliminare definitivamente l'utente "${user.username}"?`) : true;
      if (!ok) return;
      await this.api.deleteUser(user.username);
      this.toast.success(`Eliminato: ${user.username}`);
      this.closeForm();
      await this.load();
    } catch (error) {
      this.fail(error);
    }
  }

  private emptyForm() {
    return { username: '', password: '', role: 'viewer', assigned_machine_ids: [] as string[], is_active_num: 1 as 0 | 1, idle_timeout_minutes: 0 };
  }

  onRoleChange(role: string): void {
    if (String(role || '').toLowerCase() !== 'operator') {
      this.form.assigned_machine_ids = [];
      this.machinePickerOpen.set(false);
    }
  }

  toggleMachinePicker(): void {
    this.machinePickerOpen.set(!this.machinePickerOpen());
  }

  toggleAssignedMachine(machineId: string): void {
    const cleanMachineId = String(machineId || '').trim();
    if (!cleanMachineId) return;

    const nextValues = new Set(this.form.assigned_machine_ids);
    if (nextValues.has(cleanMachineId)) {
      nextValues.delete(cleanMachineId);
    } else {
      nextValues.add(cleanMachineId);
    }
    this.form.assigned_machine_ids = [...nextValues];
  }

  isOperator(user: UserRecord): boolean {
    return this.normalizeRole(user.role) === 'operator';
  }

  isMachineAssigned(machineId: string): boolean {
    const cleanMachineId = String(machineId || '').trim();
    return this.form.assigned_machine_ids.includes(cleanMachineId);
  }

  machineLabel(machineId: string | null | undefined): string {
    const id = String(machineId || '').trim();
    if (!id) return '';
    const target = id.toLowerCase();
    const machine = this.machines().find((item) => String(item.id || '').trim().toLowerCase() === target);
    return machine ? `${machine.id}${machine.name ? ` - ${machine.name}` : ''}` : id;
  }

  machineLabels(machineIds: string[] | null | undefined): string {
    const labels = (machineIds || [])
      .map((machineId) => this.machineLabel(machineId))
      .filter((label) => !!label);
    return labels.join(', ');
  }

  private normalizeUser(user: UserRecord): UserRecord {
    const assignedMachineIds = this.normalizeAssignedMachineIds(user);
    return {
      ...user,
      role: this.normalizeRole(user.role),
      assigned_machine_ids: assignedMachineIds,
      assigned_machine_id: assignedMachineIds[0] || null,
    };
  }

  private normalizeAssignedMachineIds(user: UserRecord): string[] {
    const raw = Array.isArray(user.assigned_machine_ids) ? user.assigned_machine_ids : [user.assigned_machine_id || ''];
    const seen = new Set<string>();
    return raw
      .map((machineId) => String(machineId || '').trim())
      .filter((machineId) => {
        if (!machineId || seen.has(machineId)) return false;
        seen.add(machineId);
        return true;
      });
  }

  private normalizeRole(role: string): string {
    const allowed = ['viewer', 'operator', 'maintenance', 'admin', 'superadmin'];
    return allowed.includes((role || '').toLowerCase()) ? role.toLowerCase() : 'viewer';
  }

  private fail(error: unknown): void {
    this.toast.error(((error as { error?: { detail?: string } })?.error?.detail) || (error instanceof Error ? error.message : 'Errore'));
  }
}
