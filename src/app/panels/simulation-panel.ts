import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { columnCount } from '../core/interpretation';
import { Kind2 } from '../core/kind2';
import { StreamValue } from '../core/lsp/protocol';
import { Workspace } from '../core/workspace';
import { StateIcon } from '../ui/state-icon';
import { ArrayEditor } from './array-editor';
import { ArrayCell, CellEdit, TraceTable } from './trace-table';

/**
 * The simulation view of the VS Code extension: set the inputs of a node step
 * by step and let Kind 2 compute the other streams. It also shows
 * counterexamples and the traces of unrealizable contracts.
 */
@Component({
  selector: 'app-simulation-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StateIcon, TraceTable, ArrayEditor],
  templateUrl: './simulation-panel.html',
  styleUrl: './simulation-panel.css',
})
export class SimulationPanel {
  protected readonly ws = inject(Workspace);
  protected readonly kind2 = inject(Kind2);

  protected readonly steps = computed(() => columnCount(this.kind2.trace()?.nodes ?? []));
  /** A run needs repeatable values: not possible with variables that have no definition. */
  protected readonly canRun = computed(
    () => this.kind2.nonDeterministic().length === 0 && !this.kind2.traceBusy(),
  );

  /** The array value that is open in the editor. */
  protected readonly array = signal<ArrayCell | null>(null);
  protected readonly arrayValue = computed(() => {
    const cell = this.array();
    return cell?.stream.instantValues[cell.step]?.[1];
  });

  protected onEdit(edit: CellEdit): void {
    this.kind2.setValue(edit.stream, edit.step, edit.value);
  }

  protected onColumns(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.kind2.setColumns(input.valueAsNumber);
    input.value = String(this.kind2.columns());
  }

  protected onNode(event: Event): void {
    void this.kind2.simulate((event.target as HTMLSelectElement).value);
  }

  protected saveArray(value: StreamValue[]): void {
    const cell = this.array();
    if (cell) {
      this.kind2.setValue(cell.index, cell.step, value);
    }
  }
}
