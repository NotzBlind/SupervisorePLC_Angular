import { Component, HostListener, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { NgIf } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';
import { ApiService } from './core/api.service';
import { AppPreferencesService, AppTheme } from './core/app-preferences.service';
import { ChatService } from './core/chat.service';
import { CurrentShiftResponse, PreventiveAlarm } from './core/models';
import { ToastService } from './core/toast.service';
import { LoginModalComponent } from './login-modal.component';
import { APP_ICONS } from './app-icons';
import { hasStoredAuthToken } from './core/auth-token';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, NgIf, LoginModalComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent implements OnInit, OnDestroy {
  private static readonly SHIFT_REFRESH_MS = 3_600_000;
  readonly icons = APP_ICONS;
  readonly auth = inject(AuthService);
  readonly api = inject(ApiService);
  readonly prefs = inject(AppPreferencesService);
  readonly chat = inject(ChatService);
  readonly toast = inject(ToastService);
  readonly router = inject(Router);

  readonly sidebarOpen = signal(false);
  readonly loginOpen = signal(false);
  readonly showIdleBanner = signal(false);
  readonly idleCountdown = signal(60);
  readonly currentUrl = signal('/');
  readonly currentTime = signal('--:--:--');
  readonly currentDate = signal('--');
  readonly persistentPreventiveAlerts = signal<PreventiveAlarm[]>([]);
  readonly currentShift = signal<CurrentShiftResponse | null>(null);
  readonly isWidgetRoute = computed(() => {
    const url = this.currentUrl();
    return url === '/widget' || url.startsWith('/widget?') || url.startsWith('/widget/');
  });

  private idleTimerId: ReturnType<typeof setTimeout> | null = null;
  private countdownTimerId: ReturnType<typeof setInterval> | null = null;
  private logoutAt = 0;
  private idleLogoutRunning = false;
  private routerSubscription?: { unsubscribe(): void };
  private clockTimerId?: ReturnType<typeof setInterval>;
  private shiftTimerId?: ReturnType<typeof setInterval>;
  private preventiveLastKeys = new Set<string>();
  private dismissedPreventiveAlertKeys = new Set<string>();

  constructor() {
    effect(() => {
      const canUseChat = this.canUseChat();
      const isChatRoute = this.currentUrl().startsWith('/chat');

      if (!canUseChat) {
        this.chat.setOpenState(false);
        this.chat.disconnect();
        return;
      }

      if (isChatRoute) {
        this.chat.setOpenState(true);
        this.chat.connect();
        return;
      }

      this.chat.setOpenState(false);
      this.chat.connect();
    });

    effect(() => {
      const alarms = this.api.liveSnapshot()?.preventive_alarms?.active || [];
      this.handlePreventiveBrowserNotifications(alarms);
    }, { allowSignalWrites: true });
  }

  ngOnInit(): void {
    this.startClock();
    void this.refreshCurrentShift();
    this.currentUrl.set(this.router.url || '/');
    this.routerSubscription = this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.currentUrl.set(event.urlAfterRedirects || event.url || '/');
        void this.refreshCurrentShift();
      }
    });
    this.shiftTimerId = setInterval(() => {
      void this.refreshCurrentShift();
    }, AppComponent.SHIFT_REFRESH_MS);
    this.startIdleHandling();
  }

  ngOnDestroy(): void {
    this.routerSubscription?.unsubscribe();
    if (this.clockTimerId) {
      clearInterval(this.clockTimerId);
      this.clockTimerId = undefined;
    }
    if (this.shiftTimerId) {
      clearInterval(this.shiftTimerId);
      this.shiftTimerId = undefined;
    }
    this.prefs.destroy();
    this.clearIdleTimers();
  }

  @HostListener('window:mousemove')
  @HostListener('window:scroll')
  onUserActivity(): void {
    if (!this.auth.isLoggedIn()) return;
    if (this.idleLogoutRunning) return;
    this.restartIdleHandling();
  }

  @HostListener('window:click')
  @HostListener('window:keydown')
  @HostListener('window:touchstart')
  onInteractiveActivity(): void {
    this.onUserActivity();
  }

  openLogin(): void {
    this.loginOpen.set(true);
  }

  openChat(): void {
    this.chat.openChat();
    this.sidebarOpen.set(false);
  }

  openPreventivePage(): void {
    this.sidebarOpen.set(false);
    void this.router.navigate(['/preventive']);
  }

  openSettingsPage(): void {
    this.sidebarOpen.set(false);
    void this.router.navigate(['/settings']);
  }

  handleLoginSuccess(): void {
    this.restartIdleHandling();
    void this.refreshCurrentShift();
  }

  cycleTheme(): void {
    const order: AppTheme[] = ['light', 'dark', 'automatico'];
    const current = this.prefs.theme();
    const index = order.indexOf(current);
    const next = order[(index + 1) % order.length] || 'automatico';
    this.prefs.setTheme(next);
  }

  themeButtonLabel(): string {
    const theme = this.prefs.theme();
    if (theme === 'light') return 'Tema chiaro';
    if (theme === 'dark') return 'Tema scuro';
    return 'Tema automatico';
  }

  async logout(): Promise<void> {
    this.idleLogoutRunning = false;
    this.clearIdleTimers();
    this.chat.disconnect();
    await this.auth.logout('manual');
  }

  canUseChat(): boolean {
    return !this.auth.authEnabled() || this.auth.isLoggedIn() || hasStoredAuthToken();
  }

  canShowPreventiveMenu(): boolean {
    const role = String(this.auth.me()?.role || '').toLowerCase();
    if (!this.auth.authEnabled()) return true;
    return role !== 'operator' && this.auth.canOperate();
  }

  currentShiftLabel(): string {
    const shift = this.currentShift()?.shift;
    if (!shift) return 'Turno non attivo';
    return `${shift.name} · ${shift.start_time} - ${shift.end_time}`;
  }

  hasActiveShift(): boolean {
    return !!this.currentShift()?.shift;
  }

  currentShiftStatusLabel(): string {
    return this.hasActiveShift() ? 'Turno attivo' : 'Turno non attivo';
  }

  greeting(): string {
    const hour = new Date().getHours();
    if (hour < 12) return 'Buongiorno';
    if (hour < 18) return 'Buon pomeriggio';
    return 'Buonasera';
  }

  greetingName(): string {
    const name = String(this.auth.displayName() || '').trim();
    return name && name !== 'Non autenticato' ? name : 'Anonimo';
  }

  configWarningCount(): number {
    const plcStatus = this.api.liveSnapshot()?.plc_status || {};
    return Object.values(plcStatus).filter((status) => !!status?.warning).length;
  }

  hasConfigWarnings(): boolean {
    return this.configWarningCount() > 0;
  }

  private startIdleHandling(): void {
    setTimeout(() => this.restartIdleHandling(), 300);
  }

  private restartIdleHandling(): void {
    if (this.idleLogoutRunning) return;

    this.clearIdleTimers();
    this.showIdleBanner.set(false);
    this.idleCountdown.set(60);

    if (!this.auth.isLoggedIn()) return;

    const idleMinutes = Number(this.auth.me()?.idle_timeout_minutes ?? 0);
    if (!idleMinutes || idleMinutes <= 0) return;

    const totalMs = idleMinutes * 60 * 1000;
    const warningMs = 60 * 1000;

    this.logoutAt = Date.now() + totalMs;

    if (totalMs <= warningMs) {
      this.startCountdown();
      return;
    }

    const warningDelay = totalMs - warningMs;

    this.idleTimerId = setTimeout(() => {
      this.startCountdown();
    }, warningDelay);
  }

  private startCountdown(): void {
    if (this.idleLogoutRunning) return;

    this.showIdleBanner.set(true);
    this.updateCountdown();

    if (this.countdownTimerId) {
      clearInterval(this.countdownTimerId);
    }

    this.countdownTimerId = setInterval(() => {
      const remainingMs = this.logoutAt - Date.now();
      const remainingSec = Math.max(Math.ceil(remainingMs / 1000), 0);

      this.idleCountdown.set(remainingSec);

      if (remainingSec <= 0) {
        this.showIdleBanner.set(false);
        this.idleCountdown.set(0);
        this.clearIdleTimers();
        void this.autoLogout();
      }
    }, 1000);
  }

  private updateCountdown(): void {
    const remainingSec = Math.max(Math.ceil((this.logoutAt - Date.now()) / 1000), 0);
    this.idleCountdown.set(remainingSec);
  }

  private async autoLogout(): Promise<void> {
    if (this.idleLogoutRunning) return;
    this.idleLogoutRunning = true;

    this.showIdleBanner.set(false);
    this.idleCountdown.set(0);
    this.clearIdleTimers();

    try {
      this.chat.disconnect();
      await this.auth.logout('idle');
      await this.router.navigateByUrl('/');
      window.location.reload();
    } finally {
      this.idleLogoutRunning = false;
    }
  }

  private handlePreventiveBrowserNotifications(alarms: PreventiveAlarm[]): void {
    const currentKeys = new Set<string>();
    const pendingItems: PreventiveAlarm[] = [];

    for (const item of alarms) {
      const key = this.preventiveAlertKey(item);
      if (!key) continue;
      currentKeys.add(key);
      if (!this.preventiveLastKeys.has(key)) {
        pendingItems.push(item);
      }
    }

    this.syncPersistentPreventiveAlerts(alarms, currentKeys);
    this.preventiveLastKeys = currentKeys;

    if (!pendingItems.length) return;

    if (!this.prefs.canShowBrowserNotifications()) return;

    this.showPreventiveNotification(pendingItems);
  }

  dismissPersistentAlerts(): void {
    for (const item of this.persistentPreventiveAlerts()) {
      const key = this.preventiveAlertKey(item);
      if (key) {
        this.dismissedPreventiveAlertKeys.add(key);
      }
    }
    this.persistentPreventiveAlerts.set([]);
  }

  preventiveBannerState(): 'prealarm' | 'alarm' {
    return this.persistentPreventiveAlerts().some((item) => item.state !== 'prealarm') ? 'alarm' : 'prealarm';
  }

  preventiveBannerTitle(): string {
    const items = this.persistentPreventiveAlerts();
    if (!items.length) return '';

    const alarms = items.filter((item) => item.state !== 'prealarm').length;
    const prealarms = items.length - alarms;

    if (alarms && prealarms) {
      return `${alarms} allarmi e ${prealarms} preallarmi attivi`;
    }

    if (alarms) {
      return alarms === 1 ? '1 allarme attivo' : `${alarms} allarmi attivi`;
    }

    return prealarms === 1 ? '1 preallarme attivo' : `${prealarms} preallarmi attivi`;
  }

  preventiveBannerDetail(): string {
    const titles = this.persistentPreventiveAlerts()
      .map((item) => this.preventiveAlertTitle(item))
      .filter(Boolean);

    if (titles.length <= 3) {
      return titles.join(' | ');
    }

    return `${titles.slice(0, 3).join(' | ')} | +${titles.length - 3} altri`;
  }

  preventiveAlertTitle(item: PreventiveAlarm): string {
    const plcId = String(item.plc_id || '').trim();
    const alarmId = String(item.alarm_id || item.id || '').trim();
    return [plcId, alarmId].filter(Boolean).join(' - ') || 'Evento preventiva';
  }

  private syncPersistentPreventiveAlerts(alarms: PreventiveAlarm[], currentKeys: Set<string>): void {
    for (const key of Array.from(this.dismissedPreventiveAlertKeys)) {
      if (!currentKeys.has(key)) {
        this.dismissedPreventiveAlertKeys.delete(key);
      }
    }

    const visible = alarms.filter((item) => {
      const key = this.preventiveAlertKey(item);
      return !!key && !this.dismissedPreventiveAlertKeys.has(key);
    });
    this.persistentPreventiveAlerts.set(visible);
  }

  private preventiveAlertKey(item: PreventiveAlarm): string {
    const state = String(item.state || 'alarm').trim() || 'alarm';
    const plcId = String(item.plc_id || '').trim();
    const alarmId = String(item.alarm_id || item.id || '').trim();
    if (!plcId || !alarmId) return '';
    return `${state}:${plcId}:${alarmId}`;
  }

  private showPreventiveNotification(items: PreventiveAlarm[]): void {
    if (!items.length) return;

    try {
      const alarms = items.filter((item) => item.state !== 'prealarm').length;
      const prealarms = items.length - alarms;
      const title = alarms
        ? (prealarms ? `${alarms} allarmi e ${prealarms} preallarmi` : `${alarms} allarmi`)
        : `${prealarms} preallarmi`;
      const body = items
        .slice(0, 4)
        .map((item) => this.preventiveAlertTitle(item))
        .join('\n');

      const notification = new Notification(title, {
        body: items.length > 4 ? `${body}\n+${items.length - 4} altri` : body,
        tag: 'preventive-live-batch',
      });

      notification.onclick = () => {
        window.focus();
        void this.router.navigate(['/preventive']);
        notification.close();
      };
    } catch {
      // ignore notification errors
    }
  }

  private clearIdleTimers(): void {
    if (this.idleTimerId) {
      clearTimeout(this.idleTimerId);
      this.idleTimerId = null;
    }

    if (this.countdownTimerId) {
      clearInterval(this.countdownTimerId);
      this.countdownTimerId = null;
    }

    this.showIdleBanner.set(false);
  }

  private startClock(): void {
    const update = () => {
      const now = new Date();
      this.currentTime.set(
        now.toLocaleTimeString('it-IT', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      );
      this.currentDate.set(
        now.toLocaleDateString('it-IT', {
          weekday: 'long',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        }),
      );
    };

    update();
    this.clockTimerId = setInterval(update, 1000);
  }

  private async refreshCurrentShift(): Promise<void> {
    try {
      const response = await this.api.getCurrentShift();
      this.currentShift.set(response);
    } catch {
      this.currentShift.set(null);
    }
  }
}
