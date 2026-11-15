/**
 * JSON shapes returned by kind2-webservices.
 *
 * The service maps Kind 2's XML output to JSON, so the names follow the XML
 * elements (`Log`, `NodeAnalysis`, `Property`, ...).
 */

export interface WireLog {
  /** `info`, `note`, `warn`, `error` or `fatal`. */
  class: string | null;
  source: string | null;
  /** 1-based; 0 when the message has no position. */
  line: number;
  column: number;
  value: string | null;
}

export interface WireValue {
  instant: number;
  value: string | null;
}

export interface WireStream {
  name: string;
  /** `bool`, `int`, `real`, `subrange`, `enum`, `array`, ... */
  type: string | null;
  /** `input`, `output` or `local`. */
  class: string | null;
  /** Bounds of a `subrange`. */
  min: number;
  max: number;
  /** Comma separated values of an `enum`. */
  values: string | null;
  Value: WireValue[] | null;
}

export interface WireNode {
  name: string;
  Stream: WireStream[] | null;
  Node: WireNode[] | WireNode | null;
}

export interface WireProperty {
  name: string;
  line: number;
  column: number;
  scope: string | null;
  /** Length of the counterexample, minus one. */
  K: number;
  Runtime: { unit: string | null; timeout: string | null; value: number } | null;
  /** `value` is `valid`, `falsifiable`, `unknown`, `reachable` or `unreachable`. */
  Answer: { source: string | null; value: string | null } | null;
  CounterExample: { Node: WireNode | null } | null;
}

export interface WireAnalysis {
  top: string | null;
  /** Comma separated node names. */
  concrete: string | null;
  abstract: string | null;
  assumptions: string | null;
  Property: WireProperty[] | null;
}

export interface WireNodeAnalysis {
  name: string;
  Analysis: WireAnalysis[] | null;
}

export interface WireResults {
  jobId: string | null;
  jobFinished: boolean;
  timeout?: string | null;
  Log: WireLog[] | null;
  NodeAnalysis: WireNodeAnalysis[] | null;
  Execution: { Node: WireNode | null } | null;
}

/** One Kind 2 command line option, as listed by `GET arguments`. */
export interface WireArgument {
  /** `null` for a flag that takes no value. */
  type: 'string' | 'boolean' | 'int' | 'float' | null;
  prefix: string;
  allowedValues: string[] | null;
  description: string | null;
  defaultValue: string | null;
  min: number;
  max: number;
}
