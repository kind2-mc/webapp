import { KObject, runKind2 } from './browser-kind2';
import { REQUEST_CANCELLED, RpcSocket } from './json-rpc';

/**
 * The Kind 2 language server, in the page: what kind2-language-server does
 * with native Kind 2, done with Kind 2 in WebAssembly (browser-kind2.ts). It
 * speaks the same JSON-RPC, so `Kind2` talks to it as to the server, through
 * a socket that never leaves the page:
 *
 *   const rpc = new JsonRpc(new BrowserServer());
 *   await rpc.request('kind2/check', [uri, 'top', 'nodeDecl']);   // results of node top
 *
 * Kind 2 reads the program from the file /input.lus. Its arguments are those
 * of the server (Kind2LanguageServer.getCheckKind2Api, with the settings of
 * `workspace/configuration`), with cvc5 or Z3 as the solver: the two here.
 */

const INPUT = '/input.lus';
const INPUTS = '/inputs.json';

type Config = Record<string, unknown> & {
  smt?: {
    check_sat_assume?: boolean;
    smt_solver?: string;
    smt_qe_solver?: string;
    smt_itp_solver?: string;
  };
  ind?: { ind_print_cex?: boolean };
  ic3ia?: { max?: number };
  contracts?: { compositional?: boolean };
};

type Analysis = 'check' | 'minimalCutSet' | 'realizability';

/** An analysis of a node in the results: its analysisStart, then what came until analysisStop. */
interface NodeAnalysis {
  start: KObject;
  properties: KObject[];
  realizability?: KObject;
}

const LOG_LEVELS: Record<string, string> = {
  OFF: '-qq',
  FATAL: '-q',
  ERROR: '-s',
  INFO: '-v',
  DEBUG: '-vv',
  TRACE: '-vvv',
};

/** LSP symbol kinds of the components (Kind2LanguageServer.documentSymbol) */
const SYMBOL_KINDS: Record<string, number> = {
  typeDecl: 5,
  constDecl: 14,
  paramDecl: 14,
  node: 6,
  function: 12,
  contract: 11,
  lemma: 12,
};

/** The components that can be analyzed (Kind2LanguageServer.getComponents) */
const COMPONENT_KINDS = new Set([
  'node',
  'function',
  'typeDecl',
  'constDecl',
  'paramDecl',
  'lemma',
]);

/** The arguments of Kind 2 for the settings of the client (Kind2Api.getOptions) */
export function presetArgs(config: Config): string[] {
  const args = ['-ijson'];
  const level = String(config['log_level'] ?? 'note').toUpperCase();
  if (LOG_LEVELS[level]) args.push(LOG_LEVELS[level]);
  args.push('--smt_solver', browserSolver(config.smt?.smt_solver));
  // Kind 2 detects these when they are not given.
  const qe = browserChoice(config.smt?.smt_qe_solver, ['cvc5', 'Z3']);
  if (qe) args.push('--smt_qe_solver', qe);
  const itp = browserChoice(config.smt?.smt_itp_solver, ['cvc5qe', 'Z3qe']);
  if (itp) args.push('--smt_itp_solver', itp);
  return args;
}

/** The choice among those in the browser, whatever its case; undefined for detect or another. */
function browserChoice(chosen: string | undefined, choices: string[]): string | undefined {
  return choices.find((choice) => choice.toLowerCase() === chosen?.toLowerCase());
}

/**
 * The solver of a run in the browser: Z3 if it is the one chosen, cvc5
 * otherwise, as the others are not in the browser.
 */
export function browserSolver(chosen: string | undefined): 'cvc5' | 'Z3' {
  return chosen?.toLowerCase() === 'z3' ? 'Z3' : 'cvc5';
}

/**
 * The arguments for an analysis of a component, of kind `nodeDecl`,
 * `lemmaDecl`, `constDecl`, `paramDecl` or `typeDecl`.
 *
 *   checkArgs(config, 'top', 'nodeDecl')
 *   // ['-ijson', '--smt_solver', 'cvc5', '--ivc', 'false', ..., '--timeout', '60', '--lus_main', 'top']
 */
