import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { SimNode, SimStream, isEditable, isValidValue, stepCount } from '../core/simulation';

export interface CellEdit {
  node: number;
  stream: number;
  step: number;
  value: string;
}

/**
 * Signals over time, one table per node: a simulation or a counterexample.
 *
 *   <app-trace-table [nodes]="nodes" [editable]="true" (edit)="..." />
 */
@Component({
  selector: 'app-trace-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './trace-table.html',
  styleUrl: './trace-table.css',
})
export class TraceTable {
  readonly nodes = input.required<SimNode[]>();
  /** Lets the user change the inputs of the main node. */
  readonly editable = input(false);
  /** Dims computed values that no longer match the inputs. */
  readonly outdated = input(false);

  readonly edit = output<CellEdit>();
  /** Enter was pressed in a cell. */
  readonly submit = output<void>();

  protected readonly steps = computed(() =>
    Array.from({ length: stepCount(this.nodes()) }, (_, i) => i),
  );

  /** Length of the longest "name type" label, to give every node the same first column. */
  protected readonly signalChars = computed(() => {
    let longest = 4;
    for (const node of this.nodes()) {
      for (const stream of node.streams) {
        longest = Math.max(longest, stream.name.length + this.typeLabel(stream).length + 1);
      }
    }
    return Math.min(longest, 40);
  });

  protected canEdit(node: SimNode, stream: SimStream): boolean {
    return this.editable() && isEditable(node, stream);
  }

  protected isInvalid(stream: SimStream, value: string): boolean {
    return !isValidValue(stream, value);
  }

  protected kindIcon(kind: string): string {
    switch (kind) {
      case 'input':
        return 'codicon-sign-in';
      case 'output':
        return 'codicon-sign-out';
      default:
        return 'codicon-location';
    }
  }

  /** Example: `subrange [1, 5]`, `enum`, `int`. */
  protected typeLabel(stream: SimStream): string {
    return stream.type === 'subrange' ? `[${stream.min}, ${stream.max}]` : stream.type;
  }

  protected inputMode(stream: SimStream): string {
    return stream.type === 'int' || stream.type === 'subrange'
      ? 'numeric'
      : stream.type === 'real'
        ? 'decimal'
        : 'text';
  }

  protected change(node: number, stream: number, step: number, value: string): void {
    this.edit.emit({ node, stream, step, value });
  }
}
