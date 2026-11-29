import { Injectable, computed, inject, signal } from '@angular/core';

import { Engine, KIND_ENVIRONMENT } from './config';
import {
  DEFAULT_COLUMNS,
  MAX_COLUMNS,
  TraceNode,
  buildInputs,
  columnCount,
  flatten,
  nonDeterministicVariables,
  parseTrace,
  withColumns,
  withValue,
} from './interpretation';
import { BrowserServer } from './lsp/browser-server';
import { JsonRpc, REQUEST_CANCELLED, RpcError, openSocket } from './lsp/json-rpc';
import {
  LspDiagnostic,
  LspDocumentSymbol,
  LspLocation,
  StreamValue,
  WireComponent,
  WireCutSets,
  WireNodeResult,
} from './lsp/protocol';
import {
  KAnalysis,
  KComponent,
  KProperty,
  applyCheck,
  applyCutSets,
  applyRealizability,
  canSimulate,
  lineMarkers,
  patchComponent,
  selectSet,
  summarize,
  toComponents,
} from './model';
import { mainComponent, topLevelComponents } from './roots';
import { Settings, toServerConfiguration } from './settings';
import { readStored, writeStored } from './storage';

export type ConnectionState = 'connecting' | 'connected' | 'disconnected';
export type Analysis = 'check' | 'minimalCutSet' | 'realizability';

/** A message of Kind 2 about the program. Lines and columns are 1-based. */
export interface Problem {
  severity: 'error' | 'warning' | 'info';
  message: string;
  source: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  /** False for a message about the whole program. */
  located: boolean;
}

/** What the Simulation tab shows. */
export interface TraceView {
  /** `simulation` can be edited and run again; the others are read-only. */
  mode: 'simulation' | 'counterexample' | 'deadlock';
  component: string;
  /** Property of a counterexample, or what is unrealizable. */
  title: string;
  /** The main node first, then the nodes it calls. */
  nodes: TraceNode[];
}

/** The one document of the page, as the language server knows it. */
const URI = 'inmemory://kind2/program.lus';
const SYNC_DELAY_MS = 200;
const MAX_RECONNECTS = 5;
const MAX_LOG_LINES = 300;
const ENGINE_KEY = 'kind2.engine';

function toProblem(diagnostic: LspDiagnostic): Problem {
  const { start, end } = diagnostic.range;
  return {
    severity: diagnostic.severity === 1 ? 'error' : diagnostic.severity === 2 ? 'warning' : 'info',
    message: diagnostic.message.trim(),
    source: diagnostic.source ?? 'Kind 2',
    line: start.line + 1,
    column: start.character + 1,
    endLine: end.line + 1,
    endColumn: end.character + 1,
    located: start.line !== end.line || start.character !== end.character,
  };
}

/**
 * The connection to the Kind 2 language server, and everything it computes:
 * components, check results, traces, problems.
 *
 * This plays the role of `Kind2.ts` in the VS Code extension. The server is
 * reached through the WebSocket gateway of kind2-language-server.
 */
@Injectable({ providedIn: 'root' })
export class Kind2 {
  private readonly environment = inject(KIND_ENVIRONMENT);
  private readonly url = this.environment.lspUrl;
  private readonly settings = inject(Settings);

  /** Where Kind 2 runs: the language server, or this browser (WebAssembly). */
  readonly engine = signal<Engine>(readStored<Engine>(ENGINE_KEY) ?? this.environment.engine);

  readonly connection = signal<ConnectionState>('connecting');
  /** The nodes, functions, types and constants of the program, with their results. */
  readonly components = signal<KComponent[]>([]);
  readonly problems = signal<Problem[]>([]);
  /** Messages of the server: the "Kind 2 Language Server" output of the extension. */
  readonly serverLog = signal<string[]>([]);
  readonly kindVersion = signal<string | null>(null);
  readonly markers = computed(() => lineMarkers(this.components()));
  readonly summary = computed(() => summarize(this.components()));
  readonly busy = computed(() => this.components().some((component) => component.running));

