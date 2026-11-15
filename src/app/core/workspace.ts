import { Injectable, computed, inject, signal } from '@angular/core';

import { KindApi, describeHttpError } from './kind-api';
import { seedInput } from './lustre-signature';
import {
  DEFAULT_OPTIONS,
  OptionDef,
  OptionValues,
  PINNED_OPTIONS,
  normalizeOption,
  toOptionDefs,
} from './options';
import {
  LogEntry,
  PropertyResult,
  findProperty,
  kindVersion,
  summarize,
  toComponents,
  toLineMarkers,
  toLogs,
} from './results';
import {
  DEFAULT_STEPS,
  MAX_STEPS,
  SimNode,
  carryInputs,
  flattenNodes,
  invalidInputs,
  simulationInputs,
  stepCount,
  withDefaults,
  withSteps,
  withValue,
} from './simulation';
import { readStored, writeStored } from './storage';
import { WireResults } from './wire';

export type PanelTab = 'results' | 'simulation' | 'log' | 'options';
export type CheckStatus = 'idle' | 'running' | 'done' | 'cancelled' | 'error';
export type SimStatus = 'idle' | 'loading' | 'ready' | 'running';

interface Draft {
  /** URL fragment the draft was started from, e.g. `examples/Abs`. */
  origin: string;
  code: string;
  fileName: string;
}

const DRAFT_KEY = 'kind2.draft';
const OPTIONS_KEY = 'kind2.options';
const EXAMPLE_PREFIX = 'examples/';
const POLL_MS = 600;
/** The server answers 500 until Kind 2 has written its first output: keep trying for a while. */
const POLL_PATIENCE_MS = 15_000;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The URL fragment without `#`, e.g. `examples/Abs`. */
function currentFragment(): string {
  const raw = window.location.hash.replace(/^#\/?/, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function storedOptions(): OptionValues {
  const stored = readStored<unknown>(OPTIONS_KEY);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return { ...DEFAULT_OPTIONS };
  }
  const options: OptionValues = {};
  for (const [name, value] of Object.entries(stored)) {
    if (typeof value === 'string') {
      options[name] = value;
    }
  }
  return options;
}

const INTERPRETER_CRASH = /Runtime error in interpreter/;

function hasSourceErrors(results: WireResults | null): boolean {
  return (results?.Log ?? []).some(
    (log) =>
      (log.class === 'error' || log.class === 'fatal') && !INTERPRETER_CRASH.test(log.value ?? ''),
  );
}

/** State of the page and the actions that change it. */
@Injectable({ providedIn: 'root' })
export class Workspace {
  private readonly api = inject(KindApi);

  // --- Document -------------------------------------------------------------
  readonly code = signal('');
  readonly fileName = signal('untitled.lus');
  readonly loadingDocument = signal(false);
  /** Job used on the server for checks and simulations of this document. */
  private readonly jobId = signal<string | null>(null);

  // --- Examples -------------------------------------------------------------
  readonly examples = signal<string[]>([]);
  readonly examplesStatus = signal<'loading' | 'ready' | 'error'>('loading');
  readonly activeExample = signal<string | null>(null);

  // --- Check ----------------------------------------------------------------
  readonly checkStatus = signal<CheckStatus>('idle');
  readonly checkError = signal<string | null>(null);
  /** Milliseconds spent on the current or last check. */
  readonly checkElapsed = signal(0);
  private readonly results = signal<WireResults | null>(null);
  readonly components = computed(() =>
    toComponents(this.results(), this.checkStatus() === 'running'),
  );
  readonly summary = computed(() => summarize(this.components()));
  /** Messages of the last operation (check or simulation). */
  readonly logs = signal<LogEntry[]>([]);
  readonly problemCount = computed(
    () =>
      this.logs().filter(
        (log) => log.level === 'warn' || log.level === 'error' || log.level === 'fatal',
      ).length,
  );
  readonly errorCount = computed(
    () => this.logs().filter((log) => log.level === 'error' || log.level === 'fatal').length,
  );
  readonly markers = computed(() => toLineMarkers(this.components(), this.logs()));
  readonly kindVersion = signal<string | null>(null);
  private checkRun = 0;

  // --- Panel ----------------------------------------------------------------
  readonly activeTab = signal<PanelTab>('results');

