/**
 * How the scopes of the Lustre grammar (lustre.tmLanguage.json) are colored.
 *
 * The colors are those of VS Code's default themes, "Light+" and "Dark+",
 * so that a program looks the same here and in the Kind 2 extension.
 */

export interface ScopeRule {
  /** Scope prefix. Example: `keyword.control` covers `keyword.control.lustre`. */
  token: string;
  light: string;
  dark: string;
  fontStyle?: string;
}

export const SCOPE_RULES: ScopeRule[] = [
  { token: 'comment', light: '008000', dark: '6A9955' },
  { token: 'string', light: 'A31515', dark: 'CE9178' },
  { token: 'constant.numeric', light: '098658', dark: 'B5CEA8' },
  { token: 'constant.language', light: '0000FF', dark: '569CD6' },
  { token: 'keyword', light: '0000FF', dark: '569CD6' },
  { token: 'keyword.control', light: 'AF00DB', dark: 'C586C0' },
  { token: 'keyword.operator', light: '000000', dark: 'D4D4D4' },
  { token: 'storage', light: '0000FF', dark: '569CD6' },
  { token: 'support.type', light: '267F99', dark: '4EC9B0' },
  { token: 'support.function', light: '795E26', dark: 'DCDCAA' },
  { token: 'entity.name.function', light: '795E26', dark: 'DCDCAA' },
  { token: 'entity.name.tag', light: '800000', dark: '569CD6' },
  { token: 'variable', light: '001080', dark: '9CDCFE' },
  { token: 'invalid', light: 'CD3131', dark: 'F44747' },
];

const COLORED = new Set(SCOPE_RULES.map((rule) => rule.token.split('.')[0]));

/**
 * Picks the scope that decides the color of a token: the innermost one that
 * a rule covers.
 *
 * Example: `['source.lus', 'comment.block.lustre', 'temp']` gives
 * `comment.block.lustre`.
 */
export function tokenType(scopes: readonly string[]): string {
  for (let i = scopes.length - 1; i >= 0; i--) {
    if (COLORED.has(scopes[i].split('.')[0])) {
      return scopes[i];
    }
  }
  return '';
}

/** Makes text safe to show in a Monaco hover, which renders Markdown. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\`*_{}[\]()#+\-.!|<>~&]/g, '\\$&')
    .split('\n')
    .join('  \n');
}
