import { AfterViewChecked, Component, ElementRef, OnDestroy, ViewChild, computed, inject } from '@angular/core';
import { DatePipe, NgClass, NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { ChatService } from '../core/chat.service';
import { AuthService } from '../core/auth.service';

@Component({
  standalone: true,
  imports: [NgIf, NgFor, NgClass, FormsModule, DatePipe, PageShellComponent],
  template: `
    <app-page-shell
      pageTitle="Chat"
      pageSubtitle="Chat realtime tra utenti, come nella versione precedente"
    >
      <section class="card stack">
        <div class="toolbar wrap align-start">
          <div>
            <h3 style="margin:0">CHAT</h3>
            <div class="small">Storico ultimi 500 messaggi, anti-spam 1 msg/sec.</div>
          </div>
          <div class="status" [class.ok]="chat.connected()">{{ chat.status() || 'Disconnesso' }}</div>
        </div>

        <div #chatBox class="chat-box" (scroll)="onScroll()">
          <div
            *ngFor="let m of chat.messages()"
            class="msg-row"
            [ngClass]="{ mine: isMine(m.username) }">
            <button
              *ngIf="!isMine(m.username)"
              class="reply-icon"
              type="button"
              (click)="reply(m.username, m.message)"
              aria-label="Rispondi"
              title="Rispondi">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M10 8V5l-6 6 6 6v-3c4.2 0 7.1 1.3 9 4-1-5-4.1-10-9-10z"/>
              </svg>
            </button>
            <article class="msg-card" [ngClass]="{ mine: isMine(m.username), incoming: !isMine(m.username) }">
              <ng-container *ngIf="!isMine(m.username); else ownHeader">
                <div class="msg-head">
                  <div class="msg-author">
                    {{ m.username }}
                    <span class="msg-role" *ngIf="m.role">({{ roleLabel(m.role) }})</span>
                    <span class="msg-line" *ngIf="showLine(m.role, m.line_name)"> - {{ m.line_name }}</span>
                  </div>
                </div>
              </ng-container>
              <ng-template #ownHeader>
                <div class="msg-head mine"></div>
              </ng-template>

              <div class="reply-inline" *ngIf="replyPreview(m.message) as quoted">
                <strong>{{ quoted.username }}</strong>
                <span>{{ quoted.message }}</span>
              </div>
              <div class="msg-body">{{ bodyText(m.message) }}</div>
              <div class="msg-meta" [ngClass]="{ mine: isMine(m.username) }">{{ formatMeta(m.ts) }}</div>
            </article>
          </div>
          <div *ngIf="!chat.messages().length" class="small center">Nessun messaggio</div>
        </div>

        <div class="reply-preview" *ngIf="replyTo">
          <div class="reply-copy">
            <strong>Risposta a {{ replyTo.username }}</strong>
            <span>{{ replyTo.message }}</span>
          </div>
          <button class="reply-close" type="button" (click)="clearReply()">x</button>
        </div>

        <div class="chat-input-row">
          <input
            [(ngModel)]="draft"
            type="text"
            placeholder="Scrivi un messaggio..."
            (keyup.enter)="send()"
          />
          <button class="primary" (click)="send()">Invia</button>
        </div>
      </section>
    </app-page-shell>
  `,
  styles: [`
    .chat-box {
      height: 460px;
      overflow: auto;
      scrollbar-width: thin;
      scrollbar-color: rgba(255,255,255,.12) transparent;
      border: 1px solid var(--border);
      border-radius: 22px;
      padding: 16px 12px 16px 16px;
      background:
        linear-gradient(180deg, rgba(255,255,255,.04), rgba(255,255,255,.02)),
        radial-gradient(circle at top, rgba(34,197,94,.08), transparent 35%);
      display: grid;
      align-content: start;
      gap: .8rem;
    }

    .chat-box::-webkit-scrollbar {
      width: 8px;
    }

    .chat-box::-webkit-scrollbar-track {
      background: transparent;
    }

    .chat-box::-webkit-scrollbar-thumb {
      background: rgba(255,255,255,.12);
      border-radius: 999px;
      border: 1px solid transparent;
      background-clip: padding-box;
    }

    .chat-box::-webkit-scrollbar-thumb:hover {
      background: rgba(255,255,255,.18);
      background-clip: padding-box;
    }

    :host-context(html[data-theme='light']) .chat-box {
      scrollbar-color: rgba(148,163,184,.35) transparent;
    }

    :host-context(html[data-theme='light']) .chat-box::-webkit-scrollbar-thumb {
      background: rgba(148,163,184,.35);
      background-clip: padding-box;
    }

    :host-context(html[data-theme='light']) .chat-box::-webkit-scrollbar-thumb:hover {
      background: rgba(148,163,184,.5);
      background-clip: padding-box;
    }

    .msg-row {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
    }

    .msg-row.mine {
      justify-content: flex-end;
    }

    .msg-card {
      max-width: min(78%, 720px);
      border-radius: 18px;
      padding: 12px 14px;
      border: 1px solid var(--border);
      box-shadow: 0 12px 28px rgba(2, 6, 23, 0.12);
      word-break: break-word;
    }

    .msg-card.incoming {
      background: rgba(7, 18, 46, 0.72);
    }

    .msg-card.mine {
      background: linear-gradient(180deg, rgba(34, 197, 94, 0.22), rgba(22, 163, 74, 0.18));
      border-color: rgba(34, 197, 94, 0.24);
    }

    .msg-head {
      display: flex;
      flex-direction: column;
      gap: 2px;
      margin-bottom: 8px;
    }

    .msg-head.mine {
      margin-bottom: 6px;
      align-items: flex-end;
    }

    .msg-author {
      font-size: 14px;
      font-weight: 800;
      color: var(--text-main);
    }

    .msg-role {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-soft);
      margin-left: 4px;
    }

    .msg-line {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-soft);
      margin-left: 4px;
    }

    .msg-meta {
      font-size: 11px;
      color: var(--text-soft);
      margin-top: 8px;
    }

    .msg-meta.mine {
      text-align: right;
    }

    .msg-body {
      font-size: 14px;
      line-height: 1.45;
      color: var(--page-fg);
      white-space: pre-wrap;
    }

    .reply-inline {
      display: grid;
      gap: 3px;
      margin-bottom: 10px;
      padding: 8px 10px;
      border-radius: 12px;
      border-left: 3px solid rgba(34, 197, 94, 0.45);
      background: rgba(255,255,255,.05);
    }

    .reply-inline strong {
      font-size: 12px;
      color: var(--text-main);
    }

    .reply-inline span {
      font-size: 12px;
      color: var(--text-soft);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .reply-icon {
      width: 32px;
      height: 32px;
      padding: 0;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: rgba(255,255,255,.05);
      border: 1px solid rgba(255,255,255,.08);
      color: var(--text-soft);
      flex: 0 0 auto;
    }

    .reply-icon svg {
      width: 16px;
      height: 16px;
      fill: currentColor;
    }

    .reply-icon:hover {
      color: var(--text-main);
    }

    .reply-preview {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      border-radius: 14px;
      border: 1px solid rgba(34, 197, 94, 0.22);
      background: rgba(34, 197, 94, 0.1);
    }

    .reply-copy {
      display: grid;
      gap: 4px;
      min-width: 0;
    }

    .reply-copy strong {
      font-size: 12px;
      color: var(--text-main);
    }

    .reply-copy span {
      font-size: 12px;
      color: var(--text-soft);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .reply-close {
      width: 28px;
      height: 28px;
      padding: 0;
      border-radius: 999px;
      flex: 0 0 auto;
    }

    .chat-input-row {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: .75rem;
      align-items: center;
    }

    :host-context(html[data-theme='light']) .msg-card.incoming {
      background: rgba(255, 255, 255, 0.96);
    }

    :host-context(html[data-theme='light']) .msg-card.mine {
      background: linear-gradient(180deg, rgba(187, 247, 208, 0.9), rgba(220, 252, 231, 0.88));
      border-color: rgba(22, 163, 74, 0.18);
    }

    @media (max-width: 700px) {
      .chat-input-row { grid-template-columns: 1fr; }
      .msg-card { max-width: 92%; }
    }
  `],
})
export class ChatPageComponent implements AfterViewChecked, OnDestroy {
  readonly chat = inject(ChatService);
  readonly auth = inject(AuthService);
  @ViewChild('chatBox') chatBox?: ElementRef<HTMLDivElement>;
  draft = '';
  replyTo: { username: string; message: string } | null = null;
  private autoscroll = true;
  private previousMessageCount = 0;

  readonly currentUsername = computed(() => String(this.auth.me()?.username || '').trim().toLowerCase());

  constructor() {
    this.chat.openChat();
  }

  ngOnDestroy(): void {
    this.chat.closeChat();
  }

  ngAfterViewChecked(): void {
    if (!this.chatBox) return;
    const count = this.chat.messages().length;
    if (count === this.previousMessageCount) return;
    this.previousMessageCount = count;
    if (!this.autoscroll) return;
    const el = this.chatBox.nativeElement;
    el.scrollTop = el.scrollHeight;
  }

  send(): void {
    const text = this.composeMessage();
    const ok = this.chat.send(text);
    if (ok) {
      this.draft = '';
      this.clearReply();
      this.autoscroll = true;
    }
  }

  formatTs(ts: string): string {
    return (ts || '').replace('T', ' ').slice(0, 19);
  }

  formatMeta(ts: string): string {
    const clean = this.formatTs(ts);
    if (!clean) return '-';
    const [date, time] = clean.split(' ');
    return `${time || ''} ${date || ''}`.trim();
  }

  isMine(username: string): boolean {
    return String(username || '').trim().toLowerCase() === this.currentUsername();
  }

  roleLabel(role: string): string {
    const normalized = String(role || '').trim().toLowerCase();
    if (!normalized) return '';
    return normalized;
  }

  showLine(role: string | undefined, lineName: string | undefined): boolean {
    return this.roleLabel(role || '') === 'operator' && !!String(lineName || '').trim();
  }

  onScroll(): void {
    if (!this.chatBox) return;
    const el = this.chatBox.nativeElement;
    const threshold = 48;
    this.autoscroll = (el.scrollHeight - el.scrollTop - el.clientHeight) <= threshold;
  }

  reply(username: string, message: string): void {
    this.replyTo = {
      username: String(username || '?'),
      message: this.bodyText(String(message || '').trim()),
    };
  }

  clearReply(): void {
    this.replyTo = null;
  }

  bodyText(message: string): string {
    const text = String(message || '');
    const idx = text.indexOf('\n\n');
    if (text.startsWith('[reply:') && idx >= 0) {
      return text.slice(idx + 2);
    }
    return text;
  }

  replyPreview(message: string): { username: string; message: string } | null {
    const text = String(message || '');
    if (!text.startsWith('[reply:')) return null;
    const end = text.indexOf(']');
    const sep = text.indexOf('|');
    if (end <= 7 || sep <= 7 || sep > end) return null;
    return {
      username: text.slice(7, sep),
      message: text.slice(sep + 1, end),
    };
  }

  private composeMessage(): string {
    const draft = String(this.draft || '').trim();
    if (!this.replyTo) return draft;
    const username = String(this.replyTo.username || '?').replace(/[\]\|\n\r]/g, ' ').trim() || '?';
    const quoted = String(this.replyTo.message || '')
      .replace(/[\]\|\n\r]+/g, ' ')
      .trim()
      .slice(0, 120);
    return `[reply:${username}|${quoted}]\n\n${draft}`;
  }
}
