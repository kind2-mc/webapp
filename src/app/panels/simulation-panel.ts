import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { stepCount } from '../core/simulation';
import { Workspace } from '../core/workspace';
import { StateIcon } from '../ui/state-icon';
import { CellEdit, TraceTable } from './trace-table';

/**
 * The simulator, as in the Kind 2 extension for VS Code: set the inputs of
 * the main node step by step and let Kind 2 compute the other signals. Also
 * shows the counterexample of a falsified property.
 */
@Component({
  selector: 'app-simulation-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StateIcon, TraceTable],
  templateUrl: './simulation-panel.html',
  styleUrl: './simulation-panel.css',
})
export class SimulationPanel {
  protected readonly ws = inject(Workspace);

  protected readonly traceSteps = computed(() => stepCount(this.ws.trace()?.trace ?? []));
  protected readonly hasInputs = computed(
    () => this.ws.simNodes()[0]?.streams.some((stream) => stream.kind === 'input') ?? false,
  );

  protected onEdit(edit: CellEdit): void {
    this.ws.setSimValue(edit.node, edit.stream, edit.step, edit.value);
  }

  protected onSteps(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.ws.setSimSteps(input.valueAsNumber);
    input.value = String(this.ws.simSteps());
  }
}
