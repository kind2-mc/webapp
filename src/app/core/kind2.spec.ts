import { TestBed } from '@angular/core/testing';

import { KIND_ENVIRONMENT } from './config';
import { Kind2 } from './kind2';
import { WireInterpretation } from './lsp/protocol';
import { componentStates } from './model';
import { Settings } from './settings';

const URI = 'inmemory://kind2/program.lus';

interface Sent {
  id?: number;
  method?: string;
  params?: any;
  result?: unknown;
}

/** A WebSocket whose other end is the test, playing the language server. */
class FakeServer {
  static last: FakeServer;
  readonly sent: Sent[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  private listeners: Record<string, ((event: { data: unknown }) => void)[]> = {};

  constructor(readonly url: string) {
    FakeServer.last = this;
    queueMicrotask(() => this.onopen?.());
  }
  send(data: string): void {
    const message = JSON.parse(data) as Sent;
    this.sent.push(message);
    if (message.method === 'initialize') {
      this.answer(message, { capabilities: {} });
    }
  }
  close(): void {
    this.emit('close');
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }

  // --- what the server does ---
  emit(type: string, data?: unknown): void {
    for (const listener of this.listeners[type] ?? []) {
      listener({ data });
    }
  }
  receive(message: object): void {
    this.emit('message', JSON.stringify({ jsonrpc: '2.0', ...message }));
  }
  answer(request: Sent, result: unknown): void {
    this.receive({ id: request.id, result });
  }
  fail(request: Sent, code: number, message: string): void {
    this.receive({ id: request.id, error: { code, message } });
  }
  /** The last request of a method that was sent. */
  request(method: string): Sent {
    const found = this.sent.filter((message) => message.method === method).at(-1);
    if (!found) {
      throw new Error(`no ${method} was sent; sent: ${this.sent.map((m) => m.method).join(', ')}`);
    }
    return found;
  }
  sentMethods(): (string | undefined)[] {
    return this.sent.map((message) => message.method);
  }
}

const COMPONENTS = [
  { kind: 'node', name: 'Counter', imported: 'false', startLine: 1, endLine: 4, file: URI },
  { kind: 'node', name: 'Top', imported: 'false', startLine: 5, endLine: 9, file: URI },
].map((component) => JSON.stringify(component));

const CODE = [
  'node Counter(reset: bool) returns (c: int);',
  'let',
  '  c = 0 -> if reset then 0 else pre c + 1;',
  'tel',
  'node Top(reset: bool) returns (ok: bool);',
  'let',
  '  ok = Counter(reset) >= 0;',
  '  --%PROPERTY ok;',
  'tel',
].join('\n');

const CHECK = [
  JSON.stringify({
    name: 'Top',
    analyses: [
      {
        abstract: [],
        concrete: ['Counter'],
        properties: [{ name: 'p', line: 8, column: 3, answer: { value: 'valid' } }],
      },
    ],
  }),
];

describe('Kind2', () => {
  let kind2: Kind2;
  let server: FakeServer;
  const messages: string[] = [];
  /** Lets the promises and timers in progress finish. */
  const settle = () => vi.advanceTimersByTimeAsync(1);

  async function connected(): Promise<void> {
    kind2.start(CODE);
    await settle();
    server = FakeServer.last;
    server.receive({ method: 'kind2/updateComponents', params: URI });
    await settle();
    server.answer(server.request('kind2/getComponents'), COMPONENTS);
    await settle();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeServer);
    localStorage.clear();
    messages.length = 0;
    TestBed.configureTestingModule({
      providers: [
        { provide: KIND_ENVIRONMENT, useValue: { apiUrl: '/api/', lspUrl: 'ws://test/lsp' } },
      ],
    });
    kind2 = TestBed.inject(Kind2);
    kind2.notify = (text) => messages.push(text);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('connects, opens the program and lists its components', async () => {
    await connected();
    expect(server.url).toBe('ws://test/lsp');
    expect(server.sentMethods().slice(0, 3)).toEqual([
      'initialize',
      'initialized',
      'textDocument/didOpen',
    ]);
    expect(server.request('textDocument/didOpen').params.textDocument).toMatchObject({
      uri: URI,
      languageId: 'lustre',
      text: CODE,
    });
    expect(kind2.connection()).toBe('connected');
    expect(kind2.components().map((c) => [c.name, c.line])).toEqual([
      ['Counter', 1],
      ['Top', 5],
    ]);
  });

  it('answers the server with the settings of the user', async () => {
    TestBed.inject(Settings).set('modular', true);
    await connected();
    server.receive({
      id: 'c1',
      method: 'workspace/configuration',
      params: { items: [{ section: 'kind2' }] },
    });
    await settle();
    const answer = server.sent.find((message) => (message as { id?: unknown }).id === 'c1') as {
      result: any[];
    };
    expect(answer.result[0]).toMatchObject({ modular: true, contracts: { compositional: false } });
  });

  it('checks a specific component and shows the results as they come', async () => {
    await connected();
    const done = kind2.analyze('check', 'Top');
    await settle();
    expect(server.request('kind2/check').params).toEqual([URI, 'Top', 'nodeDecl']);
    expect(componentStates(kind2.components()[1])).toEqual(['running']);
    expect(kind2.busy()).toBe(true);

    server.receive({ method: 'kind2/checkResultUpdate', params: [URI, 'Top', CHECK] });
    expect(kind2.components()[1].analyses[0].properties[0].state).toBe('passed');

    server.answer(server.request('kind2/check'), CHECK);
    await done;
    expect(componentStates(kind2.components()[1])).toEqual(['passed']);
    expect(kind2.summary()).toEqual({ passed: 1, failed: 0, unknown: 0 });
    expect(kind2.markers().find((marker) => marker.line === 8)?.state).toBe('passed');
  });

  it('checks only the top-level nodes from the Check button', async () => {
    await connected();
    const done = kind2.checkTopLevel();
    await settle();
    server.answer(server.request('kind2/check'), CHECK);
    await done;
    const checked = server.sent
      .filter((message) => message.method === 'kind2/check')
      .map((message) => message.params[1]);
    expect(checked).toEqual(['Top']);
  });

  it('stops a check that is cancelled', async () => {
    await connected();
    const done = kind2.analyze('check', 'Top');
    await settle();
    kind2.cancel('Top');
    expect(server.request('$/cancelRequest').params).toEqual({
      id: server.request('kind2/check').id,
    });
    server.fail(server.request('kind2/check'), -32800, 'cancelled');
    await done;
    expect(componentStates(kind2.components()[1])).toEqual(['stopped']);
    expect(messages).toEqual([]);
  });

  it('reports a check that fails', async () => {
    await connected();
    const done = kind2.analyze('realizability', 'Top');
    await settle();
    expect(server.request('kind2/realizability').params).toEqual([URI, 'Top', 'nodeDecl']);
    server.fail(
      server.request('kind2/realizability'),
      -32603,
      'An error occurred while checking the component',
    );
    await done;
    expect(componentStates(kind2.components()[1])).toEqual(['errored']);
    expect(messages).toEqual(['An error occurred while checking the component']);
  });

  it('sends the program after a pause in typing, and forgets the old results', async () => {
    await connected();
    const done = kind2.analyze('check', 'Top');
    await settle();
    kind2.setText(CODE + '\n');
    // The check of the old text is cancelled right away.
    expect(server.sentMethods()).toContain('$/cancelRequest');
    server.fail(server.request('kind2/check'), -32800, 'cancelled');
    await done;
    expect(server.sentMethods()).not.toContain('textDocument/didChange');
    await vi.advanceTimersByTimeAsync(250);
    expect(server.request('textDocument/didChange').params.contentChanges).toEqual([
      { text: CODE + '\n' },
    ]);

    server.receive({ method: 'kind2/updateComponents', params: URI });
    await settle();
    server.answer(server.request('kind2/getComponents'), COMPONENTS);
    await settle();
    expect(kind2.components().map((c) => componentStates(c)[0])).toEqual(['pending', 'pending']);
  });

  it('keeps the components while the program does not parse', async () => {
    await connected();
    kind2.setText(CODE + '\nnode');
    await vi.advanceTimersByTimeAsync(250);
    server.receive({
      method: 'textDocument/publishDiagnostics',
      params: {
        uri: URI,
        diagnostics: [
          {
            range: { start: { line: 9, character: 0 }, end: { line: 10, character: 0 } },
            severity: 1,
            message: 'Syntax Error!',
          },
        ],
      },
    });
    server.receive({ method: 'kind2/updateComponents', params: URI });
    await settle();
    server.answer(server.request('kind2/getComponents'), []);
    await settle();
    expect(kind2.components()).toHaveLength(2);
    expect(kind2.problems()).toEqual([
      expect.objectContaining({ severity: 'error', line: 10, column: 1, located: true }),
    ]);
  });

  it('reads the version of Kind 2 from its messages', async () => {
    await connected();
    const nowhere = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    server.receive({
      method: 'textDocument/publishDiagnostics',
      params: {
        uri: URI,
        diagnostics: [
          { range: nowhere, severity: 3, message: 'kind2 v3.0.0-gdd1f829' },
          { range: nowhere, severity: 3, message: 'No parse errors found!' },
        ],
      },
    });
    expect(kind2.kindVersion()).toBe('v3.0.0-gdd1f829');
    expect(kind2.problems()).toEqual([
      expect.objectContaining({
        severity: 'info',
        message: 'No parse errors found!',
        located: false,
      }),
    ]);
  });

  it('simulates a specific node, then runs it on the inputs of the table', async () => {
    await connected();
    const streams = (values: unknown[][]) => [
      {
        name: 'reset',
        type: 'bool',
        class: 'input',
        instantValues: values.map((v, i) => [i, v[0]]).filter((p) => p[1] !== undefined),
      },
      {
        name: 'c',
        type: 'int',
        class: 'output',
        instantValues: values.map((v, i) => [i, v[1]]).filter((p) => p[1] !== undefined),
      },
    ];
    const listed = kind2.simulate('Counter');
    await settle();
    expect(server.request('kind2/interpret').params).toEqual([URI, 'Counter', '[]']);
    server.answer(
      server.request('kind2/interpret'),
      JSON.stringify([{ blockType: 'node', name: 'Counter', streams: streams([]) }]),
    );
    await listed;
    expect(kind2.trace()).toMatchObject({ mode: 'simulation', component: 'Counter' });
    expect(kind2.trace()!.nodes[0].streams[0].instantValues).toHaveLength(10);

    kind2.setColumns(2);
    kind2.setValue(0, 1, true);
    expect(kind2.traceOutdated()).toBe(true);
    const ran = kind2.runSimulation();
    await settle();
    expect(server.request('kind2/interpret').params).toEqual([
      URI,
      'Counter',
      JSON.stringify([{ reset: false }, { reset: true }]),
    ]);
    server.answer(
      server.request('kind2/interpret'),
      JSON.stringify([
        {
          blockType: 'node',
          name: 'Counter',
          streams: streams([
            [false, 0],
            [true, 0],
          ]),
        },
      ]),
    );
    await ran;
    expect(kind2.trace()!.nodes[0].streams[1].instantValues).toEqual([
      [0, 0],
      [1, 0],
    ]);
    expect(kind2.traceOutdated()).toBe(false);
  });

  it('simulates the top-level node when none is named', async () => {
    await connected();
    void kind2.simulateMain();
    await settle();
    expect(server.request('kind2/interpret').params[1]).toBe('Top');
  });

  it('shows the trace that comes with a falsified property, and lets it be simulated again', async () => {
    await connected();
    const trace: WireInterpretation[] = [
      {
        blockType: 'node',
        name: 'Top',
        streams: [{ name: 'reset', type: 'bool', class: 'input', instantValues: [[0, true]] }],
      },
    ];
    await kind2.showTrace('Top', null, { name: 'p', line: 8, state: 'failed', trace });
    expect(kind2.trace()).toMatchObject({ mode: 'counterexample', component: 'Top', title: 'p' });
    kind2.editTrace();
    expect(kind2.trace()).toMatchObject({ mode: 'simulation', component: 'Top' });
    expect(kind2.columns()).toBe(1);
  });

  it('tries to reconnect when the connection is lost', async () => {
    await connected();
    server.close();
    expect(kind2.connection()).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(1100);
    expect(FakeServer.last).not.toBe(server);
    expect(kind2.connection()).toBe('connected');
    // The new server gets the program again.
    expect(FakeServer.last.request('textDocument/didOpen').params.textDocument.text).toBe(CODE);
  });
});
