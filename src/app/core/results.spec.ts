import {
  kindVersion,
  stateOfAnswer,
  summarize,
  toComponents,
  toLineMarkers,
  toLogs,
} from './results';
import { WireProperty, WireResults } from './wire';

function property(
  name: string,
  line: number,
  answer: string,
  extra: Partial<WireProperty> = {},
): WireProperty {
  return {
    name,
    line,
    column: 3,
    scope: null,
    K: 0,
    Runtime: { unit: 'sec', timeout: 'false', value: 0.04 },
    Answer: { source: 'ic3ia', value: answer },
    CounterExample: null,
    ...extra,
  };
}

const counterExample = {
  Node: {
    name: 'top',
    Stream: [
      {
        name: 'x',
        type: 'bool',
        class: 'input',
        min: 0,
        max: 0,
        values: null,
        Value: [{ instant: 0, value: 'true' }],
      },
    ],
    Node: null,
  },
};

function results(analyses: Record<string, WireProperty[][]>): WireResults {
  return {
    jobId: 'temp_1',
    jobFinished: true,
    Log: [],
    Execution: null,
    NodeAnalysis: Object.entries(analyses).map(([name, lists]) => ({
      name,
      Analysis: lists.map((Property) => ({
        top: name,
        concrete: 'A, B',
        abstract: '',
        assumptions: '',
        Property,
      })),
    })),
  };
}

describe('stateOfAnswer', () => {
  it('maps the answers of Kind 2 to states', () => {
    expect(stateOfAnswer('valid')).toBe('passed');
    expect(stateOfAnswer('reachable')).toBe('reachable');
    expect(stateOfAnswer('falsifiable')).toBe('failed');
    expect(stateOfAnswer('unreachable')).toBe('unreachable');
    expect(stateOfAnswer('unknown')).toBe('unknown');
    expect(stateOfAnswer(null)).toBe('unknown');
  });
});

describe('toComponents', () => {
  it('returns nothing without results', () => {
    expect(toComponents(null, false)).toEqual([]);
  });

  it('builds component > analysis > property, sorted by line', () => {
    const [component] = toComponents(
      results({
        top: [
          [
            property('b', 20, 'valid'),
            property('a', 10, 'falsifiable', { CounterExample: counterExample }),
          ],
        ],
      }),
      false,
    );
    expect(component.name).toBe('top');
    expect(component.state).toBe('failed');
    expect(component.analyses[0].concrete).toEqual(['A', 'B']);
    expect(component.analyses[0].abstract).toEqual([]);
    expect(component.analyses[0].properties.map((p) => p.name)).toEqual(['a', 'b']);
    expect(component.analyses[0].properties[0].trace?.[0].streams[0].values).toEqual(['true']);
    expect(component.analyses[0].properties[1].trace).toBeNull();
  });

  it('orders components as in the source', () => {
    const components = toComponents(
      results({ last: [[property('p', 90, 'valid')]], first: [[property('q', 5, 'valid')]] }),
      false,
    );
    expect(components.map((c) => c.name)).toEqual(['first', 'last']);
  });

  it('lets a proof in one analysis win over an open result in another', () => {
    const [component] = toComponents(
      results({ top: [[property('p', 1, 'unknown')], [property('p', 1, 'valid')]] }),
      false,
    );
    expect(component.properties).toHaveLength(1);
    expect(component.state).toBe('passed');
  });

  it('reports a component as running until the job is finished', () => {
    const wire = results({ top: [[property('p', 1, 'valid')]] });
    expect(toComponents(wire, true)[0].state).toBe('running');
    expect(toComponents(wire, false)[0].state).toBe('passed');
  });

  it('reports a failure as soon as it is known', () => {
    expect(toComponents(results({ top: [[property('p', 1, 'falsifiable')]] }), true)[0].state).toBe(
      'failed',
    );
  });

  it('treats an unreachable property as a failure and a reachable one as a success', () => {
    const [component] = toComponents(
      results({ top: [[property('p', 1, 'reachable'), property('q', 2, 'unreachable')]] }),
      false,
    );
    expect(summarize([component])).toEqual({ total: 2, passed: 1, failed: 1, unknown: 0 });
  });
});

describe('toLogs', () => {
  it('trims messages and reads the version of Kind 2', () => {
    const logs = toLogs([
      { class: 'info', source: 'parse', line: 0, column: 0, value: 'kind2 v3.0.0' },
      { class: 'error', source: 'parse', line: 56, column: 12, value: '\n  Syntax Error!\n' },
    ]);
    expect(logs[1]).toEqual({ level: 'error', message: 'Syntax Error!', line: 56, column: 12 });
    expect(kindVersion(logs)).toBe('v3.0.0');
  });
});

describe('toLineMarkers', () => {
  it('shows the worst result of a line and keeps the counterexample', () => {
    const components = toComponents(
      results({
        top: [
          [
            property('ok', 7, 'valid'),
            property('bad', 7, 'falsifiable', { CounterExample: counterExample }),
          ],
        ],
      }),
      false,
    );
    const markers = toLineMarkers(components, []);
    expect(markers).toHaveLength(1);
    expect(markers[0].kind).toBe('failed');
    expect(markers[0].propertyId).toBe(components[0].analyses[0].properties[0].id);
    expect(markers[0].title).toContain('ok: valid');
    expect(markers[0].title).toContain('bad: falsifiable');
  });

  it('marks errors and warnings that have a position', () => {
    const markers = toLineMarkers(
      [],
      toLogs([
        { class: 'warn', source: null, line: 3, column: 1, value: 'careful' },
        { class: 'fatal', source: null, line: 9, column: 1, value: 'broken' },
        { class: 'note', source: null, line: 4, column: 1, value: 'fyi' },
        { class: 'error', source: null, line: 0, column: 0, value: 'nowhere' },
      ]),
    );
    expect(markers.map((m) => [m.line, m.kind])).toEqual([
      [3, 'warning'],
      [9, 'error'],
    ]);
  });
});