  // --- Simulation tab ---
  readonly trace = signal<TraceView | null>(null);
  readonly traceBusy = signal(false);
  readonly traceError = signal<string | null>(null);
  /** True when inputs changed after the other streams were computed. */
  readonly traceOutdated = signal(false);
  readonly columns = signal(DEFAULT_COLUMNS);
  readonly nonDeterministic = computed(() => nonDeterministicVariables(this.trace()?.nodes ?? []));

  /** Component to scroll to in the results. `seq` changes on every request. */
  readonly revealed = signal<{ name: string; seq: number } | null>(null);
  /** Results of a component as the server sent them, when the user asks to see them. */
  readonly raw = signal<{ component: string; text: string } | null>(null);

  /** Shows a message to the user. Set by the page. */
  notify: (text: string, kind: 'info' | 'error') => void = () => undefined;

  private rpc: JsonRpc | null = null;
  private text = '';
  /** The text the server has. */
  private sentText: string | null = null;
  private version = 0;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnects = 0;
  private seq = 0;
  private readonly running = new Map<string, AbortController>();
  /** The analysis in progress of each component, to wait for it. */
  private readonly inProgress = new Map<string, Promise<void>>();
  private readonly rawResults = new Map<string, string[]>();
  /** Changes when a "check all" should stop. */
  private batch = 0;
  /** The text whose components are in `components`. */
  private listedText: string | null = null;
  private listWaiters: (() => void)[] = [];

  // ==========================================================================
  // Connection
  // ==========================================================================

  /** Connects to the server and opens the program there. */
  start(text: string): void {
    this.text = text;
    void this.connect();
  }

  /** Runs Kind 2 elsewhere: the program is opened there, and its results are computed again. */
  setEngine(engine: Engine): void {
    if (engine === this.engine()) {
      return;
    }
    this.engine.set(engine);
    writeStored(ENGINE_KEY, engine);
    this.cancelAll();
    // Not an outage: no attempts to reconnect to the previous one.
    const rpc = this.rpc;
    this.rpc = null;
    rpc?.close();
    this.reconnect();
  }

  /** Tries again after the connection was lost. */
  reconnect(): void {
    this.reconnects = 0;
    void this.connect();
  }

  private async connect(): Promise<void> {
    clearTimeout(this.reconnectTimer);
    this.connection.set('connecting');
    try {
      const engine = this.engine();
      const rpc = new JsonRpc(
        engine === 'browser' ? new BrowserServer() : await openSocket(this.url),
      );
      if (engine !== this.engine()) {
        rpc.close();
        return;
      }
      this.listen(rpc);
      rpc.onClose = () => this.onDisconnected(rpc);
      await rpc.request('initialize', {
        processId: null,
        clientInfo: { name: 'kind2-webclient' },
        rootUri: null,
        capabilities: {
          workspace: { configuration: true },
          textDocument: {
            publishDiagnostics: {},
            definition: {},
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          },
        },
      });
      rpc.notify('initialized', {});
      this.rpc = rpc;
      this.sentText = this.text;
      rpc.notify('textDocument/didOpen', {
        textDocument: { uri: URI, languageId: 'lustre', version: ++this.version, text: this.text },
      });
      this.reconnects = 0;
      this.connection.set('connected');
    } catch (error) {
      this.log(error instanceof Error ? error.message : String(error));
      this.onDisconnected(null);
    }
  }

  private onDisconnected(rpc: JsonRpc | null): void {
    if (rpc !== this.rpc && rpc !== null) {
      return;
    }
    this.rpc = null;
    this.sentText = null;
    this.listedText = null;
    this.listWaiters.splice(0).forEach((resume) => resume());
    this.connection.set('disconnected');
    // A few attempts, further and further apart; after that, the user decides.
    if (this.reconnects < MAX_RECONNECTS) {
      const delay = Math.min(1000 * 2 ** this.reconnects, 15_000);
      this.reconnects++;
      this.reconnectTimer = setTimeout(() => void this.connect(), delay);
    }
  }

