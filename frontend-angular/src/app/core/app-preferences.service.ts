import { Injectable, signal } from '@angular/core';

export type AppTheme = 'automatico' | 'dark' | 'light';

@Injectable({ providedIn: 'root' })
export class AppPreferencesService {
  readonly theme = signal<AppTheme>('automatico');
  readonly resolvedTheme = signal<'dark' | 'light'>('dark');
  readonly browserNotificationsEnabled = signal(true);
  readonly notificationPermission = signal<NotificationPermission | 'unsupported'>('unsupported');

  private mediaThemeListener?: ((event: MediaQueryListEvent) => void);
  private notificationPermissionAsked = false;

  constructor() {
    this.loadTheme();
    this.loadBrowserNotificationsEnabled();
    this.refreshNotificationPermission();
  }

  browserNotificationsSupported(): boolean {
    return typeof Notification !== 'undefined';
  }

  notificationStatusLabel(): string {
    if (!this.browserNotificationsEnabled()) return 'disattivate';

    const status = this.notificationPermission();
    if (status === 'granted') return 'abilitate';
    if (status === 'denied') return 'bloccate';
    if (status === 'default') return 'non autorizzate';
    return 'non supportate';
  }

  setTheme(value: string): void {
    const next = value === 'dark' || value === 'light' || value === 'automatico' ? value : 'automatico';
    this.theme.set(next);
    localStorage.setItem('app_theme', next);
    this.applyTheme(next);
  }

  setBrowserNotificationsEnabled(enabled: boolean): void {
    this.browserNotificationsEnabled.set(enabled);
    localStorage.setItem('browser_notifications_enabled', enabled ? '1' : '0');

    if (!enabled) {
      return;
    }

    void this.ensureNotificationPermission();
  }

  async ensureNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof Notification === 'undefined') {
      this.notificationPermission.set('unsupported');
      return 'unsupported';
    }

    this.refreshNotificationPermission();

    if (Notification.permission !== 'default') {
      return Notification.permission;
    }

    if (this.notificationPermissionAsked) {
      return this.notificationPermission();
    }

    this.notificationPermissionAsked = true;
    const permission = await Notification.requestPermission();
    this.notificationPermission.set(permission);

    if (permission === 'default') {
      this.notificationPermissionAsked = false;
    }

    return permission;
  }

  refreshNotificationPermission(): void {
    if (typeof Notification === 'undefined') {
      this.notificationPermission.set('unsupported');
      return;
    }

    this.notificationPermission.set(Notification.permission);
  }

  canShowBrowserNotifications(): boolean {
    return this.browserNotificationsEnabled() && this.notificationPermission() === 'granted';
  }

  destroy(): void {
    this.detachThemeListener();
  }

  private loadTheme(): void {
    const stored = (localStorage.getItem('app_theme') || '').trim();
    const theme = stored === 'dark' || stored === 'light' || stored === 'automatico' ? stored : 'automatico';
    this.theme.set(theme);
    this.applyTheme(theme);
  }

  private loadBrowserNotificationsEnabled(): void {
    const stored = localStorage.getItem('browser_notifications_enabled');
    this.browserNotificationsEnabled.set(stored !== '0');
  }

  private applyTheme(theme: AppTheme): void {
    this.detachThemeListener();

    if (theme === 'automatico') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      this.resolvedTheme.set(media.matches ? 'dark' : 'light');
      this.mediaThemeListener = (event: MediaQueryListEvent) => {
        this.resolvedTheme.set(event.matches ? 'dark' : 'light');
      };
      media.addEventListener('change', this.mediaThemeListener);
      return;
    }

    this.resolvedTheme.set(theme === 'light' ? 'light' : 'dark');
  }

  private detachThemeListener(): void {
    if (!this.mediaThemeListener) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.removeEventListener('change', this.mediaThemeListener);
    this.mediaThemeListener = undefined;
  }
}
