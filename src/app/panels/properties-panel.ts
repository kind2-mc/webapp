import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';

import { Kind2 } from '../core/kind2';
import {
  ACTION_TITLES,
  Action,
  KAnalysis,
  KComponent,
  KProperty,
  actionsOf,
  analysisLabel,
  componentStates,
  displayState,
} from '../core/model';
import { Settings } from '../core/settings';
import { Workspace } from '../core/workspace';
import { StateIcon } from '../ui/state-icon';

const ACTION_ICONS: Record<Action, string> = {
  check: 'codicon-play',
  minimalCutSet: 'codicon-target',
  realizability: 'codicon-beaker',
  simulate: 'codicon-pulse',
  raw: 'codicon-terminal',
  reveal: 'codicon-list-tree',
  cancel: 'codicon-debug-stop',
};

const DECLARATIONS: Record<string, string> = {
  typeDecl: 'type',
  constDecl: 'const',
  paramDecl: 'const',
  lemmaDecl: 'lemma',
};

/**
 * The "Properties" view of the VS Code extension: every component of the
 * program with its actions, and under it the results of its analyses.
 */
@Component({
  selector: 'app-properties-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StateIcon],
  templateUrl: './properties-panel.html',
  styleUrl: './properties-panel.css',
})
export class PropertiesPanel {
  protected readonly ws = inject(Workspace);
  protected readonly kind2 = inject(Kind2);
  protected readonly settings = inject(Settings);

  protected readonly titles = ACTION_TITLES;
  protected readonly displayState = displayState;
  protected readonly analysisLabel = analysisLabel;

  /** Keys of the tree items that the user closed. */
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());
  /** Component that "Show in Explorer" points at. */
  protected readonly highlighted = signal<string | null>(null);

  constructor() {
    effect(() => {
      const target = this.kind2.revealed();
      if (!target) {
        return;
      }
      untracked(() => {
        this.highlighted.set(target.name);
        if (!this.isOpen(target.name)) {
          this.toggle(target.name);
        }
      });
      setTimeout(() => {
        document.getElementById('component-' + target.name)?.scrollIntoView({ block: 'nearest' });
      });
    });
  }

  protected isOpen(key: string): boolean {
    return !this.collapsed().has(key);
  }

  protected toggle(key: string): void {
    const collapsed = new Set(this.collapsed());
    if (!collapsed.delete(key)) {
      collapsed.add(key);
    }
    this.collapsed.set(collapsed);
  }

  /** The actions of a component, as buttons. "Show in Explorer" is this view. */
  protected actions(component: KComponent): Action[] {
    return actionsOf(component).filter((action) => action !== 'reveal');
  }

  protected icon(action: Action): string {
    return ACTION_ICONS[action];
  }

  /** Example: `node`, `function`, `imported node`, `type`. */
  protected declaration(component: KComponent): string {
    const name = DECLARATIONS[component.declaration] ?? component.declaration;
    return component.imported ? `imported ${name}` : name;
  }

  protected states(component: KComponent): string {
    return componentStates(component).join(', ');
  }

  protected hasChildren(analysis: KAnalysis): boolean {
    return (
      analysis.properties.length > 0 ||
      analysis.ivcs.length > 0 ||
      analysis.must !== undefined ||
      analysis.kind === 'cutSets'
    );
  }

  /** As in the extension: falsified and reachable properties have a trace to show. */
  protected hasTrace(property: KProperty): boolean {
    return property.state === 'failed' || property.state === 'reachable';
  }

  /** Shows the elements of an IVC (`-1`: the must set) or a cut set in the editor. */
  protected select(
    component: KComponent,
    analysis: KAnalysis,
    kind: 'ivc' | 'mcs',
    index: number,
    elements: KProperty[],
  ): void {
    this.kind2.select(component.name, analysis, kind, index);
    const lines = elements.map((element) => element.line).filter((line) => line > 0);
    if (lines.length > 0) {
      this.ws.goTo(Math.min(...lines));
    }
  }
}
