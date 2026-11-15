import { flattenNodes, SimNode } from './simulation';
import { WireLog, WireProperty, WireResults } from './wire';

/** Same vocabulary as the Kind 2 extension for VS Code. */
export type State =
  | 'pending'
  | 'running'
  | 'passed'
  | 'reachable'
  | 'failed'
  | 'unreachable'
  | 'unknown'
  | 'stopped'
  | 'errored';

export interface PropertyResult {
  /** Unique within one set of results. */
  id: string;
  name: string;
  /** 1-based; 0 when unknown. */
  line: number;
  column: number;
  /** Answer of Kind 2: `valid`, `falsifiable`, `unknown`, `reachable`, `unreachable`. */
  answer: string;
  state: State;
  /** Engine that found the answer, e.g. `ic3ia`. */
  engine: string | null;
  k: number | null;
  runtime: number | null;
  runtimeUnit: string;
  timedOut: boolean;
  /** Counterexample of a falsified property, main node first. */
  trace: SimNode[] | null;
}

export interface AnalysisResult {
  id: string;
  /** Nodes abstracted by their contract. */
  abstract: string[];
  /** Nodes analyzed with their implementation. */
  concrete: string[];
  properties: PropertyResult[];
}

export interface ComponentResult {
  /** Name of the node or function. */
  name: string;
  state: State;
  analyses: AnalysisResult[];
  /** Properties of all analyses, one per name, as shown in the editor. */
  properties: PropertyResult[];
}

export type LogLevel = 'info' | 'note' | 'warn' | 'error' | 'fatal';

export interface LogEntry {
  level: LogLevel;
  message: string;
  /** 1-based; 0 when the message has no position. */
  line: number;
  column: number;
}

export interface Summary {
  total: number;
  passed: number;
  failed: number;
  unknown: number;
}

/** An icon in the editor gutter. */
export interface LineMarker {
  /** 1-based. */
  line: number;
  kind: 'passed' | 'failed' | 'unknown' | 'error' | 'warning';
  /** Shown on hover. */
  title: string;
  /** Property to open when the marker is clicked, if it has a counterexample. */
  propertyId?: string;
}

/** `valid` -> `passed`, `falsifiable` -> `failed`, ... */
export function stateOfAnswer(answer: string | null | undefined): State {
  switch (answer) {
    case 'valid':
      return 'passed';
    case 'reachable':
      return 'reachable';
    case 'falsifiable':
      return 'failed';
    case 'unreachable':
      return 'unreachable';
    default:
      return 'unknown';
  }
}

export function isPassed(state: State): boolean {
  return state === 'passed' || state === 'reachable';
}

export function isFailed(state: State): boolean {
  return state === 'failed' || state === 'unreachable';
}

