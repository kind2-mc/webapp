import {
  WireAnalysis,
  WireComponent,
  WireCutSets,
  WireElementSet,
  WireInterpretation,
  WireNodeResult,
  WireProperty,
} from './lsp/protocol';

/**
 * The results of Kind 2, as the "Properties" view of the VS Code extension
 * shows them: component > analysis > property.
 *
 * This is a port of `treeNode.ts` and of the result handlers of `Kind2.ts`
 * in vscode-kind2, written as data and pure functions. Lines and columns are
 * 1-based here.
 */

export type State =
  | 'pending'
  | 'running'
  | 'passed'
  | 'reachable'
  | 'failed'
  | 'unreachable'
  | 'unknown'
  | 'stopped'
  | 'errored'
  | 'realizable'
  | 'unrealizable'
  | 'inputs realizable'
  | 'inputs unrealizable'
  | 'contract realizable'
  | 'contract unrealizable'
  | 'type realizable'
  | 'type unrealizable'
  | 'conflicting'
  | 'ivc'
  | 'mcs property'
  | 'mcs cut';

export type ComponentKind = 'typeDecl' | 'constDecl' | 'paramDecl' | 'nodeDecl' | 'lemmaDecl';

export type RealizabilitySource = 'inputs' | 'contract' | 'imported node' | 'type' | 'unknown';

export interface KProperty {
  name: string;
  line: number;
  column?: number;
  state: State;
  /** The expression that is checked. */
  expr?: string;
  /** Example: `valid · ind · 0.161 s`. */
  detail?: string;
  /** Counterexample of a falsified property, or witness of a reachable one. */
  trace?: WireInterpretation[];
}

export interface KAnalysis {
  id: string;
  /** What produced it. */
  kind: 'check' | 'realizability' | 'cutSets';
  /** Subnodes abstracted by their contract. */
  abstract: string[];
  /** Subnodes analyzed with their implementation. */
  concrete: string[];
  /** Checked properties; for an unrealizable contract, its conflicting set. */
  properties: KProperty[];
  realizability?: 'realizable' | 'unrealizable';
  realizabilitySource: RealizabilitySource;
  /** What to ask the deadlock trace of an unrealizable analysis for. */
  context?: string;
  /** Inductive validity cores: the elements that a proof needs. */
  ivcs: KProperty[][];
  /** Elements that are in every IVC. */
  must?: KProperty[];
  /** Index of the IVC shown in the editor; -1 is the must set. */
  activeIvc?: number;
  /** Minimal cut sets. In each, the first element is the falsified property. */
  mcss: KProperty[][];
  activeMcs?: number;
}

export interface KComponent {
  name: string;
  /** `node`, `function`, `lemma`, `typeDecl`, `constDecl` or `paramDecl`. */
  declaration: string;
  kind: ComponentKind;
  line: number;
  endLine: number;
  /** Line of the contract; the line of the component when it has none. */
  contractLine: number;
  /** A node or function without a body. */
  imported: boolean;
  hasRefType: boolean;
  /** State while there are no results: `pending`, `stopped`, `errored` or `passed`. */
  idleState: State;
  running: boolean;
  analyses: KAnalysis[];
}

/** What can be done with a component: the code lenses of the extension. */
export type Action =
  'check' | 'minimalCutSet' | 'realizability' | 'simulate' | 'raw' | 'reveal' | 'cancel';

export const ACTION_TITLES: Record<Action, string> = {
  check: 'Check Properties',
  minimalCutSet: 'Check Minimal Cut Set',
  realizability: 'Check Realizability',
  simulate: 'Simulate',
  raw: 'Raw Output',
  reveal: 'Show in Explorer',
  cancel: 'Cancel',
};

/** An icon in the margin of the editor. */
export interface LineMarker {
  line: number;
  state: State;
  /** Shown on hover. */
  title: string;
  /** Component and property whose trace opens when the marker is clicked. */
  trace?: { component: string; property: string };
}

function componentKind(declaration: string): ComponentKind {
  switch (declaration) {
    case 'typeDecl':
    case 'constDecl':
    case 'paramDecl':
    case 'lemmaDecl':
      return declaration;
    case 'lemma':
      return 'lemmaDecl';
    default:
      // `node` and `function`
      return 'nodeDecl';
  }
}

