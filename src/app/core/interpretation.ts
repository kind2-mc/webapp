import { StreamValue, WireInterpretation, WireStream } from './lsp/protocol';

/**
 * Traces: simulations, counterexamples and deadlocks.
 *
 * This is the logic of the simulation view of the VS Code extension
 * (vscode-kind2/interpreter), written as pure functions over immutable data.
 */

/** A node of a trace, without its subnodes. */
export interface TraceNode {
  blockType: string;
  name: string;
  streams: WireStream[];
}

export const DEFAULT_COLUMNS = 10;
export const MAX_COLUMNS = 200;

/**
 * Flattens a trace: a node, then the nodes it calls, in order.
 *
 * Example: `main(sub1(leaf), sub2)` gives `[main, sub1, leaf, sub2]`.
 */
export function flatten(root: WireInterpretation | undefined): TraceNode[] {
  if (!root) {
    return [];
  }
  return [
    { blockType: root.blockType, name: root.name, streams: root.streams ?? [] },
    ...(root.subnodes ?? []).flatMap((node) => flatten(node)),
  ];
}

/** Parses a trace as the language server sends it: a JSON list with one node. */
export function parseTrace(json: string | null | undefined): TraceNode[] {
  if (!json) {
    return [];
  }
  const parsed = JSON.parse(json) as WireInterpretation[] | WireInterpretation;
  return flatten(Array.isArray(parsed) ? parsed[0] : parsed);
}

/** Number of steps of a trace. */
export function columnCount(nodes: TraceNode[]): number {
  return nodes[0]?.streams[0]?.instantValues.length ?? 0;
}

/** An array of the given sizes filled with a value. Example: `[2, 3]` gives 2 rows of 3. */
export function createArray(sizes: number[], value: StreamValue): StreamValue[] {
  const [size, ...rest] = sizes;
  return Array.from({ length: size ?? 0 }, () =>
    rest.length === 0 ? value : createArray(rest, value),
  );
}

/** The value an input has until the user sets it. Example: `false` for `bool`. */
export function defaultValue(type: string, typeInfo: WireStream['typeInfo']): StreamValue {
  switch (type) {
    case 'bool':
      return false;
    case 'int':
      return 0;
    case 'real':
      return 0.0;
    case 'enum':
      return typeInfo?.values?.[0] ?? '';
    case 'array':
      return createArray(
        typeInfo?.sizes ?? [],
        defaultValue(typeInfo?.baseType ?? 'int', typeInfo?.baseTypeInfo),
      );
    case 'subrange':
      return typeInfo?.min ?? typeInfo?.max ?? 0;
    default:
      return 0;
  }
}

/** Variables without a definition: Kind 2 picks their values, so a run cannot be repeated. */
export function nonDeterministicVariables(nodes: TraceNode[]): string[] {
  return (nodes[0]?.streams ?? [])
    .filter((stream) => stream.class === 'constant')
    .map((stream) => stream.name);
}

/** Whether the user can set the values of a stream: the inputs of the main node. */
export function isInput(nodes: TraceNode[], node: TraceNode, stream: WireStream): boolean {
  return node === nodes[0] && stream.class === 'input';
}

/**
 * Returns the trace with exactly `columns` steps. New steps get a default
 * value for the inputs of the main node and no value for the other streams,
 * which Kind 2 computes.
 */
export function withColumns(nodes: TraceNode[], columns: number): TraceNode[] {
  return nodes.map((node) => ({
    ...node,
    streams: node.streams.map((stream) => {
      const values = stream.instantValues.slice(0, columns);
      for (let step = values.length; step < columns; step++) {
        values.push(
          isInput(nodes, node, stream)
            ? [step, defaultValue(stream.type, stream.typeInfo)]
            : [step],
        );
      }
      return { ...stream, instantValues: values };
    }),
  }));
}