function splitNames(names: string | null | undefined): string[] {
  return (names ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
}

function toProperty(property: WireProperty, id: string): PropertyResult {
  const answer = property.Answer?.value?.trim() || 'unknown';
  const trace = flattenNodes(property.CounterExample?.Node);
  return {
    id,
    name: property.name,
    line: property.line ?? 0,
    column: property.column ?? 0,
    answer,
    state: stateOfAnswer(answer),
    engine: property.Answer?.source ?? null,
    k: typeof property.K === 'number' ? property.K : null,
    runtime: property.Runtime ? property.Runtime.value : null,
    runtimeUnit:
      property.Runtime?.unit === 'sec' || !property.Runtime?.unit ? 's' : property.Runtime.unit,
    timedOut: property.Runtime?.timeout === 'true',
    trace: trace.length > 0 ? trace : null,
  };
}

/**
 * One entry per name. A property proved in one analysis wins over the same
 * property left open by another analysis.
 */
function mergeProperties(analyses: AnalysisResult[]): PropertyResult[] {
  const merged = new Map<string, PropertyResult>();
  const rank = (state: State) => (isPassed(state) ? 2 : isFailed(state) ? 1 : 0);
  for (const analysis of analyses) {
    for (const property of analysis.properties) {
      const current = merged.get(property.name);
      if (!current || rank(property.state) > rank(current.state)) {
        merged.set(property.name, property);
      }
    }
  }
  return [...merged.values()];
}

function componentState(properties: PropertyResult[], running: boolean): State {
  if (properties.some((p) => isFailed(p.state))) {
    return 'failed';
  }
  if (running) {
    return 'running';
  }
  if (properties.some((p) => p.state === 'unknown')) {
    return 'unknown';
  }
  return 'passed';
}

/**
 * Builds the result tree: component > analysis > property.
 *
 * `running` is true while Kind 2 is still working on the job.
 */
export function toComponents(results: WireResults | null, running: boolean): ComponentResult[] {
  const components = (results?.NodeAnalysis ?? []).map((node, n): ComponentResult => {
    const analyses = (node.Analysis ?? []).map((analysis, a): AnalysisResult => ({
      id: `${n}.${a}`,
      abstract: splitNames(analysis.abstract),
      concrete: splitNames(analysis.concrete),
      properties: (analysis.Property ?? [])
        .map((property, p) => toProperty(property, `${n}.${a}.${p}`))
        .sort((x, y) => x.line - y.line || x.name.localeCompare(y.name)),
    }));
    const properties = mergeProperties(analyses);
    return { name: node.name, analyses, properties, state: componentState(properties, running) };
  });
  // The service lists components in no particular order: use the source order.
  const firstLine = (c: ComponentResult) =>
    c.properties.reduce((min, p) => (p.line > 0 && p.line < min ? p.line : min), Infinity);
  return components.sort((x, y) => firstLine(x) - firstLine(y) || x.name.localeCompare(y.name));
}

export function summarize(components: ComponentResult[]): Summary {
  const summary: Summary = { total: 0, passed: 0, failed: 0, unknown: 0 };
  for (const component of components) {
    for (const property of component.properties) {
      summary.total++;
      if (isPassed(property.state)) {
        summary.passed++;
      } else if (isFailed(property.state)) {
        summary.failed++;
      } else {
        summary.unknown++;
      }
    }
  }
  return summary;
}

function toLevel(level: string | null): LogLevel {
  switch (level) {
    case 'note':
    case 'warn':
    case 'error':
    case 'fatal':
      return level;
    default:
      return 'info';
  }
}

export function toLogs(logs: WireLog[] | null | undefined): LogEntry[] {
  return (logs ?? []).map((log) => ({
    level: toLevel(log.class),
    message: (log.value ?? '').trim(),
    line: log.line ?? 0,
    column: log.column ?? 0,
  }));
}

/** Version of Kind 2 on the server, as announced in the log. Example: `v3.0.0`. */
export function kindVersion(logs: LogEntry[]): string | null {
  for (const log of logs) {
    const match = /^kind2\s+(v\S+)/i.exec(log.message);
    if (match) {
      return match[1];
    }
  }
  return null;
}

function describe(property: PropertyResult): string {
  const details = [property.answer];
  if (property.engine) {
    details.push(`by ${property.engine}`);
  }
  if (property.runtime !== null) {
    details.push(`in ${property.runtime}${property.runtimeUnit}`);
  }
  return `${property.name}: ${details.join(' ')}`;
}

/**
 * Icons to show in the editor gutter, one per line. When several results
 * share a line, the worst one decides the icon.
 */
export function toLineMarkers(components: ComponentResult[], logs: LogEntry[]): LineMarker[] {
  const severity: Record<LineMarker['kind'], number> = {
    passed: 0,
    unknown: 1,
    warning: 2,
    failed: 3,
    error: 4,
  };
  const byLine = new Map<number, LineMarker>();
  const add = (marker: LineMarker) => {
    const current = byLine.get(marker.line);
    if (!current) {
      byLine.set(marker.line, marker);
      return;
    }
    const worst = severity[marker.kind] > severity[current.kind] ? marker : current;
    byLine.set(marker.line, {
      ...worst,
      title: `${current.title}\n${marker.title}`,
      propertyId: current.propertyId ?? marker.propertyId,
    });
  };
  for (const component of components) {
    for (const property of component.properties) {
      if (property.line > 0) {
        add({
          line: property.line,
          kind: isPassed(property.state)
            ? 'passed'
            : isFailed(property.state)
              ? 'failed'
              : 'unknown',
          title: describe(property),
          propertyId: property.trace ? property.id : undefined,
        });
      }
    }
  }
  for (const log of logs) {
    if (log.line > 0 && log.level !== 'info' && log.level !== 'note') {
      add({ line: log.line, kind: log.level === 'warn' ? 'warning' : 'error', title: log.message });
    }
  }
  return [...byLine.values()].sort((x, y) => x.line - y.line);
}

export function findProperty(components: ComponentResult[], id: string): PropertyResult | null {
  for (const component of components) {
    for (const analysis of component.analyses) {
      const property = analysis.properties.find((p) => p.id === id);
      if (property) {
        return property;
      }
    }
  }
  return null;
}