/** Builds the components of a document from the answer of `kind2/getComponents`. */
export function toComponents(wire: WireComponent[], uri: string): KComponent[] {
  return wire
    .filter((component) => component.file === uri)
    .map((component) => ({
      name: component.name,
      declaration: component.kind,
      kind: componentKind(component.kind),
      line: component.startLine,
      endLine: component.endLine ?? component.startLine,
      contractLine: component.contractStartLine ?? component.startLine,
      imported: component.imported === 'true',
      hasRefType: component.containsRefinementType === 'true',
      idleState: 'pending' as State,
      running: false,
      analyses: [],
    }))
    .sort((a, b) => a.line - b.line);
}

/** The code lenses of a component, in the order the extension shows them. */
export function actionsOf(component: KComponent): Action[] {
  if (component.running) {
    return ['cancel', 'simulate', 'raw', 'reveal'];
  }
  if (component.imported) {
    return ['realizability', 'simulate', 'reveal'];
  }
  switch (component.kind) {
    case 'typeDecl':
    case 'paramDecl':
      return ['realizability', 'reveal'];
    case 'constDecl':
      return ['check', 'realizability', 'reveal'];
    case 'lemmaDecl':
      return ['check', 'raw', 'reveal'];
    default:
      return ['check', 'minimalCutSet', 'realizability', 'simulate', 'raw', 'reveal'];
  }
}

export function canCheck(component: KComponent): boolean {
  return !component.imported && actionsOf({ ...component, running: false }).includes('check');
}

export function canSimulate(component: KComponent): boolean {
  return actionsOf({ ...component, running: false }).includes('simulate');
}

const isPassed = (state: State) => state === 'passed' || state === 'reachable';
const isFailed = (state: State) => state === 'failed' || state === 'unreachable';

/** The states of a component. A realizability check gives one per part that was checked. */
export function componentStates(component: KComponent): State[] {
  if (component.running) {
    return ['running'];
  }
  if (component.analyses.length === 0) {
    return [component.idleState];
  }
  const passed = new Set<string>();
  const failed = new Set<string>();
  const unknown = new Set<string>();
  const errored = new Set<string>();
  const states: State[] = [];
  for (const analysis of component.analyses) {
    for (const property of analysis.properties) {
      if (isPassed(property.state)) {
        passed.add(property.name);
      }
      if (isFailed(property.state)) {
        failed.add(property.name);
      }
      if (property.state === 'unknown') {
        unknown.add(property.name);
      }
      if (property.state === 'errored') {
        errored.add(property.name);
      }
    }
    const { realizability, realizabilitySource: source } = analysis;
    // A type without a refinement type is trivially realizable.
    if (realizability === 'realizable' && !component.hasRefType && source === 'type') {
      return ['type realizable'];
    }
    if (realizability && (source === 'contract' || source === 'inputs' || source === 'type')) {
      states.push(`${source} ${realizability}`);
    }
  }
  if (states.length > 0) {
    return states;
  }
  // A property proved by one analysis is not held against the component by another.
  for (const name of passed) {
    failed.delete(name);
    unknown.delete(name);
  }
  if (errored.size > 0) {
    return ['errored'];
  }
  if (failed.size > 0) {
    return ['failed'];
  }
  if (passed.size > 0) {
    return ['passed'];
  }
  if (component.analyses.some((analysis) => analysis.kind === 'cutSets')) {
    return [component.analyses.some((analysis) => analysis.mcss.length > 0) ? 'failed' : 'passed'];
  }
  return ['unknown'];
}

export function containsUnrealizable(component: KComponent): boolean {
  return componentStates(component).some((state) => state.includes('unrealizable'));
}

/** The state that the icon of a component shows. */
export function displayState(component: KComponent): State {
  return containsUnrealizable(component) ? 'unrealizable' : componentStates(component)[0];
}

/** The properties of all the analyses of a component, one per name, proved ones first. */
export function mergedProperties(component: KComponent): KProperty[] {
  const passed = new Map<string, KProperty>();
  const failed = new Map<string, KProperty>();
  const errored = new Map<string, KProperty>();
  for (const analysis of component.analyses) {
    for (const property of analysis.properties) {
      if (isPassed(property.state)) {
        passed.set(property.name, property);
      } else if (property.state === 'errored') {
        errored.set(property.name, property);
      } else {
        // failed, unreachable, unknown and conflicting
        failed.set(property.name, property);
      }
    }
  }
  // A property proved by one analysis is not held against the component by another.
  for (const name of passed.keys()) {
    failed.delete(name);
  }
  return [...passed.values(), ...failed.values(), ...errored.values()];
}