  // --- Simulation -----------------------------------------------------------
  readonly simStatus = signal<SimStatus>('idle');
  readonly simNodes = signal<SimNode[]>([]);
  readonly simSteps = signal(DEFAULT_STEPS);
  readonly simError = signal<string | null>(null);
  /** True when the inputs changed after the outputs were computed. */
  readonly simOutdated = signal(false);
  /** Code the signals were loaded from. */
  private readonly simCode = signal<string | null>(null);
  readonly simCodeChanged = computed(
    () => this.simNodes().length > 0 && this.simCode() !== null && this.simCode() !== this.code(),
  );
  /** Falsified property whose counterexample is on display. */
  readonly trace = signal<PropertyResult | null>(null);
  private simRun = 0;

  // --- Options --------------------------------------------------------------
  readonly optionDefs = signal<OptionDef[]>([]);
  readonly options = signal<OptionValues>(storedOptions());

  // --- Editor and notifications ---------------------------------------------
  /** Position the editor should scroll to. `seq` changes on every request. */
  readonly reveal = signal<{ line: number; column: number; seq: number } | null>(null);
  readonly toast = signal<{ text: string; kind: 'info' | 'error'; seq: number } | null>(null);
  private seq = 0;
  private draftTimer: ReturnType<typeof setTimeout> | undefined;

  // ==========================================================================
  // Start-up and URL
  // ==========================================================================

  /** Loads what the URL points to and starts listening for URL changes. */
  start(): void {
    void this.loadExamples();
    void this.loadOptionDefs();
    void this.openFromLocation(true);
    window.addEventListener('hashchange', () => void this.openFromLocation(false));
  }

  /**
   * URL fragments, unchanged from the previous client:
   *   #examples/StopwatchSpec   an example
   *   #temp_1b2c...             a program saved on the server
   */
  private async openFromLocation(restoreDraft: boolean): Promise<void> {
    const origin = currentFragment();
    const draft = restoreDraft ? readStored<Draft>(DRAFT_KEY) : null;
    if (draft && draft.origin === origin && draft.code.trim() !== '') {
      this.setDocument(draft.code, draft.fileName);
      this.activeExample.set(
        origin.startsWith(EXAMPLE_PREFIX) ? origin.slice(EXAMPLE_PREFIX.length) : null,
      );
      return;
    }
    if (origin.startsWith(EXAMPLE_PREFIX)) {
      await this.fetchDocument(origin.slice(EXAMPLE_PREFIX.length), true);
    } else if (origin !== '' && origin !== this.jobId()) {
      await this.fetchDocument(origin, false);
    }
  }

  private async fetchDocument(name: string, isExample: boolean): Promise<void> {
    this.loadingDocument.set(true);
    try {
      const code = isExample ? await this.api.example(name) : await this.api.job(name);
      this.setDocument(code, isExample ? `${name}.lus` : 'shared.lus');
      this.activeExample.set(isExample ? name : null);
    } catch (error) {
      const what = isExample ? `example "${name}"` : 'saved program';
      this.notify(`Could not open the ${what}: ${describeHttpError(error).message}`, 'error');
    } finally {
      this.loadingDocument.set(false);
    }
  }

  private setFragment(fragment: string, addToHistory: boolean): void {
    const url =
      fragment === '' ? window.location.pathname + window.location.search : '#' + fragment;
    if (addToHistory) {
      window.history.pushState(null, '', url);
    } else {
      window.history.replaceState(null, '', url);
    }
    this.saveDraft();
  }

  // ==========================================================================
  // Document
  // ==========================================================================

  /** Replaces the program and forgets everything computed for the previous one. */
  private setDocument(code: string, fileName: string): void {
    this.stopCheck();
    this.simRun++;
    this.code.set(code);
    this.fileName.set(fileName);
    this.jobId.set(null);
    this.results.set(null);
    this.logs.set([]);
    this.checkStatus.set('idle');
    this.checkError.set(null);
    this.checkElapsed.set(0);
    this.simStatus.set('idle');
    this.simNodes.set([]);
    this.simError.set(null);
    this.simOutdated.set(false);
    this.simCode.set(null);
    this.trace.set(null);
  }

