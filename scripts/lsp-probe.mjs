#!/usr/bin/env node
/*
 * Checks a Kind 2 language server gateway: connects once, opens a small
 * program, checks it, simulates it, and prints what the server does.
 *
 *   node scripts/lsp-probe.mjs                                    # the local gateway
 *   node scripts/lsp-probe.mjs wss://kind.cs.uiowa.edu/app/lsp https://kind.cs.uiowa.edu
 *
 * The second argument is the origin of the page that would connect. A gateway
 * that does not allow it refuses the connection with HTTP 401.
 */
import process from 'node:process';

import { WebSocket } from 'ws';

const url = process.argv[2] ?? 'ws://localhost:3001/lsp';
const origin = process.argv[3] ?? 'http://localhost:4200';

/** The settings of the VS Code extension, with their defaults. */
const CONFIG = {
  kind2_path: '',
  output_dir: '',
  smt: {
    smt_solver: 'detect',
    smt_qe_solver: 'detect',
    smt_itp_solver: 'detect',
    check_sat_assume: true,
    mathsat_bin: 'mathsat',
    opensmt_bin: 'opensmt',
    smtinterpol_jar: 'smtinterpol.jar',
    bitwuzla_bin: 'bitwuzla',
    z3_bin: '',
    cvc5_bin: 'cvc5',
    yices_bin: 'yices',
    yices2_bin: 'yices-smt2',
  },
  ind: { ind_print_cex: false },
  ic3ia: { max: 2 },
  test: { testgen: false },
  certif: { certif: false },
  contracts: { compositional: false },
  ivc: false,
  ivc_must: false,
  ivc_all: false,
  ivc_uc_to: 0,
  ivc_categories: ['node_calls', 'contracts', 'equations', 'assertions', 'annotations'],
  minimize_program: 'no',
  mcs: false,
  mcs_all: false,
  mcs_categories: ['node_calls', 'contracts', 'equations', 'assertions', 'annotations'],
  timeout: 30,
  modules: [],
  modular: false,
  slice_nodes: true,
  check_reach: true,
  check_nonvacuity: true,
  check_subproperties: true,
  log_level: 'note',
  other_options: [],
};

const URI = 'inmemory://kind2/probe.lus';
const PROGRAM = [
  'node Counter(reset: bool) returns (c: int);',
  'let',
  '  c = 0 -> if reset then 0 else pre c + 1;',
  '  --%PROPERTY c >= 0;',
  'tel',
  '',
].join('\n');

const start = Date.now();
const print = (text) =>
  console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(5)}s  ${text}`);
const short = (value, length = 240) => String(value).replace(/\s+/g, ' ').slice(0, length);

// Never hang: the whole probe gets two minutes.
setTimeout(() => {
  print('gave up after 120 s');
  process.exit(1);
}, 120_000).unref();

const socket = new WebSocket(url, { origin, handshakeTimeout: 15_000 });

socket.on('unexpected-response', (_request, response) => {
  print(`connection refused: HTTP ${response.statusCode} ${response.statusMessage}`);
  if (response.statusCode === 401) {
    print(`the gateway does not allow pages from ${origin} (see KIND2_ALLOWED_ORIGINS)`);
  }
  process.exit(1);
});
socket.on('error', (error) => {
  print(`error: ${error.message}`);
  process.exit(1);
});
socket.on('close', (code, reason) => print(`closed: ${code} ${reason}`));

await new Promise((resolve) => socket.once('open', resolve));
print(`connected to ${url} as ${origin}`);

let nextId = 0;
const pending = new Map();
const waiting = [];
const send = (message) => socket.send(JSON.stringify({ jsonrpc: '2.0', ...message }));
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    send({ id, method, params });
  });
const notified = (method, timeout) =>
  new Promise((resolve) => {
    waiting.push({ method, resolve });
    setTimeout(resolve, timeout);
  });

socket.on('message', (data) => {
  const message = JSON.parse(data.toString());
  const { method, params } = message;
  if (method && message.id !== undefined) {
    // A request from the server.
    print(`server asks: ${method}`);
    const result =
      method === 'workspace/configuration'
        ? params.items.map(() => CONFIG)
        : method.startsWith('kind2/getDefault')
          ? ''
          : null;
    send({ id: message.id, result });
  } else if (method) {
    if (method === 'window/logMessage') {
      print(`log: ${short(params.message, 160)}`);
    } else if (method === 'window/showMessage') {
      print(`message: ${short(params.message, 400)}`);
    } else if (method === 'textDocument/publishDiagnostics') {
      const list = params.diagnostics.map(
        (d) => `[${['', 'error', 'warning', 'info', 'hint'][d.severity]}] ${d.message.trim()}`,
      );
      print(`diagnostics: ${short(list.join(' | '), 400)}`);
    } else if (!method.endsWith('ResultUpdate')) {
      print(`notification: ${method}`);
    }
    const index = waiting.findIndex((waiter) => waiter.method === method);
    if (index >= 0) {
      waiting.splice(index, 1)[0].resolve(params);
    }
  } else if (pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) {
      reject(new Error(message.error.message));
    } else {
      resolve(message.result);
    }
  }
});

const attempt = (promise) => promise.catch((error) => `ERROR ${error.message}`);

const init = await request('initialize', {
  processId: null,
  rootUri: null,
  capabilities: { workspace: { configuration: true } },
});
print(`initialize: ${JSON.stringify(init.capabilities)}`);
send({ method: 'initialized', params: {} });

send({
  method: 'textDocument/didOpen',
  params: { textDocument: { uri: URI, languageId: 'lustre', version: 1, text: PROGRAM } },
});
// In safe mode, a parse starts a container: give it time.
await notified('kind2/updateComponents', 40_000);

const components = await attempt(request('kind2/getComponents', [URI]));
print(`components: ${short(JSON.stringify(components))}`);

if (Array.isArray(components) && components.length > 0) {
  const check = await attempt(request('kind2/check', [URI, 'Counter', 'nodeDecl']));
  print(
    `check: ${short(
      typeof check === 'string'
        ? check
        : check
            .map((json) => JSON.parse(json))
            .map((node) =>
              node.analyses.flatMap((a) => a.properties.map((p) => `${p.name}=${p.answer.value}`)),
            )
            .flat()
            .join(', '),
    )}`,
  );
  const steps = JSON.stringify([{ reset: false }, { reset: false }, { reset: true }]);
  const trace = await attempt(request('kind2/interpret', [URI, 'Counter', steps]));
  if (trace.startsWith('ERROR')) {
    print(`simulate: ${short(trace)}`);
  } else {
    const output = JSON.parse(trace)[0].streams.find((stream) => stream.name === 'c');
    print(
      `simulate: c = ${output.instantValues.map((pair) => pair[1]).join(', ')}  (expected 0, 1, 0)`,
    );
  }
}

socket.close();
setTimeout(() => process.exit(0), 300);