/** The elements of the IVC that is selected in each analysis. */
export function activeIvcProperties(component: KComponent): KProperty[] {
  return component.analyses.flatMap((analysis) => {
    if (analysis.activeIvc === undefined) {
      return [];
    }
    return analysis.activeIvc === -1
      ? (analysis.must ?? [])
      : (analysis.ivcs[analysis.activeIvc] ?? []);
  });
}

/** The elements of the cut set that is selected in each analysis. */
export function activeMcsProperties(component: KComponent): KProperty[] {
  return component.analyses.flatMap((analysis) =>
    analysis.activeMcs === undefined ? [] : (analysis.mcss[analysis.activeMcs] ?? []),
  );
}

/** Example: `Abstract: none - Concrete: [Count, Even]`. */
export function analysisLabel(analysis: KAnalysis): string {
  if (analysis.kind === 'cutSets') {
    return 'Minimal cut sets';
  }
  if (analysis.realizability === undefined) {
    const list = (names: string[]) => (names.length === 0 ? 'none' : `[${names.join(', ')}]`);
    return `Abstract: ${list(analysis.abstract)} - Concrete: ${list(analysis.concrete)}`;
  }
  if (analysis.realizabilitySource === 'contract' && analysis.realizability === 'unrealizable') {
    return 'contract: conflicting set';
  }
  return analysis.realizabilitySource;
}

// --- Results from the server --------------------------------------------------

/** Finds a component by name. Kind 2 adds the type arguments of a generic node to its name. */
function indexOf(components: KComponent[], name: string): number {
  return components.findIndex((component) => component.name === name.split('<')[0]);
}