/** Returns the trace with one value of the main node replaced. */
export function withValue(
  nodes: TraceNode[],
  streamIndex: number,
  step: number,
  value: StreamValue,
): TraceNode[] {
  return nodes.map((node, n) =>
    n !== 0
      ? node
      : {
          ...node,
          streams: node.streams.map((stream, s) =>
            s !== streamIndex
              ? stream
              : {
                  ...stream,
                  instantValues: stream.instantValues.map((pair, i) =>
                    i === step ? ([pair[0], value] as [number, StreamValue]) : pair,
                  ),
                },
          ),
        },
  );
}

/** Example: `{ num: 1, den: 3 }` gives `1/3`; `[1, 2]` gives `[1,2]`. */
export function valueToString(value: StreamValue | undefined): string {
  if (value === undefined) {
    return '';
  }
  if (Array.isArray(value)) {
    return `[${value.map(valueToString).join(',')}]`;
  }
  if (typeof value === 'object') {
    return `${value.num}/${value.den}`;
  }
  return String(value);
}

/**
 * Reads a value typed by the user, or `null` if it is not one of the type.
 *
 * Example: `parseValue('2/3', 'real')` is `{ num: 2, den: 3 }`.
 */
export function parseValue(
  text: string,
  type: string,
  typeInfo?: WireStream['typeInfo'],
): StreamValue | null {
  const value = text.trim();
  switch (type) {
    case 'bool':
      return value === 'true' ? true : value === 'false' ? false : null;
    case 'int':
    case 'subrange': {
      if (!/^[-+]?\d+$/.test(value)) {
        return null;
      }
      const n = Number.parseInt(value, 10);
      if (typeInfo?.min !== undefined && n < typeInfo.min) {
        return null;
      }
      if (typeInfo?.max !== undefined && n > typeInfo.max) {
        return null;
      }
      return n;
    }
    case 'real': {
      const fraction = /^([-+]?\d+)\/(\d+)$/.exec(value);
      if (fraction) {
        return Number(fraction[2]) === 0
          ? null
          : { num: Number(fraction[1]), den: Number(fraction[2]) };
      }
      return /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(value)
        ? Number.parseFloat(value)
        : null;
    }
    case 'enum':
      return !typeInfo?.values || typeInfo.values.includes(value) ? value : null;
    default:
      return value === '' ? null : value;
  }
}

/** A value in the form the interpreter reads. Example: a fraction becomes `"1/3"`. */
function toInput(value: StreamValue | undefined): unknown {
  if (value === undefined || typeof value === 'boolean' || Array.isArray(value)) {
    return value;
  }
  return valueToString(value);
}

/**
 * The inputs to send to `kind2/interpret`: one object per step. The fields
 * of a record come as streams named `record.field`; they are put back
 * together here.
 *
 * Example: `[{ "toggle": true, "p": { "x": "1" } }, ...]`.
 */
export function buildInputs(nodes: TraceNode[]): Record<string, unknown>[] {
  const inputs = (nodes[0]?.streams ?? []).filter((stream) => stream.class === 'input');
  const steps: Record<string, unknown>[] = [];
  for (let step = 0; step < columnCount(nodes); step++) {
    const values: Record<string, unknown> = {};
    for (const stream of inputs) {
      const path = stream.name.split('.');
      let target = values;
      for (const field of path.slice(0, -1)) {
        target[field] ??= {};
        target = target[field] as Record<string, unknown>;
      }
      target[path[path.length - 1]] = toInput(stream.instantValues[step]?.[1]);
    }
    steps.push(values);
  }
  return steps;
}

/** Example: `int^3^2` for a stream of type array with sizes `[3, 2]`. */
export function typeLabel(stream: WireStream): string {
  if (stream.type === 'array') {
    return `${stream.typeInfo?.baseType ?? ''}^${(stream.typeInfo?.sizes ?? []).join('^')}`;
  }
  if (stream.type === 'subrange' && stream.typeInfo?.min !== undefined) {
    return `[${stream.typeInfo.min}, ${stream.typeInfo.max ?? ''}]`;
  }
  return stream.type;
}
