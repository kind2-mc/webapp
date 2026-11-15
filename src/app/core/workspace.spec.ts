import { TestBed } from '@angular/core/testing';

import { KindApi, KindApiError } from './kind-api';
import { WireNode, WireResults } from './wire';
import { Workspace } from './workspace';

const CODE = 'node count(toggle: bool) returns (n: int); let n = 0; --%PROPERTY n >= 0; tel';

function results(extra: Partial<WireResults>): WireResults {
  return {
    jobId: 'temp_1',
    jobFinished: false,
    Log: null,
    NodeAnalysis: null,
    Execution: null,
    ...extra,
  };
}

function node(values: string[] | null): WireNode {
  const Value = values?.map((value, instant) => ({ instant, value })) ?? null;
  return {
    name: 'count',
    Node: null,
    Stream: [
      { name: 'toggle', type: 'bool', class: 'input', min: 0, max: 0, values: null, Value },
      {
        name: 'n',
        type: 'int',
        class: 'output',
        min: 0,
        max: 0,
        values: null,
        Value: Value && values!.map((_, i) => ({ instant: i, value: String(i) })),
      },
    ],
  };
}

const finished = results({
  jobFinished: true,
  Log: [{ class: 'info', source: 'parse', line: 0, column: 0, value: 'kind2 v3.0.0' }],
  NodeAnalysis: [
    {
      name: 'count',
      Analysis: [
        {
          top: 'count',
          concrete: '',
          abstract: '',
          assumptions: '',
          Property: [
            {
              name: 'p',
              line: 1,
              column: 53,
              scope: null,
              K: 1,
              Runtime: { unit: 'sec', timeout: 'false', value: 0.1 },
              Answer: { source: 'bmc', value: 'falsifiable' },
              CounterExample: { Node: node(['true', 'false']) },
            },
          ],
        },
      ],
    },
  ],
});

