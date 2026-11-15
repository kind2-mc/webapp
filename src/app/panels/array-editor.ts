import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

import { parseValue, valueToString } from '../core/interpretation';
import { StreamValue, WireStream } from '../core/lsp/protocol';

/**
 * Shows the value of an array stream at one step, and lets the user change it:
 * the array editor of the VS Code extension. Arrays of one and two
 * dimensions get a grid; larger ones are shown as text.
 */
@Component({
  selector: 'app-array-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog (close)="closed.emit()" (click)="onBackdrop($event)">
      @if (stream(); as stream) {
        <header>
          <h3>
            {{ editable() ? 'Edit' : 'View' }}
            <span class="mono">{{ stream.name }}: {{ baseType() }}^{{ sizes().join('^') }}</span>
          </h3>
          <button type="button" class="icon-btn" aria-label="Close" (click)="dialog.close()">
            <i class="codicon codicon-close" aria-hidden="true"></i>
          </button>
        </header>
        <div class="body">
          @if (sizes().length <= 2) {
            <table>
              @if (sizes().length === 2) {
                <thead>
                  <tr>
                    <th></th>
                    @for (column of columns(); track column) {
                      <th scope="col">{{ column }}</th>
                    }
                  </tr>
                </thead>
              }
              <tbody>
                @for (row of rows(); track row) {
                  <tr>
                    <th scope="row">{{ row }}</th>
                    @for (column of columns(); track column) {
                      <td>
                        @if (baseType() === 'bool') {
                          <input
                            type="checkbox"
                            [checked]="cell(row, column) === 'true'"
                            [disabled]="!editable()"
                            [attr.aria-label]="label(row, column)"
                            (change)="
                              set(row, column, $any($event.target).checked ? 'true' : 'false')
                            "
                          />
                        } @else {
                          <input
                            class="cell"
                            type="text"
                            autocomplete="off"
                            [value]="cell(row, column)"
                            [disabled]="!editable()"
                            [class.invalid]="invalid().has(row + ',' + column)"
                            [attr.aria-label]="label(row, column)"
                            (change)="set(row, column, $any($event.target).value)"
                          />
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="muted">Arrays of more than two dimensions are shown as text.</p>
            <pre>{{ text() }}</pre>
          }
        </div>
        <footer>
          @if (editable() && sizes().length <= 2) {
            <button type="button" class="btn btn-small btn-primary" (click)="save()">Save</button>
            <button type="button" class="btn btn-small" (click)="dialog.close()">Cancel</button>
          } @else {
            <button type="button" class="btn btn-small" (click)="dialog.close()">Close</button>
          }
        </footer>
      }
    </dialog>
  `,
  styles: `
    dialog {
      width: min(560px, calc(100vw - 32px));
      max-height: min(80vh, 640px);
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--surface-raised);
      color: var(--text);
      box-shadow: var(--shadow);
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.4);
    }
    header {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 10px 10px 16px;
      border-bottom: 1px solid var(--border);
    }
    h3 {
      flex: 1;
      margin: 0;
      font-size: 14px;
      overflow-wrap: anywhere;
    }
    .body {
      flex: 1;
      min-height: 0;
      padding: 14px 16px;
      overflow: auto;
    }
    table {
      border-collapse: collapse;
      font-family: var(--font-mono);
      font-size: 12.5px;
    }
    th,
    td {
      padding: 3px;
      border: 1px solid var(--border);
      text-align: center;
    }
    th {
      min-width: 30px;
      background: var(--surface-2);
      color: var(--text-muted);
      font-weight: 600;
    }
    .cell {
      width: 64px;
      height: 26px;
      border: 1px solid var(--border-strong);
      border-radius: 4px;
      background: var(--surface-0);
      font: inherit;
      text-align: center;
    }
    .cell:disabled {
      border-color: transparent;
      background: transparent;
    }
    .cell.invalid {
      border-color: var(--failed);
      background: var(--failed-soft);
    }
    pre {
      margin: 8px 0 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    footer {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 10px 16px;
      border-top: 1px solid var(--border);
    }
  `,
})
export class ArrayEditor {
  /** The array stream; `null` closes the editor. */
  readonly stream = input<WireStream | null>(null);
  readonly value = input<StreamValue | undefined>(undefined);
  readonly editable = input(false);

  readonly saved = output<StreamValue[]>();
  readonly closed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly sizes = computed(() => this.stream()?.typeInfo?.sizes ?? []);
  protected readonly baseType = computed(() => this.stream()?.typeInfo?.baseType ?? 'int');
  protected readonly rows = computed(() =>
    Array.from({ length: this.sizes()[0] ?? 0 }, (_, i) => i),
  );
  /** A one-dimensional array is a single column. */
  protected readonly columns = computed(() =>
    Array.from({ length: this.sizes().length === 2 ? this.sizes()[1] : 1 }, (_, i) => i),
  );
  protected readonly text = computed(() => valueToString(this.value()));

  /** What is typed in each cell, by `row,column`. */
  private readonly cells = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly invalid = signal<ReadonlySet<string>>(new Set());

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (!this.stream()) {
        if (dialog.open) {
          dialog.close();
        }
        return;
      }
      const cells = new Map<string, string>();
      const value = this.value();
      for (const row of this.rows()) {
        for (const column of this.columns()) {
          const inRow = Array.isArray(value) ? value[row] : undefined;
          const cell = this.sizes().length === 2 && Array.isArray(inRow) ? inRow[column] : inRow;
          cells.set(`${row},${column}`, valueToString(cell));
        }
      }
      this.cells.set(cells);
      this.invalid.set(new Set());
      if (!dialog.open) {
        dialog.showModal();
      }
    });
  }

  protected cell(row: number, column: number): string {
    return this.cells().get(`${row},${column}`) ?? '';
  }

  protected label(row: number, column: number): string {
    return this.sizes().length === 2 ? `Row ${row}, column ${column}` : `Element ${row}`;
  }

  protected set(row: number, column: number, text: string): void {
    this.cells.update((cells) => new Map(cells).set(`${row},${column}`, text));
  }

  protected save(): void {
    const info = this.stream()?.typeInfo;
    const invalid = new Set<string>();
    const parse = (row: number, column: number): StreamValue => {
      const value = parseValue(this.cell(row, column), this.baseType(), info?.baseTypeInfo);
      if (value === null) {
        invalid.add(`${row},${column}`);
      }
      return value ?? 0;
    };
    const result = this.rows().map((row) =>
      this.sizes().length === 2
        ? this.columns().map((column) => parse(row, column))
        : parse(row, 0),
    );
    this.invalid.set(invalid);
    if (invalid.size === 0) {
      this.saved.emit(result);
      this.dialog().nativeElement.close();
    }
  }

  /** A click outside the box closes the editor. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.dialog().nativeElement.close();
    }
  }
}
