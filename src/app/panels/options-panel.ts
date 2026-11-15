import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { OptionDef, PINNED_OPTIONS, normalizeOption, searchOptions } from '../core/options';
import { Workspace } from '../core/workspace';

/** Options passed to Kind 2 when checking. */
@Component({
  selector: 'app-options-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './options-panel.html',
  styleUrl: './options-panel.css',
})
export class OptionsPanel {
  protected readonly ws = inject(Workspace);

  protected readonly query = signal('');

  private readonly defs = computed(
    () => new Map(this.ws.optionDefs().map((def) => [def.name, def])),
  );

  protected readonly solvers = computed(() => {
    const choices = this.defs().get('smt_solver')?.choices ?? [];
    const current = this.ws.options()['smt_solver'];
    return choices.length > 0 ? choices : current ? [current] : ['Z3'];
  });

  protected readonly maxTimeout = computed(() => this.defs().get('timeout')?.max ?? 300);

  /** Options added by the user, in alphabetical order. */
  protected readonly extras = computed(() =>
    Object.keys(this.ws.options())
      .filter((name) => !PINNED_OPTIONS.includes(name))
      .sort()
      .map((name) => ({ name, def: this.defs().get(name) ?? null })),
  );

  protected readonly matches = computed(() =>
    searchOptions(
      this.ws.optionDefs(),
      this.query(),
      new Set([...Object.keys(this.ws.options()), ...PINNED_OPTIONS]),
    ),
  );

  protected value(name: string): string {
    return this.ws.options()[name] ?? '';
  }

  protected isOn(name: string): boolean {
    return this.ws.options()[name] === 'true';
  }

  /** `modular` and `compositional` are off by default: only send them when on. */
  protected setSwitch(name: string, on: boolean): void {
    if (on) {
      this.ws.setOption(name, 'true');
    } else {
      this.ws.removeOption(name);
    }
  }

  protected setValue(name: string, input: HTMLInputElement | HTMLSelectElement): void {
    const def = this.defs().get(name);
    const value = def ? normalizeOption(def, input.value) : input.value.trim();
    if (value === null) {
      // Not acceptable: put the previous value back.
      input.value = this.value(name);
      return;
    }
    this.ws.setOption(name, value);
    input.value = value;
  }

  protected add(def: OptionDef): void {
    this.ws.setOption(def.name, def.initial);
    this.query.set('');
  }
}
