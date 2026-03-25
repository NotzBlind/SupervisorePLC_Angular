import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { LoginResponse, MeResponse } from './models';
import { clearStoredAuthToken, readStoredAuthIdentity, setStoredAuthToken } from './auth-token';
import { ToastService } from './toast.service';

@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly me = signal<MeResponse | null>(null);
  readonly loading = signal(false);

  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private sessionInvalidationHandled = false;

  constructor(private readonly http: HttpClient) {
    void this.refreshMe();
  }

  authEnabled(): boolean {
    return this.me()?.auth_enabled !== false;
  }

  isLoggedIn(): boolean {
    return !!this.me()?.username;
  }

  canOperate(): boolean {
    return this.level() >= 1 || this.me()?.auth_enabled === false;
  }

  canSeeLogs(): boolean {
    return this.level() >= 1 || this.canAdmin();
  }

  canAdmin(): boolean {
    return this.level() >= 3 || this.me()?.auth_enabled === false;
  }

  isSuperAdmin(): boolean {
    return this.level() >= 4;
  }

  displayName(): string {
    return this.me()?.username || 'Non autenticato';
  }

  roleLabel(): string {
    return this.me()?.auth_enabled === false ? 'Auth disabilitata' : (this.me()?.role || 'guest');
  }

  statusText(): string {
    if (this.me()?.auth_enabled === false) return 'Auth disabilitata';
    return this.isLoggedIn() ? `Loggato (${this.me()?.role})` : 'Non loggato';
  }

  async refreshMe(): Promise<void> {
    this.loading.set(true);
    try {
      const response = await firstValueFrom(this.http.get<MeResponse>('/api/me'));
      this.me.set(response);
    } catch {
      const fallback = readStoredAuthIdentity();
      if (fallback && fallback.exp > Math.floor(Date.now() / 1000)) {
        this.me.set({
          auth_enabled: true,
          username: fallback.username,
          role: fallback.role,
        });
      } else {
        if (fallback) {
          clearStoredAuthToken();
        }
        this.me.set({ auth_enabled: true, username: null, role: null });
      }
    } finally {
      this.loading.set(false);
    }
  }

  async login(username: string, password: string, forceDisconnect = false): Promise<void> {
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      throw new Error('Inserisci username e password');
    }

    try {
      const response = await firstValueFrom(this.http.post<LoginResponse>('/api/login', {
        username: cleanUser,
        password,
        force_disconnect: forceDisconnect,
      }));

      this.sessionInvalidationHandled = false;
      setStoredAuthToken(response.access_token);
      this.notifyAuthTokenChanged();
      await this.refreshMe();
    } catch (error) {
      throw this.readError(error, 'Credenziali non valide');
    }
  }

  async logout(reason: 'manual' | 'idle' = 'manual'): Promise<void> {
    try {
      await firstValueFrom(this.http.post(`/api/logout?reason=${reason}`, {}));
    } catch {
      // Token scaduto o sessione gia chiusa.
    }

    clearStoredAuthToken();
    this.notifyAuthTokenChanged();
    await this.refreshMe();
  }

  handleSessionInvalidated(message = 'Sessione chiusa: e stato effettuato un login da un altro dispositivo.'): void {
    if (this.sessionInvalidationHandled) return;

    this.sessionInvalidationHandled = true;
    clearStoredAuthToken();
    this.notifyAuthTokenChanged();
    this.me.set({ auth_enabled: true, username: null, role: null });
    this.toast.stickyError(message, 10000);
    void this.router.navigateByUrl('/');
  }

  private level(): number {
    const map: Record<string, number> = { viewer: 0, operator: 1, maintenance: 2, admin: 3, superadmin: 4 };
    return map[(this.me()?.role || '').toLowerCase()] ?? -1;
  }

  private readError(error: unknown, fallback: string): Error {
    const detail = (error as { error?: { detail?: string } })?.error?.detail;
    if (detail === 'ACTIVE_SESSION_EXISTS') {
      return new Error('Sessione attiva in un altro dispositivo');
    }
    return new Error(detail || (error instanceof Error ? error.message : fallback));
  }

  private notifyAuthTokenChanged(): void {
    window.dispatchEvent(new CustomEvent('auth-token-changed'));
  }
}
