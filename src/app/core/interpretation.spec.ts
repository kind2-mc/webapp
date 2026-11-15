import {
  TraceNode,
  buildInputs,
  columnCount,
  createArray,
  defaultValue,
  flatten,
  nonDeterministicVariables,
  parseTrace,
  parseValue,
  typeLabel,
  valueToString,
  withColumns,
  withValue,
} from './interpretation';
import { StreamValue, WireInterpretation, WireStream } from './lsp/protocol';

function stream(
  name: string,
  type: string,
  kind: string,
  extra: Partial<WireStream> = {},
): WireStream {
  return { name, type, class: kind, instantValues: [], ...extra };
}

/** As `kind2/interpret` answers when no input is given. */
const TREE: WireInterpretation = {
  blockType: 'node',
  name: 'main',
  streams: [
    stream('go', 'bool', 'input'),
    stream('color', 'enum', 'input', { typeInfo: { values: ['Red', 'Green'] } }),
    stream('p.x', 'int', 'input'),
    stream('p.y', 'real', 'input'),
    stream('arr', 'array', 'input', { typeInfo: { baseType: 'int', sizes: [3] } }),
    stream('out', 'int', 'output'),
  ],
  subnodes: [
    {
      blockType: 'node',
      name: 'sub1',
      streams: [stream('x', 'bool', 'input')],
      subnodes: [{ blockType: 'function', name: 'leaf', streams: [] }],
    },
    { blockType: 'node', name: 'sub2', streams: [] },
  ],
};

const loaded = (): TraceNode[] => withColumns(flatten(TREE), 2);

describe('flatten', () => {
  it('lists a node before the nodes it calls', () => {
    expect(flatten(TREE).map((node) => node.name)).toEqual(['main', 'sub1', 'leaf', 'sub2']);
  });

  it('reads the answer of the server, a list with one node', () => {
    expect(parseTrace(JSON.stringify([TREE])).map((node) => node.name)).toEqual([
      'main',
      'sub1',
      'leaf',
      'sub2',
    ]);
    expect(parseTrace(null)).toEqual([]);
    expect(parseTrace('[]')).toEqual([]);
  });
});

describe('withColumns', () => {
  it('gives the inputs of the main node a default and leaves the rest to Kind 2', () => {
    const [main, sub] = loaded();
    expect(columnCount(loaded())).toBe(2);
    expect(main.streams.map((s) => s.instantValues[0])).toEqual([
      [0, false],
      [0, 'Red'],
      [0, 0],
      [0, 0],
      [0, [0, 0, 0]],
      [0],
    ]);
    // An input of a called node is computed, not chosen.
    expect(sub.streams[0].instantValues).toEqual([[0], [1]]);
  });

  it('keeps values when columns are added, and drops the extra ones when removed', () => {
    const edited = withValue(loaded(), 0, 1, true);
    expect(withColumns(edited, 3)[0].streams[0].instantValues).toEqual([
      [0, false],
      [1, true],
      [2, false],
    ]);
    expect(withColumns(edited, 1)[0].streams[0].instantValues).toEqual([[0, false]]);
    expect(loaded()[0].streams[0].instantValues[1]).toEqual([1, false]);
  });
});

describe('defaultValue and createArray', () => {
  it('starts each type with a valid value', () => {
    expect(defaultValue('bool', undefined)).toBe(false);
    expect(defaultValue('real', undefined)).toBe(0);
    expect(defaultValue('enum', { values: ['Low', 'High'] })).toBe('Low');
    expect(defaultValue('subrange', { min: 2, max: 5 })).toBe(2);
    expect(defaultValue('array', { baseType: 'bool', sizes: [2, 2] })).toEqual([
      [false, false],
      [false, false],
    ]);
  });

  it('builds arrays whose rows do not share cells', () => {
    const grid = createArray([2, 2], 0) as StreamValue[][];
    grid[0][0] = 1;
    expect(grid).toEqual([
      [1, 0],
      [0, 0],
    ]);
  });
});

describe('values as text', () => {
  it('writes fractions and arrays as Kind 2 does', () => {
    expect(valueToString({ num: 1, den: 3 })).toBe('1/3');
    expect(valueToString([1, [true, false]])).toBe('[1,[true,false]]');
    expect(valueToString(undefined)).toBe('');
  });

  it('reads what the user types, by type', () => {
    expect(parseValue(' 42 ', 'int')).toBe(42);
    expect(parseValue('4.5', 'int')).toBeNull();
    expect(parseValue('2/3', 'real')).toEqual({ num: 2, den: 3 });
    expect(parseValue('1/0', 'real')).toBeNull();
    expect(parseValue('2.5', 'real')).toBe(2.5);
    expect(parseValue('true', 'bool')).toBe(true);
    expect(parseValue('yes', 'bool')).toBeNull();
    expect(parseValue('Green', 'enum', { values: ['Red', 'Green'] })).toBe('Green');
    expect(parseValue('Pink', 'enum', { values: ['Red', 'Green'] })).toBeNull();
    expect(parseValue('6', 'subrange', { min: 1, max: 5 })).toBeNull();
    expect(parseValue('5', 'subrange', { min: 1, max: 5 })).toBe(5);
  });
});

describe('buildInputs', () => {
  it('sends one object per step, with the fields of a record put back together', () => {
    let nodes = loaded();
    nodes = withValue(nodes, 0, 0, true);
    nodes = withValue(nodes, 3, 0, { num: 1, den: 3 });
    nodes = withValue(nodes, 4, 1, [4, 5, 6]);
    expect(buildInputs(nodes)).toEqual([
      { go: true, color: 'Red', p: { x: '0', y: '1/3' }, arr: [0, 0, 0] },
      { go: false, color: 'Red', p: { x: '0', y: '0' }, arr: [4, 5, 6] },
    ]);
  });
});

describe('nonDeterministicVariables', () => {
  it('finds the constants of the main node that have no definition', () => {
    const nodes = flatten({
      blockType: 'node',
      name: 'n',
      streams: [stream('K', 'int', 'constant'), stream('x', 'int', 'input')],
    });
    expect(nonDeterministicVariables(nodes)).toEqual(['K']);
    expect(nonDeterministicVariables(loaded())).toEqual([]);
  });
});

describe('typeLabel', () => {
  it('describes arrays and subranges', () => {
    expect(
      typeLabel(stream('a', 'array', 'input', { typeInfo: { baseType: 'int', sizes: [3, 2] } })),
    ).toBe('int^3^2');
    expect(typeLabel(stream('r', 'subrange', 'input', { typeInfo: { min: 1, max: 5 } }))).toBe(
      '[1, 5]',
    );
    expect(typeLabel(stream('b', 'bool', 'input'))).toBe('bool');
  });
});
