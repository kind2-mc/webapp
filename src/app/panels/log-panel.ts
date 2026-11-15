import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LogLevel } from '../core/results';
import { Workspace } from '../core/workspace';
import { StateIcon } from '../ui/state-icon';
import { IconName } from '../ui/state-icons';

/** Messages printed by Kind 2 during the last check or simulation. */
@Component({
  selector: 'app-log-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StateIcon],
  template: `
    @if (ws.logs().length === 0) {
      <div class="empty">
        <i class="codicon codicon-output" aria-hidden="true"></i>
        <p>Messages from Kind 2 appear here: syntax errors, warnings and notes.</p>
      </div>
    } @else {
      <ul>
        @for (log of ws.logs(); track $index) {
          <li [attr.data-level]="log.level">
            @if (icon(log.level); as name) {
              <app-state-icon [state]="name" />
            } @else {
              <i class="codicon codicon-info" aria-hidden="true"></i>
            }
            <div class="body">
              <pre>{{ log.message }}</pre>
              @if (log.line > 0) {
                <button type="button" class="link where" (click)="ws.goTo(log.line, log.column)">
                  Line {{ log.line }}, column {{ log.column }}
                </button>
              }
            </div>
            <span class="level">{{ label(log.level) }}</span>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    ul {
      margin: 0;
      padding: 6px 0;
      list-style: none;
    }
    li {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      padding: 7px 14px;
      border-bottom: 1px solid var(--border);
    }
    li:last-child {
      border-bottom: 0;
    }
    li > .codicon {
      color: var(--text-faint);
    }
    app-state-icon,
    li > .codicon {
      margin-top: 2px;
    }
    .body {
      flex: 1;
      min-width: 0;
    }
    pre {
      margin: 0;
      font-family: var(--font-mono);
      font-size: 12.5px;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .where {
      margin-top: 3px;
      font-size: 12px;
      font-weight: 500;
    }
    .level {
      flex: none;
      color: var(--text-faint);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    li[data-level='error'] .level,
    li[data-level='fatal'] .level {
      color: var(--failed);
    }
    li[data-level='warn'] .level {
      color: var(--unknown);
    }
  `,
})
export class LogPanel {
  protected readonly ws = inject(Workspace);

  protected icon(level: LogLevel): IconName | null {
    switch (level) {
      case 'error':
      case 'fatal':
        return 'failed';
      case 'warn':
        return 'warning';
      default:
        return null;
    }
  }

  protected label(level: LogLevel): string {
    return level === 'warn' ? 'warning' : level === 'fatal' ? 'error' : level;
  }
}
