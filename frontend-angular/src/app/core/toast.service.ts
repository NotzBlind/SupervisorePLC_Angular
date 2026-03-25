import { Injectable, signal } from '@angular/core';

export interface ToastMessage {
  text: string;
  type: 'success' | 'error' | 'info';
  sticky?: boolean;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toast = signal<ToastMessage | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private locked = false;

  show(text: string, type: 'success' | 'error' | 'info' = 'info', duration = 2000, sticky = false) {
    if (this.locked && !sticky) {
      return;
    }

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    this.locked = sticky;
    this.toast.set({ text, type, sticky });

    this.timer = setTimeout(() => {
      this.toast.set(null);
      this.timer = null;
      this.locked = false;
    }, duration);
  }

  success(text: string, duration = 2000) {
    this.show(text, 'success', duration);
  }

  error(text: string, duration = 2000) {
    this.show(text, 'error', duration);
  }

  info(text: string, duration = 2000) {
    this.show(text, 'info', duration);
  }

  stickyError(text: string, duration = 2000) {
    this.show(text, 'error', duration, true);
  }

  clear() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.locked = false;
    this.toast.set(null);
  }
}