describe('Workspace', () => {
  let api: {
    [
      K in
        | 'verify'
        | 'results'
        | 'cancel'
        | 'parseCode'
        | 'simulate'
        | 'saveJob'
        | 'examples'
        | 'arguments'
    ]: ReturnType<typeof vi.fn>;
  };
  let ws: Workspace;

  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', window.location.pathname);
    localStorage.clear();
    api = {
      verify: vi.fn().mockResolvedValue('temp_1'),
      results: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined),
      parseCode: vi.fn(),
      simulate: vi.fn(),
      saveJob: vi.fn().mockResolvedValue('temp_shared'),
      examples: vi.fn().mockResolvedValue([]),
      arguments: vi.fn().mockResolvedValue({}),
    };
    TestBed.configureTestingModule({ providers: [{ provide: KindApi, useValue: api }] });
    ws = TestBed.inject(Workspace);
    ws.edit(CODE);
  });

  afterEach(() => vi.useRealTimers());

  describe('check', () => {
    it('polls until the job is finished, ignoring the errors before the first output', async () => {
      api.results
        .mockRejectedValueOnce(new KindApiError('not ready', 500))
        .mockResolvedValueOnce(results({}))
        .mockResolvedValueOnce(finished);

      const done = ws.check();
      expect(ws.checkStatus()).toBe('running');
      await vi.advanceTimersByTimeAsync(5000);
      await done;

      expect(api.verify).toHaveBeenCalledWith(null, CODE, { smt_solver: 'Z3', timeout: '30' });
      expect(api.results).toHaveBeenCalledTimes(3);
      expect(ws.checkStatus()).toBe('done');
      expect(ws.summary()).toEqual({ total: 1, passed: 0, failed: 1, unknown: 0 });
      expect(ws.kindVersion()).toBe('v3.0.0');
      expect(ws.markers()).toEqual([expect.objectContaining({ line: 1, kind: 'failed' })]);
      // The address now points to the job, as in the previous client.
      expect(window.location.hash).toBe('#temp_1');
    });

    it('does not send an empty program', async () => {
      ws.edit('   ');
      await ws.check();
      expect(api.verify).not.toHaveBeenCalled();
      expect(ws.checkStatus()).toBe('error');
    });

    it('reports a rejected request', async () => {
      api.verify.mockRejectedValueOnce(new KindApiError('Invalid argument: "timeout: 1000"', 400));
      await ws.check();
      expect(ws.checkStatus()).toBe('error');
      expect(ws.checkError()).toBe('Invalid argument: "timeout: 1000"');
    });

    it('cancels the job on the server', async () => {
      api.results.mockResolvedValue(results({}));
      const done = ws.check();
      await vi.advanceTimersByTimeAsync(1000);
      ws.cancelCheck();
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(api.cancel).toHaveBeenCalledWith('temp_1');
      expect(ws.checkStatus()).toBe('cancelled');
    });

    it('opens the counterexample of a falsified property', async () => {
      api.results.mockResolvedValue(finished);
      const done = ws.check();
      await vi.advanceTimersByTimeAsync(1000);
      await done;

      ws.showCounterexampleById(ws.markers()[0].propertyId!);
      expect(ws.activeTab()).toBe('simulation');
      expect(ws.trace()?.name).toBe('p');

      ws.editCounterexample();
      expect(ws.trace()).toBeNull();
      expect(ws.simSteps()).toBe(2);
      expect(ws.simNodes()[0].streams[0].values).toEqual(['true', 'false']);
    });
  });

  describe('simulate', () => {
    it('loads the signals of the main node with default inputs', async () => {
      api.parseCode.mockResolvedValue(results({ Execution: { Node: node(null) } }));
      await ws.simulate();
      expect(ws.activeTab()).toBe('simulation');
      expect(ws.simStatus()).toBe('ready');
      expect(ws.simNodes()[0].streams[0].values).toEqual(Array(10).fill('false'));
      expect(ws.simNodes()[0].streams[1].values).toEqual(Array(10).fill(''));
    });

    it('falls back to a one-step run when the server cannot list the signals', async () => {
      // What Kind 2 v3.0.0 does for a node with a contract.
      api.parseCode.mockRejectedValue(
        new KindApiError('Cannot assign field "jobId" because "results" is null', 500),
      );
      api.simulate.mockResolvedValue(results({ Execution: { Node: node(['false']) } }));
      await ws.simulate();
      expect(api.simulate).toHaveBeenCalledWith(null, CODE, { toggle: ['false'] });
      expect(ws.simStatus()).toBe('ready');
      expect(ws.simError()).toBeNull();
      expect(ws.simNodes()[0].streams[0].values).toHaveLength(10);
    });

    it('shows the syntax error instead of falling back', async () => {
      api.parseCode.mockResolvedValue(
        results({
          Log: [{ class: 'error', source: 'parse', line: 1, column: 41, value: '  Syntax Error!' }],
        }),
      );
      await ws.simulate();
      expect(api.simulate).not.toHaveBeenCalled();
      expect(ws.simStatus()).toBe('idle');
      expect(ws.simError()).toBe('Syntax Error!');
      expect(ws.errorCount()).toBe(1);
    });

    it('runs the interpreter on the inputs of the table', async () => {
      api.parseCode.mockResolvedValue(results({ Execution: { Node: node(null) } }));
      await ws.simulate();
      ws.setSimSteps(2);
      ws.setSimValue(0, 0, 1, 'true');
      expect(ws.simOutdated()).toBe(true);

      api.simulate.mockResolvedValue(results({ Execution: { Node: node(['false', 'true']) } }));
      await ws.runSimulation();
      expect(api.simulate).toHaveBeenCalledWith('temp_1', CODE, { toggle: ['false', 'true'] });
      expect(ws.simNodes()[0].streams[1].values).toEqual(['0', '1']);
      expect(ws.simOutdated()).toBe(false);
    });

    it('refuses to run with an invalid input', async () => {
      api.parseCode.mockResolvedValue(results({ Execution: { Node: node(null) } }));
      await ws.simulate();
      ws.setSimValue(0, 0, 0, 'maybe');
      await ws.runSimulation();
      expect(api.simulate).not.toHaveBeenCalled();
      expect(ws.simError()).toContain('toggle @ 0');
    });

    it('notices that the program changed after the signals were loaded', async () => {
      api.parseCode.mockResolvedValue(results({ Execution: { Node: node(null) } }));
      await ws.simulate();
      expect(ws.simCodeChanged()).toBe(false);
      ws.edit(CODE + ' ');
      expect(ws.simCodeChanged()).toBe(true);
    });
  });

  describe('share', () => {
    it('saves a new job and points the address to it', async () => {
      await ws.share();
      expect(api.saveJob).toHaveBeenCalledWith(null, CODE);
      expect(window.location.hash).toBe('#temp_shared');
      expect(ws.toast()?.kind).toBe('info');
    });
  });

  describe('options', () => {
    it('keeps the options between visits', () => {
      ws.setOption('modular', 'true');
      expect(JSON.parse(localStorage.getItem('kind2.options')!)).toEqual({
        smt_solver: 'Z3',
        timeout: '30',
        modular: 'true',
      });
      ws.removeOption('modular');
      ws.resetOptions();
      expect(ws.options()).toEqual({ smt_solver: 'Z3', timeout: '30' });
    });
  });
});
