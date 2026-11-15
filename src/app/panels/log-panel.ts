import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { Kind2, Problem } from '../core/kind2';
import { Workspace } from '../core/workspace';
import { StateIcon } from '../ui/state-icon';
import { IconName, Tone } from '../ui/state-icons';

/**
 * What Kind 2 says about the program (the Problems panel of VS Code), and the
 * messages of the language server (its Output panel).
 */
@Component({
  selector: 'app-log-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StateIcon],
  template: `
    <h3>Problems</h3>
    @if (kind2.problems().length === 0) {
      <p class="none">Syntax errors, type errors and warnings of Kind 2 appear here as you type.</p>
    } @else {
      <ul>
        @for (problem of kind2.problems(); track $index) {
          <li [attr.data-severity]="problem.severity">
            <app-state-icon [state]="icon(problem)" />
            <div class="body">
              <pre>{{ problem.message }}</pre>
              @if (problem.located) {
                <button
                  type="button"
                  class="link where"
                  (click)="ws.goTo(problem.line, problem.column)"
                >
                  Line {{ problem.line }}, column {{ problem.column }}
                </button>
              }
            </div>
            <span class="severity">{{ problem.severity }}</span>
          </li>
        }
      </ul>
    }

    <details>
      <summary>Language server output ({{ kind2.serverLog().length }})</summary>
      <pre class="output">{{
        kind2.serverLog().join(
          '
'
        )
      }}</pre>
    </details>
  `,
  styles: `
    :host {
      display: block;
    }
    h3,
    summary {
      margin: 0;
      padding: 12px 14px 6px;
      color: var(--text-muted);
      font-size: 11.5px;
      font-weight: 650;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    summary {
      padding-block: 10px;
      border-top: 1px solid var(--border);
      cursor: pointer;
    }
    .none {
      margin: 0;
      padding: 4px 14px 14px;
      color: var(--text-muted);
      font-size: 13px;
    }
    ul {
      margin: 0;
      padding: 0 0 6px;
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
    app-state-icon {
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
    .severity {
      flex: none;
      color: var(--text-faint);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    li[data-severity='error'] .severity {
      color: var(--failed);
    }
    li[data-severity='warning'] .severity {
      color: var(--unknown);
    }
    .output {
      max-height: 320px;
      margin: 0 14px 14px;
      padding: 8px 10px;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--surface-1);
      color: var(--text-muted);
      font-size: 12px;
    }
  `,
})
export class LogPanel {
  protected readonly ws = inject(Workspace);
  protected readonly kind2 = inject(Kind2);

  protected icon(problem: Problem): { icon: IconName; tone: Tone } {
    switch (problem.severity) {
      case 'error':
        return { icon: 'failed', tone: 'failed' };
      case 'warning':
        return { icon: 'warning', tone: 'unknown' };
      default:
        return { icon: 'passed', tone: 'muted' };
    }
  }
}
