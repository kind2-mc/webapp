/**
 * Messages of the Kind 2 language server (kind2-language-server), as JSON.
 *
 * The custom requests take positional parameters, for example
 * `kind2/check` takes `[uri, componentName, componentKind]`.
 */

export interface LspPosition {
  /** 0-based. */
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export interface LspDiagnostic {
  range: LspRange;
  /** 1 error, 2 warning, 3 information, 4 hint. */
  severity?: number;
  source?: string;
  message: string;
}

export interface LspDocumentSymbol {
  name: string;
  /** LSP SymbolKind: 5 class, 6 method, 11 interface, 12 function, 14 constant. */
  kind: number;
  range: LspRange;
  selectionRange: LspRange;
}

export interface LspLocation {
  uri: string;
  range: LspRange;
}

/** One element of the answer to `kind2/getComponents`. */
export interface WireComponent {
  /** `node`, `function`, `lemma`, `typeDecl`, `constDecl` or `paramDecl`. */
  kind: string;
  name: string;
  file: string;
  /** 1-based. */
  startLine: number;
  endLine?: number;
  /** Line of the contract, for a node or function that has one. */
  contractStartLine?: number;
  /** `"true"` for a node without a body. */
  imported?: string;
  /** `"true"` for a type declaration that has a refinement type. */
  containsRefinementType?: string;
}

/** A property in the results of `kind2/check`. */
export interface WireProperty {
  name: string;
  /** Candidate invariants are not shown. */
  isCandidate?: boolean | string;
  /** The expression that is checked. */
  expr?: string;
  line: number;
  column: number;
  /** `valid`, `falsifiable`, `reachable`, `unreachable` or `unknown`; `source` is the engine. */
  answer: { source?: string; value: string };
  runtime?: { unit?: string; value?: number; timeout?: boolean };
  /** Length of the trace minus one, or the depth of the induction. */
  k?: number;
  /** Trace of a falsifiable property. */
  counterExample?: WireInterpretation[];
  /** Trace of a reachable property. */
  witness?: WireInterpretation[];
}

/** A set of model elements: an IVC, a must set or a minimal cut set. */
export interface WireElementSet {
  /** For a cut set: the property that the cut falsifies. */
  property?: string;
  line?: number;
  column?: number;
  col?: number;
  nodes: { name: string; elements: WireElement[] }[];
}

export interface WireElement {
  category?: string;
  name: string;
  line: number;
  column: number;
}

export interface WireAnalysis {
  abstract?: string[];
  concrete?: string[];
  properties?: WireProperty[];
  ivcAnalysis?: WireElementSet[];
  ivcMust?: WireElementSet;
  /** For realizability: `contract`, `environment`, `type` or `global constant`. */
  context?: string;
  realizabilityResult?: string;
  conflictingSet?: { name: string; elements: WireElement[] }[];
}

/** One element of the results of check and realizability, per component. */
export interface WireNodeResult {
  name: string;
  analyses: WireAnalysis[];
}

/** The single element of the results of `kind2/minimalCutSet`. */
export interface WireCutSets {
  mcsAnalysis: WireElementSet[];
}

/** A value of a stream at one step. Reals are fractions. */
export type StreamValue = boolean | number | string | { num: number; den: number } | StreamValue[];

export interface WireStream {
  name: string;
  /** `bool`, `int`, `real`, `enum`, `subrange`, `array`, ... */
  type: string;
  /** For `enum`: `{ values }`. For `array`: `{ baseType, sizes }`. For `subrange`: `{ min, max }`. */
  typeInfo?: {
    values?: string[];
    baseType?: string;
    baseTypeInfo?: WireStream['typeInfo'];
    sizes?: number[];
    min?: number;
    max?: number;
  };
  /** `input`, `output`, `local`, `ghost` or `constant`. */
  class: string;
  /** Pairs of step and value. A pair without a value is not computed yet. */
  instantValues: [number, StreamValue?][];
}

/** A node in a trace: the answer of `kind2/interpret`, a counterexample, a deadlock. */
export interface WireInterpretation {
  /** `node` or `function`. */
  blockType: string;
  name: string;
  streams: WireStream[];
  subnodes?: WireInterpretation[];
}
