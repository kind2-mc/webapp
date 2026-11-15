import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { State } from '../core/results';
import { ICON_PATHS, IconName } from './state-icons';

const ICON_OF_STATE: Record<State, IconName> = {
  pending: 'pending',
  running: 'running',
  passed: 'passed',
  reachable: 'passed',
  failed: 'failed',
  unreachable: 'failed',
  unknown: 'unknown',
  stopped: 'stopped',
  errored: 'errored',
};

/** Icon of a check result: `<app-state-icon state="passed" />`. */
@Component({
  selector: 'app-state-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-icon]': 'icon()' },
  template: `
    <svg viewBox="0 0 16 16" aria-hidden="true">
      @for (d of paths(); track d) {
        <path fill-rule="evenodd" clip-rule="evenodd" [attr.d]="d" />
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
      width: 16px;
      height: 16px;
      color: var(--text-muted);
    }
    svg {
      width: 100%;
      height: 100%;
      fill: currentColor;
    }
    :host([data-icon='passed']) {
      color: var(--passed);
    }
    :host([data-icon='failed']),
    :host([data-icon='errored']),
    :host([data-icon='stopped']) {
      color: var(--failed);
    }
    :host([data-icon='unknown']),
    :host([data-icon='warning']) {
      color: var(--unknown);
    }
    :host([data-icon='running']) {
      color: var(--running);
      animation: app-state-icon-spin 1.4s linear infinite;
    }
    @keyframes app-state-icon-spin {
      to {
        transform: rotate(360deg);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host([data-icon='running']) {
        animation: none;
      }
    }
  `,
})
export class StateIcon {
  /** A result state, or the name of an icon. */
  readonly state = input.required<State | IconName>();

  protected readonly icon = computed<IconName>(() => {
    const state = this.state();
    return state in ICON_OF_STATE ? ICON_OF_STATE[state as State] : (state as IconName);
  });
  protected readonly paths = computed(() => ICON_PATHS[this.icon()]);
}
