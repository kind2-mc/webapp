import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { ComponentResult, PropertyResult, isFailed, isPassed } from '../core/results';
import { Workspace } from '../core/workspace';
import { StateIcon } from '../ui/state-icon';

type Filter = 'all' | 'passed' | 'failed' | 'unknown';

/**
 * Results of the last check, laid out like the Kind 2 view of the VS Code
 * extension: component > analysis > property.
 */
@Component({
  selector: 'app-results-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StateIcon],
  templateUrl: './results-panel.html',
  styleUrl: './results-panel.css',
})
export class ResultsPanel {
  protected readonly ws = inject(Workspace);

  protected readonly filter = signal<Filter>('all');
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());

  protected readonly hasNotes = computed(() => this.ws.logs().some((log) => log.level !== 'info'));

  protected isOpen(component: ComponentResult): boolean {
    return !this.collapsed().has(component.name);
  }

  protected toggle(component: ComponentResult): void {
    const collapsed = new Set(this.collapsed());
    if (!collapsed.delete(component.name)) {
      collapsed.add(component.name);
    }
    this.collapsed.set(collapsed);
  }

  protected setFilter(filter: Filter): void {
    this.filter.set(this.filter() === filter ? 'all' : filter);
  }

  protected visible(properties: PropertyResult[]): PropertyResult[] {
    switch (this.filter()) {
      case 'passed':
        return properties.filter((p) => isPassed(p.state));
      case 'failed':
        return properties.filter((p) => isFailed(p.state));
      case 'unknown':
        return properties.filter((p) => !isPassed(p.state) && !isFailed(p.state));
      default:
        return properties;
    }
  }

  protected names(names: string[]): string {
    return names.length === 0 ? 'none' : names.join(', ');
  }

  /** Example: `valid · ic3ia · k = 1 · 0.04 s`. */
  protected details(property: PropertyResult): string {
    const parts = [property.answer];
    if (property.engine) {
      parts.push(property.engine);
    }
    if (property.k !== null && property.state !== 'unknown') {
      parts.push(`k = ${property.k}`);
    }
    if (property.runtime !== null) {
      parts.push(`${property.runtime} ${property.runtimeUnit}`);
    }
    if (property.timedOut) {
      parts.push('timed out');
    }
    return parts.join(' · ');
  }
}