export function checkArgs(config: Config, name: string, kind: string): string[] {
  const args = presetArgs(config);
  const flag = (option: string, value: unknown) => {
    if (value !== undefined && value !== null) args.push(option, String(value));
  };
  flag('--ivc', config['ivc']);
  for (const category of (config['ivc_categories'] as string[] | undefined) ?? []) {
    flag('--ivc_category', category);
  }
  flag('--ivc_all', config['ivc_all']);
  flag('--ivc_must_set', config['ivc_must']);
  flag('--ivc_uc_timeout', config['ivc_uc_to']);
  flag('--minimize_program', config['minimize_program']);
  for (const category of (config['mcs_categories'] as string[] | undefined) ?? []) {
    flag('--mcs_category', category);
  }
  flag('--mcs_all', config['mcs_all']);
  if (config.smt?.check_sat_assume === false) flag('--check_sat_assume', false);
  if (config.ind?.ind_print_cex) flag('--ind_print_cex', true);
  if (config.ic3ia?.max !== undefined && config.ic3ia.max !== 2)
    flag('--ic3ia_max', config.ic3ia.max);
  if (config.contracts?.compositional) flag('--compositional', true);
  if (Number(config['timeout'] ?? 0) !== 0) flag('--timeout', config['timeout']);
  for (const module of (config['modules'] as string[] | undefined) ?? []) flag('--enable', module);
  if (config['modular']) flag('--modular', true);
  if (config['slice_nodes'] === false) flag('--slice_nodes', false);
  if (config['check_reach'] === false) flag('--check_reach', false);
  if (config['check_nonvacuity'] === false) flag('--check_nonvacuity', false);
  if (config['check_subproperties'] === false) flag('--check_subproperties', false);
  args.push(...((config['other_options'] as string[] | undefined) ?? []));
  switch (kind) {
    case 'constDecl':
    case 'paramDecl':
      flag('--lus_main_const', name);
      break;
    case 'typeDecl':
      flag('--lus_main_type', name);
      break;
    default:
      flag('--lus_main', name);
  }
  return args;
}