  private listen(rpc: JsonRpc): void {
    // The server asks for the settings before every parse and analysis.
    rpc.onRequest('workspace/configuration', (params: { items?: unknown[] }) =>
      (params.items ?? [null]).map(() => toServerConfiguration(this.settings.values())),
    );
    for (const method of [
      'client/registerCapability',
      'client/unregisterCapability',
      'window/workDoneProgress/create',
      'window/showMessageRequest',
    ]) {
      rpc.onRequest(method, () => null);
    }
    // Asked only by a server that trusts its client; a browser has no paths to offer.
    rpc.onRequest('kind2/getDefaultKind2Path', () => '');
    rpc.onRequest('kind2/getDefaultZ3Path', () => '');

    rpc.onNotification('window/logMessage', (params: { message: string }) =>
      this.log(params.message),
    );
    rpc.onNotification('window/showMessage', (params: { type: number; message: string }) =>
      this.notify(params.message, params.type === 1 ? 'error' : 'info'),
    );
    rpc.onNotification(
      'textDocument/publishDiagnostics',
      (params: { uri: string; diagnostics: LspDiagnostic[] }) => {
        if (params.uri === URI) {
          this.setDiagnostics(params.diagnostics);
        }
      },
    );
    rpc.onNotification('kind2/updateComponents', () => void this.refreshComponents());

    type Update = [uri: string, name: string, values: string[]];
    rpc.onNotification('kind2/checkResultUpdate', ([, name, values]: Update) =>
      this.onUpdate('check', name, values),
    );
    rpc.onNotification('kind2/minimalCutSetResultUpdate', ([, name, values]: Update) =>
      this.onUpdate('minimalCutSet', name, values),
    );
    rpc.onNotification('kind2/realizabilityResultUpdate', ([, name, values]: Update) =>
      this.onUpdate('realizability', name, values),
    );
    // The answer to the request says the same as these.
    for (const method of [
      'kind2/checkComplete',
      'kind2/minimalCutSetComplete',
      'kind2/realizabilityComplete',
    ]) {
      rpc.onNotification(method, () => undefined);
    }
  }

  private log(message: string): void {
    this.serverLog.update((lines) => [...lines, message].slice(-MAX_LOG_LINES));
  }

  private setDiagnostics(diagnostics: LspDiagnostic[]): void {
    const problems: Problem[] = [];
    for (const diagnostic of diagnostics) {
      // Kind 2 announces itself in every run: keep the version, not the message.
      const version = /^kind2\s+(v\S+)$/i.exec(diagnostic.message.trim());
      if (version) {
        this.kindVersion.set(version[1]);
      } else {
        problems.push(toProblem(diagnostic));
      }
    }
    this.problems.set(problems);
  }

  // ==========================================================================
  // Program
  // ==========================================================================