  /** Called by the editor on every change. */
  edit(code: string): void {
    if (code === this.code()) {
      return;
    }
    this.code.set(code);
    clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => this.saveDraft(), 400);
  }

  private saveDraft(): void {
    const draft: Draft = {
      origin: currentFragment(),
      code: this.code(),
      fileName: this.fileName(),
    };
    writeStored(DRAFT_KEY, draft);
  }

  async openExample(name: string): Promise<void> {
    this.setFragment(EXAMPLE_PREFIX + name, true);
    await this.fetchDocument(name, true);
    this.saveDraft();
  }

  async openFile(file: File): Promise<void> {
    try {
      const code = await file.text();
      this.setDocument(code, file.name);
      this.activeExample.set(null);
      this.setFragment('', true);
    } catch {
      this.notify(`Could not read ${file.name}.`, 'error');
    }
  }

  /** Saves the program as a file on the user's machine. */
  download(): void {
    const url = URL.createObjectURL(new Blob([this.code()], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = this.fileName();
    link.click();
    URL.revokeObjectURL(url);
  }

  /** Saves the program on the server and copies a link to it. */
  async share(): Promise<void> {
    const code = this.code();
    if (code.trim() === '') {
      this.notify('There is nothing to share: the editor is empty.', 'error');
      return;
    }
    try {
      // A new job per link, so that a link always shows the program it was made for.
      const id = await this.api.saveJob(null, code);
      this.setFragment(id, true);
      const url = window.location.href;
      try {
        await navigator.clipboard.writeText(url);
        this.notify('Link copied. The server keeps shared programs for a few days.', 'info');
      } catch {
        this.notify('Saved. Copy the link from the address bar to share it.', 'info');
      }
    } catch (error) {
      this.notify(`Could not save the program: ${describeHttpError(error).message}`, 'error');
    }
  }

  // ==========================================================================
  // Check
  // ==========================================================================

  /** Starts a check, or cancels the one that is running. */
  async toggleCheck(): Promise<void> {
    if (this.checkStatus() === 'running') {
      this.cancelCheck();
    } else {
      await this.check();
    }
  }

  async check(): Promise<void> {
    const code = this.code();
    this.activeTab.set('results');
    this.trace.set(null);
    this.results.set(null);
    this.logs.set([]);
    this.checkElapsed.set(0);
    if (code.trim() === '') {
      this.checkStatus.set('error');
      this.checkError.set('There is nothing to check: the editor is empty.');
      return;
    }

    const run = ++this.checkRun;
    const isCurrent = () => run === this.checkRun;
    const started = Date.now();
    this.checkStatus.set('running');
    this.checkError.set(null);
    const clock = setInterval(() => {
      if (isCurrent()) {
        this.checkElapsed.set(Date.now() - started);
      }
    }, 100);

    try {
      const jobId = await this.api.verify(this.jobId(), code, this.optionsToSend());
      if (!isCurrent()) {
        void this.api.cancel(jobId).catch(() => undefined);
        return;
      }
      this.adoptJob(jobId);

      const timeout = Number(this.options()['timeout']) || 60;
      const deadline = started + (timeout + 15) * 1000;
      let failingSince: number | null = null;
      for (;;) {
        await delay(failingSince === null ? POLL_MS : 300);
        if (!isCurrent()) {
          return;
        }
        let results: WireResults;
        try {
          results = await this.api.results(jobId);
          failingSince = null;
        } catch (error) {
          failingSince ??= Date.now();
          if (Date.now() - failingSince > POLL_PATIENCE_MS) {
            throw error;
          }
          continue;
        }
        if (!isCurrent()) {
          return;
        }
        this.results.set(results);
        this.setLogs(results);
        if (results.jobFinished) {
          break;
        }
        if (Date.now() > deadline) {
          throw new Error('The Kind 2 server did not finish in time.');
        }
      }
      this.checkElapsed.set(Date.now() - started);
      this.checkStatus.set('done');
      if (this.components().length === 0 && this.errorCount() > 0) {
        this.activeTab.set('log');
      }
    } catch (error) {
      if (isCurrent()) {
        this.checkElapsed.set(Date.now() - started);
        this.checkStatus.set('error');
        this.checkError.set(describeHttpError(error).message);
      }
    } finally {
      clearInterval(clock);
    }
  }

  cancelCheck(): void {
    if (this.checkStatus() !== 'running') {
      return;
    }
    this.stopCheck();
    this.checkStatus.set('cancelled');
  }

  private stopCheck(): void {
    const wasRunning = this.checkStatus() === 'running';
    this.checkRun++;
    const jobId = this.jobId();
    if (wasRunning && jobId) {
      void this.api.cancel(jobId).catch(() => undefined);
    }
  }

  private adoptJob(jobId: string | null): void {
    if (!jobId) {
      return;
    }
    this.jobId.set(jobId);
    this.setFragment(jobId, false);
  }

  private setLogs(results: WireResults | null): void {
    const logs = toLogs(results?.Log);
    this.logs.set(logs);
    const version = kindVersion(logs);
    if (version) {
      this.kindVersion.set(version);
    }
  }

  // ==========================================================================
  // Simulation
  // ==========================================================================

  /** Opens the simulator for the main node of the program. */
  async simulate(): Promise<void> {
    this.activeTab.set('simulation');
    this.trace.set(null);
    if (this.simNodes().length === 0 || this.simCodeChanged()) {
      await this.loadSignals();
    }
  }

  /** Asks the server for the signals of the main node. */
  async loadSignals(): Promise<void> {
    const code = this.code();
    this.simError.set(null);
    if (code.trim() === '') {
      this.simError.set('There is nothing to simulate: the editor is empty.');
      return;
    }
    const run = ++this.simRun;
    const previous = this.simNodes();
    this.simStatus.set('loading');
    try {
      const results = await this.discoverSignals(code);
      if (run !== this.simRun) {
        return;
      }
      this.adoptJob(results.jobId);
      this.setLogs(results);
      const nodes = withSteps(withDefaults(flattenNodes(results.Execution?.Node)), this.simSteps());
      if (nodes.length === 0) {
        this.simNodes.set([]);
        this.simStatus.set('idle');
        this.simError.set(this.firstError() ?? 'Kind 2 could not simulate this program.');
        return;
      }
      this.simNodes.set(carryInputs(previous, nodes));
      this.simCode.set(code);
      this.simOutdated.set(false);
      this.simStatus.set('ready');
    } catch (error) {
      if (run === this.simRun) {
        this.simStatus.set(previous.length > 0 ? 'ready' : 'idle');
        this.simError.set(describeHttpError(error).message);
      }
    }
  }

  /**
   * Lists the streams of the main node.
   *
   * Kind 2 v3.0.0 crashes on a run of zero steps for nodes with a contract or
   * a subrange type, and the server then answers 500. Simulating one step
   * with a single input works, and returns the same list of streams.
   */
  private async discoverSignals(code: string): Promise<WireResults> {
    let results: WireResults | null = null;
    let failure: unknown = null;
    try {
      results = await this.api.parseCode(this.jobId(), code);
    } catch (error) {
      failure = error;
    }
    if (results?.Execution?.Node || hasSourceErrors(results)) {
      return results!;
    }
    const seed = seedInput(code);
    if (seed) {
      try {
        const stepped = await this.api.simulate(results?.jobId ?? this.jobId(), code, {
          [seed.name]: [seed.value],
        });
        if (stepped.Execution?.Node || hasSourceErrors(stepped)) {
          return stepped;
        }
      } catch (error) {
        failure ??= error;
      }
    }
    if (results) {
      return results;
    }
    throw failure ?? new Error('Kind 2 could not simulate this program.');
  }

  /** Runs the interpreter on the inputs in the table. */
  async runSimulation(): Promise<void> {
    const nodes = this.simNodes();
    if (nodes.length === 0 || this.simStatus() !== 'ready') {
      return;
    }
    const invalid = invalidInputs(nodes);
    if (invalid.length > 0) {
      this.simError.set(
        `Fix the highlighted input${invalid.length > 1 ? 's' : ''} first: ${invalid.slice(0, 3).join(', ')}`,
      );
      return;
    }
    const code = this.code();
    const run = ++this.simRun;
    this.simStatus.set('running');
    this.simError.set(null);
    try {
      const results = await this.api.simulate(this.jobId(), code, simulationInputs(nodes));
      if (run !== this.simRun) {
        return;
      }
      this.adoptJob(results.jobId);
      this.setLogs(results);
      const computed = flattenNodes(results.Execution?.Node);
      if (computed.length === 0) {
        this.simError.set(this.firstError() ?? 'Kind 2 could not simulate this program.');
      } else {
        this.simNodes.set(withSteps(computed, this.simSteps()));
        this.simCode.set(code);
        this.simOutdated.set(false);
      }
    } catch (error) {
      if (run === this.simRun) {
        this.simError.set(describeHttpError(error).message);
      }
    } finally {
      if (run === this.simRun) {
        this.simStatus.set('ready');
      }
    }
  }

  setSimSteps(steps: number): void {
    if (!Number.isFinite(steps)) {
      return;
    }
    const clamped = Math.min(Math.max(Math.round(steps), 1), MAX_STEPS);
    this.simSteps.set(clamped);
    if (this.simNodes().length > 0) {
      this.simNodes.set(withSteps(this.simNodes(), clamped));
      this.simOutdated.set(true);
    }
  }

  setSimValue(nodeIndex: number, streamIndex: number, step: number, value: string): void {
    this.simNodes.set(withValue(this.simNodes(), nodeIndex, streamIndex, step, value));
    this.simOutdated.set(true);
    this.simError.set(null);
  }

  resetSimulation(): void {
    this.simNodes.set(withDefaults(this.simNodes()));
    this.simOutdated.set(false);
    this.simError.set(null);
  }

  private firstError(): string | null {
    const error = this.logs().find((log) => log.level === 'fatal' || log.level === 'error');
    return error ? error.message : null;
  }

  // --- Counterexamples ------------------------------------------------------

  showCounterexample(property: PropertyResult): void {
    if (property.trace) {
      this.trace.set(property);
      this.activeTab.set('simulation');
    }
  }

  showCounterexampleById(id: string): void {
    const property = findProperty(this.components(), id);
    if (property) {
      this.showCounterexample(property);
    }
  }

  closeCounterexample(): void {
    this.trace.set(null);
  }

  /** Copies the counterexample to the simulator, where its inputs can be changed. */
  editCounterexample(): void {
    const trace = this.trace()?.trace;
    if (!trace) {
      return;
    }
    const steps = Math.max(stepCount(trace), 1);
    this.simRun++;
    this.simSteps.set(steps);
    this.simNodes.set(withSteps(trace, steps));
    this.simCode.set(this.code());
    this.simOutdated.set(false);
    this.simError.set(null);
    this.simStatus.set('ready');
    this.trace.set(null);
  }

  // ==========================================================================
  // Options
  // ==========================================================================

  private async loadExamples(): Promise<void> {
    this.examplesStatus.set('loading');
    try {
      const names = await this.api.examples();
      this.examples.set(
        names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
      );
      this.examplesStatus.set('ready');
    } catch {
      this.examplesStatus.set('error');
    }
  }

  reloadExamples(): void {
    void this.loadExamples();
  }

  private async loadOptionDefs(): Promise<void> {
    try {
      this.optionDefs.set(toOptionDefs(await this.api.arguments()));
    } catch {
      // The pinned options still work without the full list.
    }
  }

  setOption(name: string, value: string): void {
    this.options.update((options) => ({ ...options, [name]: value }));
    writeStored(OPTIONS_KEY, this.options());
  }

  removeOption(name: string): void {
    this.options.update((options) => {
      const { [name]: _removed, ...rest } = options;
      return rest;
    });
    writeStored(OPTIONS_KEY, this.options());
  }

  resetOptions(): void {
    this.options.set({ ...DEFAULT_OPTIONS });
    writeStored(OPTIONS_KEY, this.options());
  }

  /** Options in the form the server accepts; invalid values are left out. */
  private optionsToSend(): OptionValues {
    const defs = new Map(this.optionDefs().map((def) => [def.name, def]));
    const args: OptionValues = {};
    for (const [name, value] of Object.entries(this.options())) {
      const def = defs.get(name);
      if (!def) {
        // The list of options could not be loaded: trust the pinned ones.
        if (defs.size === 0 && PINNED_OPTIONS.includes(name)) {
          args[name] = value;
        }
        continue;
      }
      const normalized = normalizeOption(def, value);
      if (normalized !== null) {
        args[name] = normalized;
      }
    }
    return args;
  }

  // ==========================================================================
  // Editor and notifications
  // ==========================================================================

  /** Scrolls the editor to a position. Lines and columns are 1-based. */
  goTo(line: number, column = 1): void {
    if (line > 0) {
      this.reveal.set({ line, column: Math.max(column, 1), seq: ++this.seq });
    }
  }

  notify(text: string, kind: 'info' | 'error'): void {
    const seq = ++this.seq;
    this.toast.set({ text, kind, seq });
    setTimeout(
      () => this.toast()?.seq === seq && this.toast.set(null),
      kind === 'error' ? 8000 : 4500,
    );
  }

  dismissToast(): void {
    this.toast.set(null);
  }
}
