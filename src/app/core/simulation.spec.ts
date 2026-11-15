import {
  SimStream,
  carryInputs,
  defaultValue,
  flattenNodes,
  invalidInputs,
  isValidValue,
  simulationInputs,
  stepCount,
  withDefaults,
  withSteps,
  withValue,
} from './simulation';
import { WireNode, WireStream } from './wire';

function wireStream(
  name: string,
  type: string,
  kind: string,
  extra: Partial<WireStream> = {},
): WireStream {
  return { name, type, class: kind, min: 0, max: 0, values: null, Value: null, ...extra };
}

function stream(
  name: string,
  type: string,
  kind: string,
  values: string[],
  extra: Partial<SimStream> = {},
): SimStream {
  return { name, type, kind, values, ...extra };
}

const main: WireNode = {
  name: 'main',
  Stream: [
    wireStream('go', 'bool', 'input'),
    wireStream('level', 'subrange', 'input', { min: 1, max: 5 }),
    wireStream('color', 'enum', 'input', { values: 'Red, Green, Blue' }),
    wireStream('out', 'int', 'output'),
  ],
  Node: [
    {
      name: 'sub1',
      Stream: [wireStream('x', 'bool', 'input')],
      Node: [{ name: 'leaf', Stream: [], Node: null }],
    },
    { name: 'sub2', Stream: [], Node: null },
  ],
};

describe('flattenNodes', () => {
  it('lists a node before the nodes it calls', () => {
    const nodes = flattenNodes(main);
    expect(nodes.map((n) => [n.name, n.depth])).toEqual([
      ['main', 0],
      ['sub1', 1],
      ['leaf', 2],
      ['sub2', 1],
    ]);
  });

  it('reads bounds, enum values and values in step order', () => {
    const nodes = flattenNodes({
      name: 'n',
      Node: null,
      Stream: [
        wireStream('level', 'subrange', 'input', { min: 1, max: 5 }),
        wireStream('color', 'enum', 'input', { values: 'Red, Green' }),
        wireStream('y', 'int', 'output', {
          Value: [
            { instant: 1, value: ' 7 ' },
            { instant: 0, value: '3' },
          ],
        }),
      ],
    });
    expect(nodes[0].streams[0]).toMatchObject({ min: 1, max: 5 });
    expect(nodes[0].streams[1].options).toEqual(['Red', 'Green']);
    expect(nodes[0].streams[2].values).toEqual(['3', '7']);
  });

  it('accepts no node at all', () => {
    expect(flattenNodes(null)).toEqual([]);
  });
});

describe('defaultValue', () => {
  it('gives a valid value for each type', () => {
    const [node] = flattenNodes(main);
    expect(node.streams.map(defaultValue)).toEqual(['false', '1', 'Red', '0']);
    expect(defaultValue(stream('r', 'real', 'input', []))).toBe('0.0');
    for (const s of node.streams) {
      expect(isValidValue(s, defaultValue(s))).toBe(true);
    }
  });
});

describe('isValidValue', () => {
  it('checks integers, reals, bounds and enum values', () => {
    const int = stream('i', 'int', 'input', []);
    const real = stream('r', 'real', 'input', []);
    const level = stream('l', 'subrange', 'input', [], { min: 1, max: 5 });
    const color = stream('c', 'enum', 'input', [], { options: ['Red', 'Green'] });
    expect(isValidValue(int, '-12')).toBe(true);
    expect(isValidValue(int, '1.5')).toBe(false);
    expect(isValidValue(real, '1.5')).toBe(true);
    expect(isValidValue(real, '2/3')).toBe(true);
    expect(isValidValue(real, 'abc')).toBe(false);
    expect(isValidValue(level, '5')).toBe(true);
    expect(isValidValue(level, '6')).toBe(false);
    expect(isValidValue(color, 'Green')).toBe(true);
    expect(isValidValue(color, 'Pink')).toBe(false);
  });
});

describe('editing a simulation', () => {
  const loaded = () => withSteps(withDefaults(flattenNodes(main)), 3);

  it('fills inputs with defaults and leaves computed values empty', () => {
    const [node, sub] = loaded();
    expect(node.streams[0].values).toEqual(['false', 'false', 'false']);
    expect(node.streams[3].values).toEqual(['', '', '']);
    // Inputs of called nodes are computed too.
    expect(sub.streams[0].values).toEqual(['', '', '']);
    expect(stepCount(loaded())).toBe(3);
  });

  it('changes one value without touching the original', () => {
    const before = loaded();
    const after = withValue(before, 0, 0, 1, 'true');
    expect(after[0].streams[0].values).toEqual(['false', 'true', 'false']);
    expect(before[0].streams[0].values).toEqual(['false', 'false', 'false']);
  });

  it('keeps the values when steps are added and drops the extra ones when removed', () => {
    const edited = withValue(loaded(), 0, 0, 1, 'true');
    expect(withSteps(edited, 5)[0].streams[0].values).toEqual([
      'false',
      'true',
      'false',
      'false',
      'false',
    ]);
    expect(withSteps(edited, 1)[0].streams[0].values).toEqual(['false']);
  });

  it('sends only the inputs of the main node', () => {
    expect(simulationInputs(withValue(loaded(), 0, 0, 0, 'true'))).toEqual({
      go: ['true', 'false', 'false'],
      level: ['1', '1', '1'],
      color: ['Red', 'Red', 'Red'],
    });
  });

  it('finds the inputs that are not valid', () => {
    expect(invalidInputs(loaded())).toEqual([]);
    expect(invalidInputs(withValue(loaded(), 0, 1, 2, '9'))).toEqual(['level @ 2']);
  });

  it('keeps the inputs of the user when the signals are reloaded', () => {
    const previous = withValue(loaded(), 0, 0, 2, 'true');
    const reloaded = carryInputs(previous, loaded());
    expect(reloaded[0].streams[0].values).toEqual(['false', 'false', 'true']);
  });

  it('does not offer array inputs for editing', () => {
    const nodes = withSteps(
      withDefaults(
        flattenNodes({ name: 'n', Node: null, Stream: [wireStream('a', 'array', 'input')] }),
      ),
      2,
    );
    expect(simulationInputs(nodes)).toEqual({});
  });
});
