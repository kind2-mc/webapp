import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';

import { Kind2 } from '../core/kind2';

/**
 * "Raw Output" of a component. In VS Code it runs Kind 2 in a terminal; a
 * browser has none, so this shows the results as the server sent them.
 */
@Component({
  selector: 'app-raw-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog (close)="kind2.raw.set(null)" (click)="onBackdrop($event)">
      @if (kind2.raw(); as raw) {
        <header>
          <h3>
            Raw output <span class="mono">{{ raw.component }}</span>
          </h3>
          <button type="button" class="btn btn-small" (click)="copy(raw.text)">
            <i class="codicon codicon-copy" aria-hidden="true"></i>
            {{ copied() ? 'Copied' : 'Copy' }}
          </button>
          <button type="button" class="icon-btn" aria-label="Close" (click)="dialog.close()">
            <i class="codicon codicon-close" aria-hidden="true"></i>
          </button>
        </header>
        <p class="muted">
          The results of Kind 2 for this component, as the language server sent them.
        </p>
        <pre>{{ raw.text }}</pre>
      }
    </dialog>
  `,
  styles: `
    dialog {
      width: min(860px, calc(100vw - 32px));
      height: min(80vh, 720px);
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--surface-raised);
      color: var(--text);
      box-shadow: var(--shadow);
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.4);
    }
    header {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 10px 10px 16px;
      border-bottom: 1px solid var(--border);
    }
    h3 {
      flex: 1;
      margin: 0;
      font-size: 14px;
      overflow-wrap: anywhere;
    }
    p {
      margin: 0;
      padding: 10px 16px 0;
      font-size: 12.5px;
    }
    pre {
      flex: 1;
      min-height: 0;
      margin: 10px 16px 16px;
      padding: 10px 12px;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--surface-1);
      font-family: var(--font-mono);
      font-size: 12px;
    }
  `,
})
export class RawDialog {
  protected readonly kind2 = inject(Kind2);
  protected readonly copied = signal(false);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.kind2.raw() && !dialog.open) {
        this.copied.set(false);
        dialog.showModal();
      }
    });
  }

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
    } catch {
      this.copied.set(false);
    }
  }

  /** A click outside the box closes it. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.dialog().nativeElement.close();
    }
  }
}
