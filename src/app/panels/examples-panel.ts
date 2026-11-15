import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';

import { Workspace } from '../core/workspace';

/** The list of examples bundled with the server. */
@Component({
  selector: 'app-examples-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">
      <h2>Examples</h2>
      @if (ws.examplesStatus() === 'ready') {
        <span class="count">{{ ws.examples().length }}</span>
      }
    </div>
    <div class="search">
      <i class="codicon codicon-search" aria-hidden="true"></i>
      <input
        class="input"
        type="search"
        placeholder="Filter examples"
        aria-label="Filter examples"
        [value]="query()"
        (input)="query.set($any($event.target).value)"
      />
    </div>
    @switch (ws.examplesStatus()) {
      @case ('loading') {
        <p class="state"><span class="spinner"></span> Loading…</p>
      }
      @case ('error') {
        <p class="state">
          The examples could not be loaded.
          <button class="link" type="button" (click)="ws.reloadExamples()">Try again</button>
        </p>
      }
      @default {
        <ul>
          @for (name of visible(); track name) {
            <li>
              <button
                type="button"
                class="example"
                [class.active]="name === ws.activeExample()"
                [attr.aria-current]="name === ws.activeExample() ? 'true' : null"
                (click)="pick(name)"
              >
                <i class="codicon codicon-file-code" aria-hidden="true"></i>
                <span>{{ name }}</span>
              </button>
            </li>
          } @empty {
            <li class="state">No example matches "{{ query() }}".</li>
          }
        </ul>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 12px 14px 8px;
    }
    h2 {
      margin: 0;
      font-size: 11.5px;
      font-weight: 650;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--text-muted);
    }
    .count {
      padding: 0 6px;
      border-radius: 10px;
      background: var(--surface-3);
      color: var(--text-muted);
      font-size: 11px;
      font-weight: 600;
    }
    .search {
      position: relative;
      margin: 0 10px 8px;
    }
    .search .codicon {
      position: absolute;
      top: 50%;
      left: 9px;
      translate: 0 -50%;
      color: var(--text-faint);
      pointer-events: none;
    }
    .search .input {
      width: 100%;
      padding-left: 30px;
    }
    ul {
      flex: 1;
      min-height: 0;
      margin: 0;
      padding: 0 6px 10px;
      overflow-y: auto;
      list-style: none;
    }
    .example {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      min-height: calc(var(--control-height) - 4px);
      padding: 3px 8px;
      border: 0;
      border-radius: var(--radius);
      background: none;
      text-align: left;
    }
    .example span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .example .codicon {
      color: var(--text-faint);
    }
    .example:hover {
      background: var(--surface-2);
    }
    .example.active {
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 600;
    }
    .example.active .codicon {
      color: var(--accent);
    }
    .state {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin: 0;
      padding: 8px 14px;
      color: var(--text-muted);
      font-size: 13px;
    }
  `,
})
export class ExamplesPanel {
  protected readonly ws = inject(Workspace);
  /** An example was chosen. */
  readonly picked = output<string>();

  protected readonly query = signal('');
  protected readonly visible = computed(() => {
    const query = this.query().trim().toLowerCase();
    return query === ''
      ? this.ws.examples()
      : this.ws.examples().filter((name) => name.toLowerCase().includes(query));
  });

  protected pick(name: string): void {
    void this.ws.openExample(name);
    this.picked.emit(name);
  }
}
