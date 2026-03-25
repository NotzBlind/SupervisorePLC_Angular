import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from './core/auth.service';
import { ToastService } from './core/toast.service';
import { APP_ICONS } from './app-icons';

@Component({
  selector: 'app-login-modal',
  standalone: true,
  imports: [NgIf, FormsModule],
  templateUrl: './login-modal.component.html',
  styleUrl: './login-modal.component.css'
})
export class LoginModalComponent {
  readonly icons = APP_ICONS;
  @Input({ required: true }) open = false;
  @Output() closed = new EventEmitter<void>();
  @Output() loggedIn = new EventEmitter<void>();

  readonly loginError = signal('');
  readonly loginLoading = signal(false);
  readonly sessionConflictOpen = signal(false);
  readonly passwordVisible = signal(false);

  username = '';
  password = '';

  constructor(
    private readonly auth: AuthService,
    private readonly toast: ToastService,
    private readonly router: Router,
  ) {}

  close(): void {
    this.loginError.set('');
    this.loginLoading.set(false);
    this.sessionConflictOpen.set(false);
    this.passwordVisible.set(false);
    this.password = '';
    this.closed.emit();
  }

  async login(): Promise<void> {
    await this.performLogin(false);
  }

  async confirmForceLogin(): Promise<void> {
    await this.performLogin(true);
  }

  cancelForceLogin(): void {
    this.sessionConflictOpen.set(false);
    this.loginError.set('');
    this.close();
    void this.router.navigateByUrl('/');
  }

  togglePasswordVisibility(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.passwordVisible.update((value) => !value);
  }

  private async performLogin(forceDisconnect: boolean): Promise<void> {
    this.loginError.set('');
    this.loginLoading.set(true);

    try {
      await this.auth.login(this.username, this.password, forceDisconnect);
      this.sessionConflictOpen.set(false);
      this.toast.success('Login effettuato');
      this.loggedIn.emit();
      this.close();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Login non riuscito';
      if (message === 'Sessione attiva in un altro dispositivo') {
        this.loginError.set('');
        this.sessionConflictOpen.set(true);
        const active = document.activeElement as HTMLElement | null;
        active?.blur?.();
        return;
      }
      this.sessionConflictOpen.set(false);
      this.loginError.set(message);
    } finally {
      this.loginLoading.set(false);
    }
  }
}
