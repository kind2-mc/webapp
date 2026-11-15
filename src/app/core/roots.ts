import { KComponent, canCheck, canSimulate } from './model';

const MAIN = '\u0001';

/** Removes comments, keeping a marker where a `--%MAIN` annotation was. */
function stripComments(code: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, ' ');
  const strip = (comment: string) =>
    /^(?:--|\(\*|\/\*)[%!]MAIN\b/.test(comment) ? MAIN + blank(comment).slice(1) : blank(comment);
  // One pass, so that `-- (* text` is a line comment and not the start of a block.
  return code.replace(/--.*$|\(\*[\s\S]*?\*\)|\/\*[\s\S]*?\*\//gm, strip);
}

/** The text of each component, without comments. */
function bodies(code: string, components: KComponent[]): Map<string, string> {
  const lines = stripComments(code).split('\n');
  return new Map(
    components.map((component) => [
      component.name,
      lines.slice(component.line - 1, component.endLine).join('\n'),
    ]),
  );
}

/**
 * The nodes, functions and lemmas that no other component calls: what Kind 2
 * analyzes when it is run on a file without `--lus_main`.
 *
 * Example: in `node a() ...; node b() ... a() ...;` only `b` is top-level.
 */
export function topLevelComponents(code: string, components: KComponent[]): KComponent[] {
  const text = bodies(code, components);
  const called = new Set<string>();
  for (const caller of components) {
    for (const callee of components) {
      if (
        callee !== caller &&
        new RegExp(`\\b${callee.name}\\s*(<<[^>]*>>\\s*)?\\(`).test(text.get(caller.name) ?? '')
      ) {
        called.add(callee.name);
      }
    }
  }
  return components.filter(
    (component) =>
      canCheck(component) &&
      (component.kind === 'nodeDecl' || component.kind === 'lemmaDecl') &&
      !called.has(component.name),
  );
}

/**
 * The component to simulate when none is named: the one annotated with
 * `--%MAIN`, or else the last top-level node.
 */
export function mainComponent(code: string, components: KComponent[]): KComponent | null {
  const candidates = components.filter(canSimulate);
  const text = bodies(code, candidates);
  const annotated = candidates.find((component) => text.get(component.name)?.includes(MAIN));
  if (annotated) {
    return annotated;
  }
  const top = topLevelComponents(code, components).filter(canSimulate);
  return top.at(-1) ?? candidates.at(-1) ?? null;
}