function stateOfAnswer(answer: string): State {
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

/** Example: `falsifiable · bmc · k = 1 · 0.079 s`. */
function detailOf(property: WireProperty): string {
  const parts = [property.answer.value];
  if (property.answer.source) {
    parts.push(property.answer.source);
  }
  if (property.k !== undefined) {
    parts.push(`k = ${property.k}`);
  }
  if (property.runtime?.value !== undefined) {
    parts.push(
      `${property.runtime.value} ${property.runtime.unit === 'sec' ? 's' : (property.runtime.unit ?? '')}`.trim(),
    );
  }
  if (property.runtime?.timeout) {
    parts.push('timed out');
  }
  return parts.join(' · ');
}

function elementsOf(set: WireElementSet, state: State): KProperty[] {
  return set.nodes.flatMap((node) =>
    node.elements.map((element) => ({
      name: element.name,
      line: element.line,
      column: element.column,
      state,
    })),
  );
}

const analysisKey = (analysis: { abstract?: string[]; concrete?: string[] }) =>
  JSON.stringify([analysis.abstract ?? [], analysis.concrete ?? []]);

function emptyAnalysis(id: string, kind: KAnalysis['kind']): KAnalysis {
  return {
    id,
    kind,
    abstract: [],
    concrete: [],
    properties: [],
    realizabilitySource: 'unknown',
    ivcs: [],
    mcss: [],
  };
}

function checkAnalysis(wire: WireAnalysis, id: string, previous: KAnalysis | undefined): KAnalysis {
  const analysis: KAnalysis = {
    ...emptyAnalysis(id, 'check'),
    abstract: wire.abstract ?? [],
    concrete: wire.concrete ?? [],
    properties: (wire.properties ?? [])
      // Candidate invariants are not properties of the user.
      .filter((property) => property.isCandidate !== true && property.isCandidate !== 'true')
      .map((property) => ({
        name: property.name,
        line: property.line,
        column: property.column,
        state: stateOfAnswer(property.answer.value),
        expr: property.expr,
        detail: detailOf(property),
        trace: property.counterExample ?? property.witness,
      }))
      // In the order of the program.
      .sort((a, b) => a.line - b.line),
    ivcs: (wire.ivcAnalysis ?? []).map((ivc) => elementsOf(ivc, 'ivc')),
    must: wire.ivcMust ? elementsOf(wire.ivcMust, 'ivc') : undefined,
  };
  // Keep showing the IVC that was selected before this update; else the first one.
  const selected = previous?.activeIvc;
  if (selected === -1 && analysis.must) {
    analysis.activeIvc = -1;
  } else if (selected !== undefined && selected >= 0 && selected < analysis.ivcs.length) {
    analysis.activeIvc = selected;
  } else if (analysis.ivcs.length > 0) {
    analysis.activeIvc = 0;
  }
  return analysis;
}

/**
 * Applies an update of `kind2/check` for the component `main`. With modular
 * analysis, the update also has results for the nodes that `main` calls.
 */
export function applyCheck(
  components: KComponent[],
  main: string,
  results: WireNodeResult[],
): KComponent[] {
  const mainIndex = indexOf(components, main);
  const previous = new Map(
    (components[mainIndex]?.analyses ?? []).map((analysis) => [analysisKey(analysis), analysis]),
  );
  const next = components.slice();
  for (const result of results) {
    const index = indexOf(next, result.name);
    if (index < 0) {
      continue;
    }
    const analyses = result.analyses.map((wire, i) =>
      checkAnalysis(wire, `${result.name}/check/${i}`, previous.get(analysisKey(wire))),
    );
    next[index] = {
      ...next[index],
      analyses,
      // Nothing to prove counts as a success.
      idleState: analyses.length === 0 ? 'passed' : next[index].idleState,
    };
  }
  return next;
}

function realizabilitySource(context: string | undefined): RealizabilitySource {
  switch (context) {
    case 'contract':
      return 'contract';
    case 'environment':
      return 'inputs';
    case 'type':
    case 'global constant':
      return 'type';
    default:
      return 'imported node';
  }
}

/** Applies an update of `kind2/realizability`. */
export function applyRealizability(
  components: KComponent[],
  results: WireNodeResult[],
): KComponent[] {
  const next = components.slice();
  for (const result of results) {
    const index = indexOf(next, result.name);
    if (index < 0) {
      continue;
    }
    const analyses = result.analyses.map((wire, i): KAnalysis => {
      const analysis: KAnalysis = {
        ...emptyAnalysis(`${result.name}/realizability/${i}`, 'realizability'),
        realizability:
          wire.realizabilityResult?.toLowerCase() === 'unrealizable'
            ? 'unrealizable'
            : 'realizable',
        realizabilitySource: realizabilitySource(wire.context),
        context: wire.context,
      };
      if (wire.context === 'contract') {
        // The guarantees and modes that cannot all hold together.
        analysis.properties = (wire.conflictingSet?.[0]?.elements ?? []).map((element) => ({
          name: element.name,
          line: element.line,
          column: element.column,
          state: 'conflicting' as State,
        }));
        analysis.realizability = analysis.properties.length === 0 ? 'realizable' : 'unrealizable';
      }
      return analysis;
    });
    next[index] = {
      ...next[index],
      analyses,
      idleState: analyses.length === 0 ? 'passed' : next[index].idleState,
    };
  }
  return next;
}

/** Applies an update of `kind2/minimalCutSet` for the component `main`. */
export function applyCutSets(
  components: KComponent[],
  main: string,
  results: WireCutSets[],
): KComponent[] {
  const index = indexOf(components, main);
  if (index < 0) {
    return components;
  }
  const next = components.slice();
  if (results.length === 0) {
    next[index] = { ...next[index], analyses: [], idleState: 'unknown' };
    return next;
  }
  const previous = next[index].analyses.find((analysis) => analysis.kind === 'cutSets');
  const analysis: KAnalysis = {
    ...emptyAnalysis(`${main}/cutSets`, 'cutSets'),
    mcss: (results[0].mcsAnalysis ?? []).map((cut) => [
      {
        name: cut.property ?? '',
        line: cut.line ?? 0,
        column: cut.column ?? cut.col,
        state: 'mcs property' as State,
      },
      ...elementsOf(cut, 'mcs cut'),
    ]),
  };
  const selected = previous?.activeMcs;
  if (selected !== undefined && selected < analysis.mcss.length) {
    analysis.activeMcs = selected;
  } else if (analysis.mcss.length > 0) {
    analysis.activeMcs = 0;
  }
  next[index] = { ...next[index], analyses: [analysis] };
  return next;
}

/** Returns the components with one of them changed. */
export function patchComponent(
  components: KComponent[],
  name: string,
  change: (component: KComponent) => KComponent,
): KComponent[] {
  return components.map((component) => (component.name === name ? change(component) : component));
}

/** Selects the IVC (`-1` for the must set) or cut set to show in the editor. */
export function selectSet(
  components: KComponent[],
  component: string,
  analysisId: string,
  kind: 'ivc' | 'mcs',
  index: number,
): KComponent[] {
  return patchComponent(components, component, (c) => ({
    ...c,
    analyses: c.analyses.map((analysis) =>
      analysis.id !== analysisId
        ? analysis
        : kind === 'ivc'
          ? { ...analysis, activeIvc: index }
          : { ...analysis, activeMcs: index },
    ),
  }));
}

// --- Editor margin --------------------------------------------------------------

/** How bad a state is: the worst one decides the icon of a line. */
const SEVERITY: State[] = [
  'pending',
  'passed',
  'reachable',
  'realizable',
  'inputs realizable',
  'contract realizable',
  'type realizable',
  'stopped',
  'running',
  'unknown',
  'ivc',
  'mcs cut',
  'mcs property',
  'errored',
  'unreachable',
  'conflicting',
  'unrealizable',
  'inputs unrealizable',
  'contract unrealizable',
  'type unrealizable',
  'failed',
];

/**
 * The icons to show in the margin of the editor: the state of each component
 * on its line, of its contract on the contract's line, of each property on
 * its line, and the elements of the selected IVC and cut set.
 */
export function lineMarkers(components: KComponent[]): LineMarker[] {
  const byLine = new Map<number, LineMarker>();
  const add = (marker: LineMarker) => {
    if (marker.line < 1) {
      return;
    }
    const current = byLine.get(marker.line);
    if (!current) {
      byLine.set(marker.line, marker);
      return;
    }
    const worst =
      SEVERITY.indexOf(marker.state) > SEVERITY.indexOf(current.state) ? marker : current;
    const title = current.title.includes(marker.title)
      ? current.title
      : `${current.title}\n${marker.title}`;
    byLine.set(marker.line, {
      ...worst,
      title,
      trace: worst.trace ?? current.trace ?? marker.trace,
    });
  };

  for (const component of components) {
    const unrealizable = containsUnrealizable(component);
    for (const state of componentStates(component)) {
      if (state.startsWith('contract')) {
        add({ line: component.contractLine, state, title: `${component.name}: ${state}` });
      } else if (
        state.startsWith('inputs') &&
        unrealizable &&
        component.line === component.contractLine
      ) {
        add({ line: component.line, state: 'unrealizable', title: `${component.name}: ${state}` });
      } else {
        add({ line: component.line, state, title: `${component.name}: ${state}` });
      }
    }
    const elsewhere = (property: KProperty) =>
      property.line !== component.line && property.line !== component.contractLine;

    const properties = mergedProperties(component).filter(elsewhere);
    const conflicting = properties.filter((property) => property.state === 'conflicting');
    for (const property of properties) {
      add({
        line: property.line,
        state: property.state,
        title:
          property.state === 'conflicting'
            ? `${property.name}: conflicting set [${conflicting.map((p) => p.name).join(', ')}]`
            : `${property.name}: ${property.state}`,
        trace: property.trace ? { component: component.name, property: property.name } : undefined,
      });
    }
    for (const property of activeIvcProperties(component).filter(elsewhere)) {
      add({
        line: property.line,
        state: 'ivc',
        title: `${property.name}: needed by the proof (IVC)`,
      });
    }
    for (const property of activeMcsProperties(component).filter(elsewhere)) {
      add({
        line: property.line,
        state: property.state,
        title:
          property.state === 'mcs property'
            ? `Cut property: ${property.name}`
            : `${property.name}: in the minimal cut set`,
      });
    }
  }
  return [...byLine.values()].sort((a, b) => a.line - b.line);
}

/** Counts of the properties of all components, for the status bar. */
export function summarize(components: KComponent[]): {
  passed: number;
  failed: number;
  unknown: number;
} {
  const summary = { passed: 0, failed: 0, unknown: 0 };
  for (const component of components) {
    const seen = new Map<string, State>();
    for (const analysis of component.analyses) {
      if (analysis.kind !== 'check') {
        continue;
      }
      for (const property of analysis.properties) {
        const current = seen.get(property.name);
        if (!current || (isPassed(property.state) && !isPassed(current))) {
          seen.set(property.name, property.state);
        }
      }
    }
    for (const state of seen.values()) {
      if (isPassed(state)) {
        summary.passed++;
      } else if (isFailed(state)) {
        summary.failed++;
      } else {
        summary.unknown++;
      }
    }
  }
  return summary;
}
