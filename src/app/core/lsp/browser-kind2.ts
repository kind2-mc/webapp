/**
 * Kind 2 in WebAssembly, in a Web Worker, with cvc5 or Z3 in WebAssembly as
 * its solver (public/kind2/, built by scripts/build-kind2-wasm.sh). The
 * solver is the one of `--smt_solver` in the arguments: cvc5 unless Z3.
 *
 *   const run = runKind2(['-ijson', '--lus_main', 'top', '/input.lus'],
 *     { '/input.lus': program }, (object) => console.log(object.objectType));
 *   await run.done;   // { code: 0, stopped: false }: the exit code of Kind 2
 *   run.stop();
 */

/** An object of the JSON output of Kind 2: `{ objectType: 'property', ... }`. */
export interface KObject {
  objectType: string;
  [key: string]: unknown;
}

export interface Kind2Run {
  done: Promise<{ code: number; stopped: boolean }>;
  stop(): void;
}

const BASE = 'kind2/';

let stamp: Promise<string> | undefined;

/**
 * The build of public/kind2/ (`build` in versions.json), asked of the server
 * each time the page loads. It goes in the URL of every file loaded from
 * there, so that a browser does not keep the files of an older build in its
 * cache: they keep their names from one build to the next.
 */
function build(): Promise<string> {
  stamp ??= fetch(BASE + 'versions.json', { cache: 'no-cache' })
    .then((response) => (response.ok ? response.json() : {}))
    .then((versions: { build?: unknown }) =>
      typeof versions.build === 'string' ? versions.build : '',
    )
    .catch(() => '');
  return stamp;
}

/** The URL of a file of public/kind2/, for the build `version`. */
function url(name: string, version: string): string {
  return BASE + name + (version ? '?v=' + encodeURIComponent(version) : '');
}

export type Solver = 'cvc5' | 'z3';

const modules: Partial<Record<Solver, Promise<WebAssembly.Module>>> = {};

/**
 * kind2-cvc5.wasm (22 MB) or kind2-z3.wasm, fetched when a run first needs
 * it and compiled once for every run.
 */
export function solverModule(solver: Solver): Promise<WebAssembly.Module> {
  modules[solver] ??= build()
    .then((version) => fetch(url(`kind2-${solver}.wasm`, version)))
    .then((response) => {
      if (!response.ok) {
        throw new Error(
          `Kind 2 in WebAssembly is not available with ${solver} (${response.status}).`,
        );
      }
      return response.arrayBuffer();
    })
    .then((bytes) => WebAssembly.compile(bytes))
    .catch((error: unknown) => {
      delete modules[solver];
      throw error;
    });
  return modules[solver];
}

/** The solver of the arguments of Kind 2: that of --smt_solver, Z3 or cvc5 */
export function solverOf(args: string[]): Solver {
  const i = args.indexOf('--smt_solver');
  return i >= 0 && args[i + 1]?.toLowerCase() === 'z3' ? 'z3' : 'cvc5';
}

/**
 * Splits the incremental JSON of Kind 2 (`-ijson`: objects one after the
 * other) into its objects, as the text comes.
 *
 *   const stream = new ObjectStream((o) => seen.push(o));
 *   stream.push('{"objectType" : "log", "va');
 *   stream.push('lue" : "kind2 v3.0.0"}\n\n{');   // seen: [{ objectType: 'log', ... }]
 */
export class ObjectStream {
  private text = '';
  private scanned = 0;
  private depth = 0;
  private inString = false;
  private escaped = false;

  constructor(private readonly onObject: (object: KObject) => void) {}

  push(chunk: string): void {
    this.text += chunk;
    let start = 0;
    for (let i = this.scanned; i < this.text.length; i++) {
      const c = this.text[i];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === '\\') this.escaped = true;
        else if (c === '"') this.inString = false;
      } else if (c === '"') {
        this.inString = true;
      } else if (c === '{' || c === '[') {
        if (this.depth === 0) start = i;
        this.depth++;
      } else if (c === '}' || c === ']') {
        this.depth--;
        if (this.depth === 0) {
          const value = this.parse(this.text.slice(start, i + 1));
          if (value) this.onObject(value);
          this.text = this.text.slice(i + 1);
          i = -1;
          start = 0;
        }
      } else if (this.depth === 0 && c.trim()) {
        // Outside an object: not JSON (a message of the runtime), dropped
      }
    }
    this.scanned = this.text.length;
    if (this.depth === 0) {
      this.text = '';
      this.scanned = 0;
    }
  }

  private parse(text: string): KObject | null {
    try {
      const value: unknown = JSON.parse(text);
      return value && typeof value === 'object' && 'objectType' in value
        ? (value as KObject)
        : null;
    } catch {
      return null;
    }
  }
}

/**
 * Runs Kind 2 once. `files` are the files it reads, by path; `onObject` gets
 * each object of its JSON output (`-ijson`), and `onError` what it writes to
 * its standard error.
 */
export function runKind2(
  args: string[],
  files: Record<string, string>,
  onObject: (object: KObject) => void,
  onError: (text: string) => void = () => undefined,
): Kind2Run {
  let worker: Worker | undefined;
  let ended = false;
  const stream = new ObjectStream(onObject);
  let finish: (result: { code: number; stopped: boolean }) => void = () => undefined;
  const done = new Promise<{ code: number; stopped: boolean }>((resolve) => (finish = resolve));
  const end = (result: { code: number; stopped: boolean }) => {
    ended = true;
    worker?.terminate();
    finish(result);
    finish = () => undefined;
  };
  const start = (version: string, module: WebAssembly.Module) => {
    if (ended) return;
    worker = new Worker(url('worker.js', version));
    worker.onmessage = ({
      data,
    }: MessageEvent<{ type: string; fd?: number; text?: string; code?: number }>) => {
      if (data.type === 'output') {
        if (data.fd === 2) onError(data.text ?? '');
        else stream.push(data.text ?? '');
      } else if (data.type === 'exit') {
        end({ code: data.code ?? 1, stopped: false });
      }
    };
    worker.onerror = (event) => {
      onError(event.message || 'Kind 2 failed in the browser.');
      end({ code: 1, stopped: false });
    };
    worker.postMessage({ args, files, solver, module, version });
  };
  const solver = solverOf(args);
  Promise.all([build(), solverModule(solver)]).then(
    ([version, module]) => start(version, module),
    (error: unknown) => {
      onError(error instanceof Error ? error.message : String(error));
      end({ code: 1, stopped: false });
    },
  );
  return { done, stop: () => end({ code: 1, stopped: true }) };
}
