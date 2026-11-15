import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import {
  TraceNode,
  columnCount,
  isInput,
  parseValue,
  typeLabel,
  valueToString,
} from '../core/interpretation';
import { StreamValue, WireStream } from '../core/lsp/protocol';

export interface CellEdit {
  /** Index of the stream in the main node. */
  stream: number;
  step: number;
  value: StreamValue;
}

export interface ArrayCell {
  node: TraceNode;
  stream: WireStream;
  /** Index of the stream in its node. */
  index: number;
  step: number;
  editable: boolean;
}

/**
 * Streams over time, one table per node: a simulation, a counterexample or a
 * deadlock. The simulation view of the VS Code extension.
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
  readonly nodes = input.required<TraceNode[]>();
  /** Lets the user change the inputs of the main node. */
  readonly editable = input(false);
  /** Dims computed values that no longer match the inputs. */
  readonly outdated = input(false);

  readonly edit = output<CellEdit>();
  /** Enter was pressed in a cell. */
  readonly submit = output<void>();
  /** An array value was opened. */
  readonly openArray = output<ArrayCell>();

  protected readonly typeLabel = typeLabel;
  protected readonly valueToString = valueToString;

  protected readonly steps = computed(() =>
    Array.from({ length: columnCount(this.nodes()) }, (_, step) => step),
  );

  /** Length of the longest "name type" label, to give every node the same first column. */
  protected readonly labelWidth = computed(() => {
    let longest = 4;
    for (const node of this.nodes()) {
      for (const stream of node.streams) {
        longest = Math.max(longest, stream.name.length + typeLabel(stream).length + 1);
      }
    }
    return Math.min(longest, 40);
  });

  protected canEdit(node: TraceNode, stream: WireStream): boolean {
    return this.editable() && isInput(this.nodes(), node, stream);
  }

  protected classIcon(kind: string): string {
    switch (kind) {
      case 'input':
        return 'codicon-sign-in';
      case 'output':
        return 'codicon-sign-out';
      case 'constant':
        return 'codicon-symbol-constant';
      default:
        return 'codicon-location';
    }
  }

  protected inputMode(stream: WireStream): string {
    return stream.type === 'int' || stream.type === 'subrange'
      ? 'numeric'
      : stream.type === 'real'
        ? 'decimal'
        : 'text';
  }

  protected setChecked(stream: number, step: number, event: Event): void {
    this.edit.emit({ stream, step, value: (event.target as HTMLInputElement).checked });
  }

  protected setChoice(stream: number, step: number, event: Event): void {
    this.edit.emit({ stream, step, value: (event.target as HTMLSelectElement).value });
  }

  /** Reads what was typed; a value that is not of the type is marked and not used. */
  protected setText(definition: WireStream, stream: number, step: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = parseValue(input.value, definition.type, definition.typeInfo);
    input.classList.toggle('invalid', value === null);
    input.setAttribute('aria-invalid', String(value === null));
    if (value !== null) {
      this.edit.emit({ stream, step, value });
    }
  }
}
