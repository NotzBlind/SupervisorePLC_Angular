import { Component, Input } from '@angular/core';
import { NgIf } from '@angular/common';

@Component({
  selector: 'app-page-shell',
  standalone: true,
  imports: [NgIf],
  template: `
    <section class="page-shell">
      <div class="page-head">
        <div>
          <h2>{{ title }}</h2>
          <p *ngIf="subtitle">{{ subtitle }}</p>
        </div>
        <ng-content select="[actions]"></ng-content>
      </div>
      <div *ngIf="message" class="banner" [class.error]="!messageOk">{{ message }}</div>
      <ng-content></ng-content>
    </section>
  `,
})
export class PageShellComponent {
  @Input({ required: true }) title = '';
  @Input() subtitle = '';
  @Input() message = '';
  @Input() messageOk = true;
}
