/**
 * A minimal reader of Lustre node signatures.
 *
 * Kind 2 v3.0.0 crashes when asked to interpret zero steps of a node that has
 * a contract or a subrange type, so the server cannot always list the streams
 * of the main node. Simulating one step works, but needs the name of at least
 * one input. This file finds one.
 */

export interface InputVariable {
  name: string;
  type: string;
}

export interface NodeSignature {
  name: string;
  inputs: InputVariable[];
}

const MAIN = '\u0001';

/**
 * Removes comments, keeping a marker where a `--%MAIN` annotation was.
 * Like Kind 2, this does not accept spaces inside the annotation: `-- %MAIN` is a comment.
 */
function stripComments(code: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, ' ');
  const strip = (comment: string) =>
    /^(?:--|\(\*|\/\*)[%!]MAIN\b/.test(comment) ? MAIN + blank(comment).slice(1) : blank(comment);
  // One pass, so that `-- (* text` is a line comment and not the start of a block.
  return code.replace(/--.*$|\(\*[\s\S]*?\*\)|\/\*[\s\S]*?\*\//gm, strip);
}

function parseInputs(declarations: string): InputVariable[] {
  const inputs: InputVariable[] = [];
  for (const group of declarations.split(';')) {
    const colon = group.indexOf(':');
    if (colon < 0) {
      continue;
    }
    const type = group
      .slice(colon + 1)
      .replace(/\s+/g, ' ')
      .trim();
    for (const raw of group.slice(0, colon).split(',')) {
      const name = raw.replace(/\bconst\b/, '').trim();
      if (/^[A-Za-z_]\w*$/.test(name)) {
        inputs.push({ name, type });
      }
    }
  }
  return inputs;
}

/**
 * Finds the node that Kind 2 treats as the main one: the node annotated with
 * `--%MAIN`, or the last node of the file.
 *
 * Example: `node f(x, y: int; b: bool) returns (z: int); ...` gives
 * `{ name: 'f', inputs: [{x, int}, {y, int}, {b, bool}] }`.
 */
export function mainNodeSignature(code: string): NodeSignature | null {
  const source = stripComments(code);
  const declaration =
    /\b(?:node|function)\s+(?:imported\s+)?([A-Za-z_]\w*)\s*(?:<<[^>]*>>\s*)?\(([^)]*)\)\s*returns\b/g;
  const found: { name: string; inputs: string; start: number }[] = [];
  for (let match = declaration.exec(source); match; match = declaration.exec(source)) {
    found.push({ name: match[1], inputs: match[2], start: match.index });
  }
  if (found.length === 0) {
    return null;
  }
  const annotated = found.find((node, i) =>
    source.slice(node.start, found[i + 1]?.start ?? source.length).includes(MAIN),
  );
  const main = annotated ?? found[found.length - 1];
  return { name: main.name, inputs: parseInputs(main.inputs) };
}

/**
 * One input of the main node with a value that is valid for its type.
 *
 * Example: `{ name: 'toggle', value: 'false' }`.
 */
export function seedInput(code: string): { name: string; value: string } | null {
  const defaults: Record<string, string> = { bool: 'false', int: '0', real: '0.0' };
  // Simple aliases, e.g. `type event = bool;`
  const source = stripComments(code);
  for (const alias of source.matchAll(/\btype\s+([A-Za-z_]\w*)\s*=\s*(bool|int|real)\s*;/g)) {
    defaults[alias[1]] = defaults[alias[2]];
  }
  const inputs = mainNodeSignature(code)?.inputs ?? [];
  for (const input of inputs) {
    if (Object.hasOwn(defaults, input.type)) {
      return { name: input.name, value: defaults[input.type] };
    }
  }
  for (const input of inputs) {
    const subrange = /^subrange\s*\[\s*(-?\d+)\s*,/.exec(input.type);
    if (subrange) {
      return { name: input.name, value: subrange[1] };
    }
  }
  return null;
}