/** A log of Kind 2 as an LSP diagnostic (Kind2LanguageServer.logToDiagnostic) */
export function logToDiagnostic(log: KObject): object | null {
  const level = String(log['level'] ?? '');
  const severity = ['off', 'fatal', 'error'].includes(level)
    ? 1
    : level === 'warn'
      ? 2
      : ['note', 'info', 'debug', 'trace'].includes(level)
        ? 3
        : null;
  if (severity === null) return null;
  const line = Number(log['line']);
  const column = Number(log['column']);
  const range =
    Number.isFinite(line) && log['line'] !== undefined
      ? { start: { line: line - 1, character: column - 1 }, end: { line, character: 0 } }
      : { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  return {
    range,
    severity,
    source: `Kind 2: ${log['source'] ?? ''}`,
    message: String(log['value'] ?? ''),
  };
}

/**
 * The results of an analysis as the server sends them, from the objects of
 * Kind 2 so far (Kind2LanguageServer.handleCheckResult and the others).
 */
export function nodeResults(analysis: Analysis, objects: KObject[], uri: string): string[] {
  const withUri = (object: KObject) =>
    object['file'] === undefined || object['file'] === INPUT ? { ...object, file: uri } : object;
  if (analysis === 'minimalCutSet') {
    const mcs = objects.filter((o) => o.objectType === 'modelElementSet' && o['class'] === 'mcs');
    return [JSON.stringify({ mcsAnalysis: mcs })];
  }
  const ivcs = objects.filter((o) => o.objectType === 'modelElementSet' && o['class'] === 'ivc');
  const must = objects.find((o) => o.objectType === 'modelElementSet' && o['class'] === 'must');
  // Analyses are filed under their node at analysisStop, in order
  const byNode = new Map<string, NodeAnalysis[]>();
  let current: NodeAnalysis | null = null;
  for (const object of objects) {
    if (object.objectType === 'analysisStart') {
      current = { start: object, properties: [] };
    } else if (object.objectType === 'property' && current) {
      current.properties.push(object);
    } else if (object.objectType === 'realizabilityCheck' && current) {
      current.realizability = object;
    } else if (object.objectType === 'analysisStop' && current) {
      const top = String(current.start['top']);
      byNode.set(top, [...(byNode.get(top) ?? []), current]);
      current = null;
    }
  }
  return [...byNode].map(([name, analyses]) =>
    JSON.stringify({
      name,
      analyses: analyses.map(({ start, properties, realizability }) => {
        const { objectType: _, ...fields } = start;
        if (analysis === 'realizability') {
          const result = realizability?.['result'];
          return result === 'realizable' || result === 'unrealizable'
            ? {
                ...fields,
                realizabilityResult: result,
                ...(result === 'unrealizable'
                  ? {
                      conflictingSet: (realizability?.['conflictingSet'] as { nodes?: unknown })
                        ?.nodes,
                    }
                  : {}),
              }
            : fields;
        }
        return {
          ...fields,
          properties: properties.map(withUri),
          ...(ivcs.length ? { ivcAnalysis: ivcs } : {}),
          ...(must ? { ivcMust: must } : {}),
        };
      }),
    }),
  );
}

/** The name at a position of the text, letters, digits and _ (Kind2LanguageServer.getSymbolName) */
function nameAt(text: string, line: number, character: number): string {
  const row = text.split(/\r\n|\r|\n/)[line] ?? '';
  const word = /[A-Za-z0-9_]/;
  let i = character;
  while (i >= 0 && word.test(row[i] ?? '')) i--;
  let j = character + 1;
  while (j < row.length && word.test(row[j])) j++;
  return row.slice(i + 1, j);
}

function rangeOf(o: KObject) {
  return {
    start: { line: Number(o['startLine']) - 1, character: Number(o['startColumn']) - 1 },
    end: { line: Number(o['endLine']) - 1, character: Number(o['endColumn']) - 1 },
  };
}

interface Message {
  jsonrpc: '2.0';
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

class Cancelled extends Error {
  readonly code = REQUEST_CANCELLED;
}

export class BrowserServer implements RpcSocket {
  private readonly messageListeners: ((event: { data: unknown }) => void)[] = [];
  private readonly closeListeners: (() => void)[] = [];
  private closed = false;

  private uri = '';
  private text = '';
  private version = 0;
  /** The objects of the last parse, when it is done. */
  private parse: Promise<KObject[]> = Promise.resolve([]);
  private stopParse: () => void = () => undefined;
  /** Requests in progress, to cancel them. */
  private readonly running = new Map<number | string, () => void>();
  /** The analyses of each component, for its deadlocks. */
  private readonly realizability = new Map<string, NodeAnalysis[]>();

  private nextId = 1;
  private readonly pending = new Map<number, (value: unknown) => void>();

  // --- The socket ----------------------------------------------------------

  send(data: string): void {
    void this.receive(JSON.parse(data) as Message);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopParse();
    this.running.forEach((stop) => stop());
    this.closeListeners.forEach((listener) => listener());
  }

  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close', listener: () => void): void;
  addEventListener(type: 'message' | 'close', listener: (event: { data: unknown }) => void): void {
    if (type === 'message') this.messageListeners.push(listener);
    else this.closeListeners.push(listener as () => void);
  }

  private emit(message: Message): void {
    // As from a socket: later, never during the call that caused it
    setTimeout(() => {
      if (!this.closed) {
        const data = JSON.stringify(message);
        this.messageListeners.forEach((listener) => listener({ data }));
      }
    });
  }

  private notify(method: string, params: unknown): void {
    this.emit({ jsonrpc: '2.0', method, params });
  }

  private request<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    this.emit({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve) => this.pending.set(id, resolve as (value: unknown) => void));
  }

  private log(message: string): void {
    this.notify('window/logMessage', { type: 3, message });
  }

  private async receive(message: Message): Promise<void> {
    if (!message.method) {
      // An answer to a request of the server
      if (typeof message.id === 'number') {
        this.pending.get(message.id)?.(message.result);
        this.pending.delete(message.id);
      }
      return;
    }
    if (message.id === undefined || message.id === null) {
      this.handleNotification(message.method, message.params);
      return;
    }
    try {
      const result = await this.handleRequest(message.method, message.params, message.id);
      this.emit({ jsonrpc: '2.0', id: message.id, result: result ?? null });
    } catch (error) {
      this.emit({
        jsonrpc: '2.0',
        id: message.id,
        error: {
          code: error instanceof Cancelled ? REQUEST_CANCELLED : -32603,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    } finally {
      this.running.delete(message.id);
    }
  }

  // --- Notifications -------------------------------------------------------

  private handleNotification(method: string, params: unknown): void {
    switch (method) {
      case 'textDocument/didOpen': {
        const { textDocument } = params as { textDocument: { uri: string; text: string } };
        this.uri = textDocument.uri;
        this.realizability.clear();
        this.update(textDocument.text);
        break;
      }
      case 'textDocument/didChange': {
        const { contentChanges } = params as { contentChanges: { text: string }[] };
        this.update(contentChanges[0]?.text ?? this.text);
        break;
      }
      case '$/cancelRequest':
        this.running.get((params as { id: number | string }).id)?.();
        break;
    }
  }

  /** A new text: it is parsed, which gives the problems and the components. */
  private update(text: string): void {
    this.text = text;
    const version = ++this.version;
    this.stopParse();
    let stop: () => void = () => undefined;
    this.stopParse = () => stop();
    this.parse = (async () => {
      const config = await this.configuration();
      if (version !== this.version) return [];
      this.log('parsing...');
      const objects: KObject[] = [];
      const run = runKind2(
        [...presetArgs(config), '--only_parse', 'true', '--lsp', 'true', INPUT],
        { [INPUT]: text },
        (object) => objects.push(object),
        (error) => this.log(error),
      );
      stop = run.stop;
      const { stopped } = await run.done;
      if (stopped || version !== this.version) return [];
      this.publishDiagnostics(objects);
      this.log('parsing done.');
      this.notify('kind2/updateComponents', [this.uri]);
      return objects;
    })();
  }

  private publishDiagnostics(objects: KObject[]): void {
    const diagnostics = objects
      .filter((o) => o.objectType === 'log')
      .map(logToDiagnostic)
      .filter((d) => d !== null);
    this.notify('textDocument/publishDiagnostics', { uri: this.uri, diagnostics });
  }

  private async configuration(): Promise<Config> {
    const [config] = await this.request<Config[]>('workspace/configuration', {
      items: [{ section: 'kind2' }],
    });
    return config ?? {};
  }

  /** The components of the last parse, when it is done. */
  private async components(): Promise<KObject[]> {
    const objects = await this.parse;
    return objects.filter((o) => o.objectType === 'lsp');
  }

  // --- Requests ------------------------------------------------------------

  private async handleRequest(
    method: string,
    params: unknown,
    id: number | string,
  ): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return {
          capabilities: {
            textDocumentSync: { openClose: true, change: 1 },
            documentSymbolProvider: true,
            definitionProvider: true,
          },
          serverInfo: { name: 'Kind 2 in the browser' },
        };
      case 'shutdown':
        return null;
      case 'kind2/getComponents':
        return (await this.components())
          .filter((o) => COMPONENT_KINDS.has(String(o['kind'])))
          .map((o) => JSON.stringify({ ...o, file: this.uri }));
      case 'textDocument/documentSymbol':
        return (await this.components()).map((o) => ({
          name: o['name'],
          kind: SYMBOL_KINDS[String(o['kind'])] ?? 13,
          range: rangeOf(o),
          selectionRange: rangeOf(o),
        }));
      case 'textDocument/definition': {
        const { position } = params as { position: { line: number; character: number } };
        const name = nameAt(this.text, position.line, position.character);
        return (await this.components())
          .filter((o) => o['name'] === name)
          .map((o) => ({ uri: this.uri, range: rangeOf(o) }));
      }
      case 'kind2/check':
      case 'kind2/minimalCutSet':
      case 'kind2/realizability': {
        const [, name, kind] = params as [string, string, string];
        return this.analyze(method.slice('kind2/'.length) as Analysis, name, kind, id);
      }
      case 'kind2/interpret': {
        const [, main, inputs] = params as [string, string, string];
        return this.interpret(main, inputs, id);
      }
      case 'kind2/counterExample':
        // The traces are in the results of the check
        return null;
      case 'kind2/deadlock': {
        const [, component, context] = params as [string, string, string];
        const analysis = this.realizability
          .get(component)
          ?.find((a) => String(a.start['context'] ?? '') === context);
        const trace = analysis?.realizability?.['deadlockingTrace'];
        return trace === undefined ? null : JSON.stringify(trace, null, 2);
      }
      default:
        throw new Error(`Unhandled method ${method}`);
    }
  }

  private async analyze(analysis: Analysis, name: string, kind: string, id: number | string) {
    this.log(`Checking component ${name}...`);
    const version = this.version;
    const config = await this.configuration();
    const args = checkArgs(config, name, kind);
    if (analysis === 'minimalCutSet') args.push('--enable', 'MCS');
    if (analysis === 'realizability') args.push('--enable', 'CONTRACTCK');
    const objects: KObject[] = [];
    const update = `kind2/${analysis}ResultUpdate`;
    const run = runKind2(
      [...args, INPUT],
      { [INPUT]: this.text },
      (object) => {
        objects.push(object);
        if (['analysisStop', 'modelElementSet', 'postAnalysisEnd'].includes(object.objectType)) {
          this.notify(update, [this.uri, name, nodeResults(analysis, objects, this.uri)]);
        }
      },
      (error) => this.log(error),
    );
    this.running.set(id, run.stop);
    const { stopped } = await run.done;
    if (stopped) throw new Cancelled('Cancelled');
    if (version === this.version) {
      const logs = objects.filter((o) => o.objectType === 'log');
      if (logs.length) this.publishDiagnostics(logs);
    }
    if (analysis === 'realizability') this.keepRealizability(objects);
    this.notify(`kind2/${analysis}Complete`, [this.uri, name]);
    return nodeResults(analysis, objects, this.uri);
  }

  /** The realizability analyses of each node, for kind2/deadlock */
  private keepRealizability(objects: KObject[]): void {
    let current: NodeAnalysis | null = null;
    for (const object of objects) {
      if (object.objectType === 'analysisStart') current = { start: object, properties: [] };
      else if (object.objectType === 'realizabilityCheck' && current)
        current.realizability = object;
      else if (object.objectType === 'analysisStop' && current) {
        const top = String(current.start['top']);
        const kept = (this.realizability.get(top) ?? []).filter(
          (a) => a.start['context'] !== current?.start['context'],
        );
        this.realizability.set(top, [...kept, current]);
        current = null;
      }
    }
  }

  private async interpret(main: string, inputs: string, id: number | string): Promise<string> {
    const config = await this.configuration();
    let trace: unknown;
    const errors: string[] = [];
    const run = runKind2(
      [
        ...presetArgs(config),
        '--lus_main',
        main,
        '--enable',
        'interpreter',
        '--interpreter_input_file',
        INPUTS,
        INPUT,
      ],
      { [INPUT]: this.text, [INPUTS]: inputs },
      (object) => {
        if ('trace' in object) trace = object['trace'];
        else if (
          object.objectType === 'log' &&
          ['error', 'fatal'].includes(String(object['level']))
        ) {
          errors.push(String(object['value']));
        }
      },
      (error) => errors.push(error),
    );
    this.running.set(id, run.stop);
    const { stopped } = await run.done;
    if (stopped) throw new Cancelled('Cancelled');
    if (trace === undefined) {
      throw new Error(`Error running the Kind 2 interpreter: ${errors.join('\n') || 'no output'}`);
    }
    return JSON.stringify(trace);
  }
}
