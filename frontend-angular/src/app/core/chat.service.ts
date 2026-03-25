import { Injectable, signal, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { getStoredAuthToken } from './auth-token';

export interface ChatMessage {
  id?: number;
  ts: string;
  username: string;
  role?: string;
  line_name?: string;
  message: string;
}

@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly auth = inject(AuthService);

  readonly messages = signal<ChatMessage[]>([]);
  readonly connected = signal(false);
  readonly status = signal('');
  readonly unread = signal(0);
  readonly open = signal(false);

  private socket?: WebSocket;
  private reconnectTimer?: number;

  constructor() {
    queueMicrotask(() => {
      if (this.shouldStayConnected()) {
        this.connect();
      }
    });
  }

  openChat(): void {
    this.setOpenState(true);
    this.markAllRead();
    this.connect();
  }

  closeChat(): void {
    this.setOpenState(false);
  }

  connect(): void {
    const authDisabled = this.auth.me()?.auth_enabled === false;
    const token = getStoredAuthToken();

    if (!authDisabled && !token) {
      this.status.set('Token mancante: fai logout/login o ricarica la pagina.');
      this.connected.set(false);
      return;
    }

    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    const url = `${proto}//${location.host}/ws/chat${qs}`;

    this.status.set('Connessione...');
    this.socket = new WebSocket(url);

    this.socket.onopen = () => {
      this.connected.set(true);
      this.status.set('Connesso');
    };

    this.socket.onclose = (ev) => {
      this.connected.set(false);
      const reason = ev.reason ? ` (${ev.reason})` : '';
      if (ev.code === 1008) {
        this.status.set(`Chat disconnessa.${reason}`);
        return;
      }
      this.status.set('Disconnesso');
      this.scheduleReconnect();
    };

    this.socket.onerror = () => {
      this.status.set('Errore WS');
    };

    this.socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload?.type === 'history') {
          const items = Array.isArray(payload.messages) ? payload.messages : [];
          this.messages.set(items.map((x: any) => ({
            id: this.toMessageId(x?.id),
            ts: String(x.ts || ''),
            username: String(x.username || '?'),
            role: String(x.role || ''),
            line_name: String(x.line_name || ''),
            message: String(x.message || ''),
          })));
          if (this.open()) {
            this.markAllRead();
          } else {
            this.refreshUnread();
          }
          return;
        }

        if (payload?.type === 'chat') {
          const item: ChatMessage = {
            id: this.toMessageId(payload?.id),
            ts: String(payload.ts || ''),
            username: String(payload.username || '?'),
            role: String(payload.role || ''),
            line_name: String(payload.line_name || ''),
            message: String(payload.message || ''),
          };
          this.messages.update((curr) => [...curr, item].slice(-500));
          if (this.open()) {
            this.markReadUpTo(item.id);
          } else {
            this.refreshUnread();
          }
        }
      } catch {
        // ignore invalid frame
      }
    };
  }

  disconnect(): void {
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.onmessage = null;
      this.socket.close();
      this.socket = undefined;
    }
    this.connected.set(false);
    this.status.set('');
  }

  setOpenState(isOpen: boolean): void {
    this.open.set(isOpen);
    if (isOpen) {
      this.markAllRead();
      return;
    }
    this.refreshUnread();
  }

  send(text: string): boolean {
    const clean = text.trim();
    if (!clean) return false;
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.status.set('Non connesso');
      return false;
    }
    try {
      this.socket.send(JSON.stringify({ text: clean }));
      return true;
    } catch {
      this.status.set('Invio fallito');
      return false;
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldStayConnected()) return;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => this.connect(), 1500);
  }

  private shouldStayConnected(): boolean {
    const authDisabled = this.auth.me()?.auth_enabled === false;
    const token = getStoredAuthToken();
    return authDisabled || !!token;
  }

  private currentUsername(): string {
    const fromMe = String(this.auth.me()?.username || '').trim().toLowerCase();
    if (fromMe) return fromMe;
    return this.readTokenUsername();
  }

  private storageKey(): string {
    return `chat_last_read:${this.currentUsername() || 'anon'}`;
  }

  private readLastReadId(): number {
    const raw = localStorage.getItem(this.storageKey()) || '';
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : 0;
  }

  private writeLastReadId(id: number): void {
    if (!Number.isFinite(id) || id <= 0) return;
    localStorage.setItem(this.storageKey(), String(id));
  }

  private markReadUpTo(id?: number): void {
    const target = Number(id || 0);
    if (target > this.readLastReadId()) {
      this.writeLastReadId(target);
    }
    this.unread.set(0);
  }

  private markAllRead(): void {
    const lastId = this.messages().reduce((max, item) => Math.max(max, Number(item.id || 0)), 0);
    this.markReadUpTo(lastId);
  }

  private refreshUnread(): void {
    const lastReadId = this.readLastReadId();
    const currentUser = this.currentUsername();
    const unread = this.messages().filter((item) => {
      const id = Number(item.id || 0);
      const from = String(item.username || '').trim().toLowerCase();
      return id > lastReadId && from !== currentUser;
    }).length;
    this.unread.set(unread);
  }

  private toMessageId(value: unknown): number {
    const id = Number(value);
    return Number.isFinite(id) && id > 0 ? id : 0;
  }

  private readTokenUsername(): string {
    const token = getStoredAuthToken();
    if (!token) return 'anon';
    try {
      const payload = token.split('.')[0] || '';
      const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      const json = atob(padded);
      const data = JSON.parse(json);
      return String(data?.sub || 'anon').trim().toLowerCase() || 'anon';
    } catch {
      return 'anon';
    }
  }
}
