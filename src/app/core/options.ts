import { WireArgument } from './wire';

/** A Kind 2 command line option that can be set from the Options tab. */
export interface OptionDef {
  /** Name without dashes, e.g. `smt_solver`. */
  name: string;
  /** `flag` options take no value. */
  type: 'string' | 'boolean' | 'int' | 'float' | 'flag';
  description: string;
  /** Value given to the option when it is added. */
  initial: string;
  choices: string[];
  min: number | null;
  max: number | null;
}

/** Options and values, e.g. `{ smt_solver: 'Z3', timeout: '30' }`. */
export type OptionValues = Record<string, string>;

export const DEFAULT_OPTIONS: OptionValues = { smt_solver: 'Z3', timeout: '30' };

/** Options that always have a control, in display order. */
export const PINNED_OPTIONS = ['timeout', 'smt_solver', 'modular', 'compositional'];

/** Options that make no sense from a web page: the server sets or needs them itself. */
const HIDDEN_OPTIONS = new Set(['xml', 'version', 'color']);

function initialValue(arg: WireArgument): string {
  const fallback = (arg.defaultValue ?? '').trim();
  switch (arg.type) {
    case null:
    case undefined:
      return '';
    case 'boolean':
      // Adding a boolean option is asking for the opposite of its default.
      return fallback === 'true' ? 'false' : 'true';
    case 'string': {
      const choices = arg.allowedValues ?? [];
      return choices.includes(fallback) ? fallback : (choices[0] ?? fallback);
    }
    default: {
      const n = Number(fallback);
      return fallback !== '' && Number.isFinite(n)
        ? String(Math.min(Math.max(n, arg.min), arg.max))
        : String(arg.min);
    }
  }
}

/** Converts the answer of `GET arguments` into option definitions, sorted by name. */
export function toOptionDefs(args: Record<string, WireArgument>): OptionDef[] {
  return Object.entries(args)
    .filter(([name]) => !HIDDEN_OPTIONS.has(name))
    .map(([name, arg]): OptionDef => {
      const numeric = arg.type === 'int' || arg.type === 'float';
      return {
        name,
        type: arg.type ?? 'flag',
        description: (arg.description ?? '').replace(/\s*\n\s*/g, ' · ').trim(),
        initial: initialValue(arg),
        choices: arg.allowedValues ?? [],
        min: numeric ? arg.min : null,
        max: numeric ? arg.max : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Makes a value acceptable to the server, or returns `null` if it cannot be.
 *
 * Example: `normalizeOption(timeout, '500')` is `'300'` when the maximum is 300.
 */
export function normalizeOption(def: OptionDef, value: string): string | null {
  const text = value.trim();
  switch (def.type) {
    case 'flag':
      return '';
    case 'boolean':
      return text === 'true' || text === 'false' ? text : null;
    case 'string':
      return def.choices.length === 0 || def.choices.includes(text) ? text : null;
    default: {
      const n = Number(text);
      if (text === '' || !Number.isFinite(n)) {
        return null;
      }
      const clamped = Math.min(Math.max(n, def.min ?? -Infinity), def.max ?? Infinity);
      // The server reads the timeout as a whole number of seconds.
      return String(def.type === 'int' || def.name === 'timeout' ? Math.round(clamped) : clamped);
    }
  }
}

/** Finds options by name or description. Example: `searchOptions(defs, 'ic3')`. */
export function searchOptions(
  defs: OptionDef[],
  query: string,
  exclude: Set<string>,
  limit = 8,
): OptionDef[] {
  const q = query.trim().toLowerCase();
  if (q === '') {
    return [];
  }
  const matches = defs.filter(
    (def) =>
      !exclude.has(def.name) &&
      (def.name.toLowerCase().includes(q) || def.description.toLowerCase().includes(q)),
  );
  const rank = (def: OptionDef) =>
    def.name.toLowerCase().startsWith(q) ? 0 : def.name.toLowerCase().includes(q) ? 1 : 2;
  return matches.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, limit);
}