  /**
   * Tells the server about a change of the program. Results computed for the
   * previous text no longer apply: running analyses are cancelled, and the
   * components come back as pending once the server has parsed the new text.
   */
  setText(text: string, replaced = false): void {
    if (text === this.text && !replaced) {
      return;
    }
    this.text = text;
    this.cancelAll();
    if (replaced) {
      this.components.set([]);
      this.listedText = null;
      this.problems.set([]);
      this.rawResults.clear();
      this.trace.set(null);
      this.traceError.set(null);
    }
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this.flush(), SYNC_DELAY_MS);
  }

  /** Sends the latest text now, so that the next request is about it. */
  private flush(): void {
    clearTimeout(this.syncTimer);
    if (this.rpc && this.sentText !== this.text) {
      this.sentText = this.text;
      this.rpc.notify('textDocument/didChange', {
        textDocument: { uri: URI, version: ++this.version },
        contentChanges: [{ text: this.text }],
      });
    }
  }

  private async refreshComponents(): Promise<void> {
    const rpc = this.rpc;
    if (!rpc) {
      return;
    }
    const seq = ++this.seq;
    const text = this.sentText;
    try {
      const answer = await rpc.request<string[]>('kind2/getComponents', [URI]);
      if (seq !== this.seq) {
        return;
      }
      const components = toComponents(
        answer.map((json) => JSON.parse(json) as WireComponent),
        URI,
      );
      // While the program does not parse, keep showing the last components.
      const broken =
        components.length === 0 &&
        this.text.trim() !== '' &&
        this.problems().some((p) => p.severity === 'error');
      if (!broken) {
        this.rawResults.clear();
        this.components.set(components);
      }
      this.listedText = text;
      this.listWaiters.splice(0).forEach((resume) => resume());
    } catch (error) {
      this.log(
        `Could not list the components: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Waits until the server has parsed the latest text and its components are
   * listed, so that an action taken right after typing is about what was typed.
   */
  private upToDate(): Promise<void> {
    this.flush();
    if (!this.rpc || this.listedText === this.text) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const resume = () => {
        clearTimeout(timer);
        resolve();
      };
      // The server gives a slow parse 20 seconds; do not wait forever either.
      const timer = setTimeout(() => {
        this.listWaiters = this.listWaiters.filter((waiter) => waiter !== resume);
        resolve();
      }, 25_000);
      this.listWaiters.push(resume);
    });
  }

  private component(name: string): KComponent | undefined {
    return this.components().find((component) => component.name === name);
  }

  // ==========================================================================
  // Analyses
  // ==========================================================================

  /** Checks the properties, the realizability or the minimal cut sets of a component. */
  analyze(analysis: Analysis, name: string): Promise<void> {
    const current = this.inProgress.get(name);
    if (current) {
      return current;
    }
    const run = this.runAnalysis(analysis, name).finally(() => this.inProgress.delete(name));
    this.inProgress.set(name, run);
    return run;
  }

  private async runAnalysis(analysis: Analysis, name: string): Promise<void> {
    const rpc = this.rpc;
    const component = this.component(name);
    if (!rpc || !component) {
      this.notify('Not connected to the Kind 2 server.', 'error');
      return;
    }
    const controller = new AbortController();
    this.running.set(name, controller);
    this.rawResults.delete(name);
    this.patch(name, (c) => ({ ...c, analyses: [], idleState: 'pending', running: true }));
    this.flush();
    try {
      const values = await rpc.request<string[]>(
        `kind2/${analysis}`,
        [URI, name, component.kind],
        controller.signal,
      );
      if (this.running.get(name) === controller) {
        this.apply(analysis, name, values);
      }
      this.patch(name, (c) => ({
        ...c,
        running: false,
        // Nothing to report counts as a success.
        idleState: c.analyses.length === 0 && c.idleState === 'pending' ? 'passed' : c.idleState,
      }));
    } catch (error) {
      const cancelled =
        controller.signal.aborted ||
        (error instanceof RpcError && error.code === REQUEST_CANCELLED);
      this.patch(name, (c) => ({
        ...c,
        running: false,
        analyses: [],
        idleState: cancelled ? 'stopped' : 'errored',
      }));
      if (!cancelled) {
        this.notify(error instanceof Error ? error.message : String(error), 'error');
      }
    } finally {
      if (this.running.get(name) === controller) {
        this.running.delete(name);
      }
    }
  }

  /**
   * Checks every component that no other component calls, one after the
   * other: what running Kind 2 on the whole file does.
   */
  async checkTopLevel(): Promise<void> {
    const batch = ++this.batch;
    await this.upToDate();
    if (batch !== this.batch) {
      return;
    }
    const top = topLevelComponents(this.text, this.components());
    if (top.length === 0) {
      this.notify(
        this.connection() === 'connected'
          ? 'There is nothing to check in this program.'
          : 'Not connected to the Kind 2 server.',
        'error',
      );
      return;
    }
    for (const component of top) {
      if (batch !== this.batch) {
        return;
      }
      await this.analyze('check', component.name);
    }
  }

  cancel(name: string): void {
    this.running.get(name)?.abort();
  }

  cancelAll(): void {
    this.batch++;
    for (const controller of this.running.values()) {
      controller.abort();
    }
  }

  private onUpdate(analysis: Analysis, name: string, values: string[]): void {
    if (this.running.has(name)) {
      this.apply(analysis, name, values);
    }
  }

  private apply(analysis: Analysis, name: string, values: string[]): void {
    this.rawResults.set(name, values);
    try {
      const results = values.map((json) => JSON.parse(json) as unknown);
      this.components.update((components) => {
        switch (analysis) {
          case 'check':
            return applyCheck(components, name, results as WireNodeResult[]);
          case 'realizability':
            return applyRealizability(components, results as WireNodeResult[]);
          case 'minimalCutSet':
            return applyCutSets(components, name, results as WireCutSets[]);
        }
      });
    } catch (error) {
      this.log(
        `Unexpected results for ${name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private patch(name: string, change: (component: KComponent) => KComponent): void {
    this.components.update((components) => patchComponent(components, name, change));
  }

  /** Shows the elements of an IVC (`-1`: the must set) or of a cut set in the editor. */
  select(component: string, analysis: KAnalysis, kind: 'ivc' | 'mcs', index: number): void {
    this.components.update((components) =>
      selectSet(components, component, analysis.id, kind, index),
    );
  }

  reveal(name: string): void {
    this.revealed.set({ name, seq: ++this.seq });
  }

  /**
   * Shows the results of a component as the server sent them. In VS Code,
   * "Raw Output" runs Kind 2 in a terminal; a browser has none.
   */
  async showRaw(name: string): Promise<void> {
    // Wait for the analysis that is running, or check if there are no results yet.
    await (this.inProgress.get(name) ??
      (this.rawResults.has(name) ? null : this.analyze('check', name)));
    const values = this.rawResults.get(name);
    if (values) {
      const results = values.map((json) => JSON.parse(json) as unknown);
      this.raw.set({ component: name, text: JSON.stringify(results, null, 2) });
    }
  }

  // ==========================================================================
  // Traces
  // ==========================================================================

  /** Simulates a component: lists its streams, or computes them from `inputs`. */
  async simulate(name: string, inputs: Record<string, unknown>[] = []): Promise<void> {
    const rpc = this.rpc;
    if (!rpc) {
      this.traceError.set('Not connected to the Kind 2 server.');
      return;
    }
    this.traceBusy.set(true);
    this.traceError.set(null);
    this.flush();
    try {
      const json = await rpc.request<string>('kind2/interpret', [
        URI,
        name,
        JSON.stringify(inputs),
      ]);
      const nodes = parseTrace(json);
      if (nodes.length === 0) {
        throw new Error(`Kind 2 could not simulate ${name}. See the problems in the Log tab.`);
      }
      const columns = columnCount(nodes) || this.columns();
      this.columns.set(columns);
      this.trace.set({
        mode: 'simulation',
        component: name,
        title: name,
        nodes: withColumns(nodes, columns),
      });
      this.traceOutdated.set(false);
    } catch (error) {
      this.traceError.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.traceBusy.set(false);
    }
  }

  /** Simulates the node annotated with `--%MAIN`, or else the last top-level node. */
  async simulateMain(): Promise<void> {
    this.traceBusy.set(true);
    await this.upToDate();
    this.traceBusy.set(false);
    const main = mainComponent(this.text, this.components());
    if (main) {
      await this.simulate(main.name);
    } else {
      this.traceError.set(
        this.connection() === 'connected'
          ? 'There is no node to simulate in this program.'
          : 'Not connected to the Kind 2 server.',
      );
    }
  }

  /** The components that can be simulated, for the node selector. */
  readonly simulatable = computed(() => this.components().filter(canSimulate));

  /** Runs the simulation again on the inputs in the table. */
  async runSimulation(): Promise<void> {
    const trace = this.trace();
    if (trace?.mode === 'simulation' && this.nonDeterministic().length === 0) {
      await this.simulate(trace.component, buildInputs(trace.nodes));
    }
  }

  setColumns(columns: number): void {
    if (!Number.isFinite(columns)) {
      return;
    }
    const count = Math.min(Math.max(Math.round(columns), 1), MAX_COLUMNS);
    this.columns.set(count);
    const trace = this.trace();
    if (trace?.mode === 'simulation') {
      this.trace.set({ ...trace, nodes: withColumns(trace.nodes, count) });
      this.traceOutdated.set(true);
    }
  }

  /** Sets one input of the main node. */
  setValue(streamIndex: number, step: number, value: StreamValue): void {
    const trace = this.trace();
    if (trace?.mode === 'simulation') {
      this.trace.set({ ...trace, nodes: withValue(trace.nodes, streamIndex, step, value) });
      this.traceOutdated.set(true);
      this.traceError.set(null);
    }
  }

  /** Shows the counterexample of a falsified property, or the witness of a reachable one. */
  async showTrace(
    component: string,
    analysis: KAnalysis | null,
    property: KProperty,
  ): Promise<void> {
    let nodes = flatten(property.trace?.[0]);
    if (nodes.length === 0 && this.rpc && analysis) {
      // Older servers do not put the trace in the results.
      const json = await this.rpc
        .request<string | null>('kind2/counterExample', [
          URI,
          component,
          analysis.abstract,
          analysis.concrete,
          property.name,
        ])
        .catch(() => null);
      nodes = parseTrace(json);
    }
    if (nodes.length === 0) {
      this.notify('No trace is available. Check the component again.', 'error');
      return;
    }
    this.traceError.set(null);
    this.trace.set({ mode: 'counterexample', component, title: property.name, nodes });
  }

  /** Finds a property by name and shows its trace: for the icons in the editor. */
  async showTraceOf(component: string, property: string): Promise<void> {
    for (const analysis of this.component(component)?.analyses ?? []) {
      const found = analysis.properties.find((p) => p.name === property && p.trace);
      if (found) {
        await this.showTrace(component, analysis, found);
        return;
      }
    }
  }

  /** Shows why a contract, the inputs or a type cannot be realized. */
  async showDeadlock(component: string, analysis: KAnalysis): Promise<void> {
    const json = await this.rpc
      ?.request<string | null>('kind2/deadlock', [URI, component, analysis.context ?? ''])
      .catch(() => null);
    const nodes = parseTrace(json);
    if (nodes.length === 0) {
      this.notify('No trace is available. Check realizability again.', 'error');
      return;
    }
    this.traceError.set(null);
    this.trace.set({
      mode: 'deadlock',
      component,
      title: `${component}: ${analysis.realizabilitySource}`,
      nodes,
    });
  }

  /** Turns the trace on display into a simulation with the same inputs. */
  editTrace(): void {
    const trace = this.trace();
    if (trace && trace.mode !== 'simulation' && this.component(trace.component)) {
      this.columns.set(Math.max(columnCount(trace.nodes), 1));
      this.trace.set({ ...trace, mode: 'simulation', title: trace.component });
      this.traceOutdated.set(false);
    }
  }

  closeTrace(): void {
    this.trace.set(null);
    this.traceError.set(null);
  }

  // ==========================================================================
  // Editor
  // ==========================================================================

  /** The declarations of the program, for the outline. */
  async symbols(): Promise<LspDocumentSymbol[]> {
    this.flush();
    const symbols = await this.rpc
      ?.request<LspDocumentSymbol[] | null>('textDocument/documentSymbol', {
        textDocument: { uri: URI },
      })
      .catch(() => null);
    return symbols ?? [];
  }

  /** Where the name at a position is declared. Line and column are 1-based. */
  async definition(line: number, column: number): Promise<LspLocation[]> {
    this.flush();
    const locations = await this.rpc
      ?.request<LspLocation[] | null>('textDocument/definition', {
        textDocument: { uri: URI },
        position: { line: line - 1, character: column - 1 },
      })
      .catch(() => null);
    return (locations ?? []).filter((location) => location.uri === URI);
  }
}
