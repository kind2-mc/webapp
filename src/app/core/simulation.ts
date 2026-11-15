import { WireNode, WireStream } from './wire';

/** One row of a trace: a signal and its value at each step. */
export interface SimStream {
  name: string;
  /** `bool`, `int`, `real`, `subrange`, `enum`, `array` or a Kind 2 type name. */
  type: string;
  /** `input`, `output` or `local`. */
  kind: string;
  /** Bounds, for `subrange`. */
  min?: number;
  max?: number;
  /** Allowed values, for `enum`. */
  options?: string[];
  /** One value per step. An empty string means "not computed yet". */
  values: string[];
}

/** A node (or a node called by it) and its signals. */
export interface SimNode {
  name: string;
  /** 0 for the main node, 1 for the nodes it calls, ... */
  depth: number;
  streams: SimStream[];
}

export const DEFAULT_STEPS = 10;
export const MAX_STEPS = 200;

const INTEGER = /^[-+]?\d+$/;
const REAL = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$|^[-+]?\d+\/\d+$/;

function toStream(stream: WireStream): SimStream {
  const type = stream.type ?? 'unknown';
  const result: SimStream = {
    name: stream.name,
    type,
    kind: stream.class ?? 'local',
    values: (stream.Value ?? [])
      .slice()
      .sort((a, b) => a.instant - b.instant)
      .map((v) => (v.value ?? '').trim()),
  };
  if (type === 'subrange') {
    result.min = stream.min;
    result.max = stream.max;
  }
  if (stream.values) {
    result.options = stream.values
      .split(',')
      .map((v) => v.trim())
      .filter((v) => v !== '');
  }
  return result;
}

/**
 * Flattens a node and the nodes it calls, parents first.
 *
 * Example: `main(sub1(leaf), sub2)` gives `[main, sub1, leaf, sub2]`.
 */
export function flattenNodes(root: WireNode | WireNode[] | null | undefined, depth = 0): SimNode[] {
  if (!root) {
    return [];
  }
  if (Array.isArray(root)) {
    return root.flatMap((node) => flattenNodes(node, depth));
  }
  return [
    { name: root.name, depth, streams: (root.Stream ?? []).map(toStream) },
    ...flattenNodes(root.Node, depth + 1),
  ];
}

/** Value used for an input until the user changes it. Example: `false` for a `bool`. */
export function defaultValue(stream: SimStream): string {
  switch (stream.type) {
    case 'bool':
      return 'false';
    case 'int':
      return '0';
    case 'real':
      return '0.0';
    case 'subrange':
      return String(stream.min ?? 0);
    case 'array':
      return '';
    default:
      return stream.options?.[0] ?? '0';
  }
}

/** Whether the value of an input can be edited in the table. */
export function isEditable(node: SimNode, stream: SimStream): boolean {
  return node.depth === 0 && stream.kind === 'input' && stream.type !== 'array';
}

/** Checks a value typed by the user. Example: `isValidValue(intStream, '1.5')` is `false`. */
export function isValidValue(stream: SimStream, value: string): boolean {
  switch (stream.type) {
    case 'bool':
      return value === 'true' || value === 'false';
    case 'int':
      return INTEGER.test(value);
    case 'real':
      return REAL.test(value);
    case 'subrange': {
      if (!INTEGER.test(value)) {
        return false;
      }
      const n = Number(value);
      return n >= (stream.min ?? -Infinity) && n <= (stream.max ?? Infinity);
    }
    default:
      return stream.options ? stream.options.includes(value) : value.trim() !== '';
  }
}

/** Number of steps in a trace. */
export function stepCount(nodes: SimNode[]): number {
  return nodes.reduce(
    (max, node) => node.streams.reduce((m, stream) => Math.max(m, stream.values.length), max),
    0,
  );
}

/**
 * Returns the nodes with exactly `steps` values per stream.
 *
 * New steps get the default value for editable inputs and stay empty for
 * everything else, since those are computed by Kind 2.
 */
export function withSteps(nodes: SimNode[], steps: number): SimNode[] {
  return nodes.map((node) => ({
    ...node,
    streams: node.streams.map((stream) => {
      const values = stream.values.slice(0, steps);
      const filler = isEditable(node, stream) ? defaultValue(stream) : '';
      while (values.length < steps) {
        values.push(filler);
      }
      return { ...stream, values };
    }),
  }));
}

/** Returns the nodes with one value replaced. */
export function withValue(
  nodes: SimNode[],
  nodeIndex: number,
  streamIndex: number,
  step: number,
  value: string,
): SimNode[] {
  return nodes.map((node, n) =>
    n !== nodeIndex
      ? node
      : {
          ...node,
          streams: node.streams.map((stream, s) =>
            s !== streamIndex
              ? stream
              : { ...stream, values: stream.values.map((v, i) => (i === step ? value : v)) },
          ),
        },
  );
}

/** Returns the nodes with computed values cleared and inputs back to their defaults. */
export function withDefaults(nodes: SimNode[]): SimNode[] {
  return withSteps(
    nodes.map((node) => ({
      ...node,
      streams: node.streams.map((stream) => ({ ...stream, values: [] })),
    })),
    stepCount(nodes),
  );
}

/**
 * Inputs to send to the interpreter: the input streams of the main node.
 *
 * Example: `{ toggle: ['true', 'false'], reset: ['false', 'false'] }`.
 */
export function simulationInputs(nodes: SimNode[]): Record<string, string[]> {
  const inputs: Record<string, string[]> = {};
  const main = nodes[0];
  for (const stream of main?.streams ?? []) {
    if (isEditable(main, stream)) {
      inputs[stream.name] = stream.values.slice();
    }
  }
  return inputs;
}

/** Editable cells whose value is not valid, as `stream name @ step`. */
export function invalidInputs(nodes: SimNode[]): string[] {
  const main = nodes[0];
  const invalid: string[] = [];
  for (const stream of main?.streams ?? []) {
    if (!isEditable(main, stream)) {
      continue;
    }
    stream.values.forEach((value, step) => {
      if (!isValidValue(stream, value)) {
        invalid.push(`${stream.name} @ ${step}`);
      }
    });
  }
  return invalid;
}

/**
 * Carries the inputs typed by the user over to a freshly loaded set of nodes,
 * so that reloading the signals after an edit does not lose them.
 */
export function carryInputs(previous: SimNode[], next: SimNode[]): SimNode[] {
  const old = new Map<string, SimStream>();
  for (const stream of previous[0]?.streams ?? []) {
    if (isEditable(previous[0], stream)) {
      old.set(stream.name, stream);
    }
  }
  return next.map((node) => ({
    ...node,
    streams: node.streams.map((stream) => {
      const before = isEditable(node, stream) ? old.get(stream.name) : undefined;
      if (!before || before.type !== stream.type) {
        return stream;
      }
      return {
        ...stream,
        values: stream.values.map((value, i) => {
          const kept = before.values[i];
          return kept !== undefined && isValidValue(stream, kept) ? kept : value;
        }),
      };
    }),
  }));
}
