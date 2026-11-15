import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { State } from '../core/model';
import { ICON_PATHS, IconName, TONE_COLORS, Tone, iconOf } from './state-icons';

/** Icon of a result: `<app-state-icon state="passed" />`. */
@Component({
  selector: 'app-state-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.color]': 'color()',
    '[class.spin]': 'look().icon === "running"',
    '[attr.title]': 'title() || null',
  },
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
    }
    svg {
      width: 100%;
      height: 100%;
      fill: currentColor;
    }
    :host(.spin) {
      animation: app-state-icon-spin 1.4s linear infinite;
    }
    @keyframes app-state-icon-spin {
      to {
        transform: rotate(-360deg);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host(.spin) {
        animation: none;
      }
    }
  `,
})
export class StateIcon {
  /** A result state, or an icon with a tone, e.g. `{ icon: 'warning', tone: 'unknown' }`. */
  readonly state = input.required<State | { icon: IconName; tone: Tone }>();
  /** Shown on hover. */
  readonly title = input('');

  protected readonly look = computed(() => {
    const state = this.state();
    return typeof state === 'string' ? iconOf(state) : state;
  });
  protected readonly color = computed(() => TONE_COLORS[this.look().tone]);
  protected readonly paths = computed(() => ICON_PATHS[this.look().icon]);
}
