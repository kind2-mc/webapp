import type * as Monaco from 'monaco-editor/editor';

import { LspRange } from '../core/lsp/protocol';
import { editorBridge } from './editor-bridge';
import { createLustreTokensProvider } from './lustre-grammar';
import { SCOPE_RULES } from './lustre-scopes';
import { DARK_THEME, LIGHT_THEME, LUSTRE } from './names';

/** Same as vscode-kind2/language-configuration.json. */
const configuration: Monaco.languages.LanguageConfiguration = {
  comments: { lineComment: '--', blockComment: ['(*', '*)'] },
  brackets: [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ],
  autoClosingPairs: [
    { open: '(', close: ')' },
    { open: '[', close: ']' },
    { open: '{', close: '}' },
    { open: '"', close: '"' },
  ],
  surroundingPairs: [
    { open: '(', close: ')' },
    { open: '[', close: ']' },
    { open: '{', close: '}' },
    { open: '"', close: '"' },
  ],
};

// prettier-ignore
const KEYWORDS = [
  'node', 'function', 'contract', 'lemma', 'imported', 'opaque', 'transparent', 'rec', 'returns',
  'var', 'const', 'param', 'let', 'tel', 'type', 'struct', 'enum', 'subrange', 'of', 'include', 'import',
  'assume', 'guarantee', 'require', 'ensure', 'mode', 'weakly', 'decreases',
  'assert', 'check', 'frame', 'reachable', 'provided', 'assuming', 'invariant', 'from', 'within', 'at',
  'if', 'then', 'else', 'elsif', 'fi', 'otherwise', 'when', 'cond', 'end', 'match', 'with',
  'merge', 'activate', 'every', 'restart', 'condact', 'default', 'current',
  'not', 'and', 'or', 'xor', 'pre', 'fby', 'div', 'mod', 'lsh', 'rsh', 'any', 'true', 'false',
  'bool', 'int', 'real', 'int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64',
];

/** Same as vscode-kind2/snippets/lustre.json. */
const SNIPPETS = [{ label: 'let ... tel', detail: 'Insert let/tel block', body: 'let\n\t$0\ntel' }];

function defineThemes(monaco: typeof Monaco): void {
  const rules = (mode: 'light' | 'dark') =>
    SCOPE_RULES.map((rule) => ({
      token: rule.token,
      foreground: rule[mode],
      fontStyle: rule.fontStyle,
    }));
  // The backgrounds match --surface-0 in styles.css.
  monaco.editor.defineTheme(LIGHT_THEME, {
    base: 'vs',
    inherit: true,
    rules: rules('light'),
    colors: { 'editor.background': '#ffffff' },
  });
  monaco.editor.defineTheme(DARK_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: rules('dark'),
    colors: { 'editor.background': '#1e1f22' },
  });
}

function registerCompletion(monaco: typeof Monaco): void {
  monaco.languages.registerCompletionItemProvider(LUSTRE, {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(
        position.lineNumber,
        word.startColumn,
        position.lineNumber,
        word.endColumn,
      );
      return {
        suggestions: [
          ...SNIPPETS.map((snippet) => ({
            label: snippet.label,
            detail: snippet.detail,
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: snippet.body,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            filterText: 'let',
            range,
          })),
          ...KEYWORDS.map((keyword) => ({
            label: keyword,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: keyword,
            range,
          })),
        ],
      };
    },
  });
}

/** Lines and columns are 0-based in the language server and 1-based in Monaco. */
function toRange(monaco: typeof Monaco, range: LspRange): Monaco.Range {
  return new monaco.Range(
    range.start.line + 1,
    range.start.character + 1,
    range.end.line + 1,
    range.end.character + 1,
  );
}

/** The actions above each component: "Check Properties | Simulate | ...". */
function registerCodeLenses(monaco: typeof Monaco): void {
  const changed = new monaco.Emitter<Monaco.languages.CodeLensProvider>();
  const provider: Monaco.languages.CodeLensProvider = {
    onDidChange: changed.event,
    provideCodeLenses: () => ({
      lenses: editorBridge.lenses.map((lens, index) => ({
        range: new monaco.Range(lens.line, 1, lens.line, 1),
        command: { id: 'kind2.lens', title: lens.title, arguments: [index] },
      })),
      dispose: () => undefined,
    }),
  };
  monaco.editor.registerCommand('kind2.lens', (_accessor, index: number) =>
    editorBridge.lenses[index]?.run(),
  );
  monaco.languages.registerCodeLensProvider(LUSTRE, provider);
  editorBridge.lensesChanged = () => changed.fire(provider);
}

/** The outline (Ctrl+Shift+O) and go to definition (F12), answered by the language server. */
function registerNavigation(monaco: typeof Monaco): void {
  monaco.languages.registerDocumentSymbolProvider(LUSTRE, {
    displayName: 'Kind 2',
    async provideDocumentSymbols() {
      const symbols = (await editorBridge.symbols?.()) ?? [];
      return symbols.map((symbol) => ({
        name: symbol.name,
        detail: '',
        // The kinds of the language server protocol start at 1, Monaco's at 0.
        kind: (symbol.kind - 1) as Monaco.languages.SymbolKind,
        tags: [],
        range: toRange(monaco, symbol.range),
        selectionRange: toRange(monaco, symbol.selectionRange),
      }));
    },
  });
  monaco.languages.registerDefinitionProvider(LUSTRE, {
    async provideDefinition(model, position) {
      // The server reads the name that starts at the position, so point at the
      // start of the word: the cursor may be in the middle or at the end of it.
      const column = model.getWordAtPosition(position)?.startColumn ?? position.column;
      const locations = (await editorBridge.definition?.(position.lineNumber, column)) ?? [];
      return locations.map((location) => ({
        uri: model.uri,
        range: toRange(monaco, location.range),
      }));
    },
  });
}

/** Teaches Monaco about Lustre: brackets, comments, highlighting, completion, themes. */
export function registerLustre(monaco: typeof Monaco): void {
  monaco.languages.register({ id: LUSTRE, extensions: ['.lus'], aliases: ['Lustre', 'lus'] });
  monaco.languages.setLanguageConfiguration(LUSTRE, configuration);
  // The text is shown without colors until the grammar is ready, or if it fails to load.
  monaco.languages.setTokensProvider(
    LUSTRE,
    createLustreTokensProvider().catch((error: unknown) => {
      console.error('Lustre highlighting is not available.', error);
      return { getInitialState: () => PLAIN, tokenize: () => ({ endState: PLAIN, tokens: [] }) };
    }),
  );
  registerCompletion(monaco);
  registerCodeLenses(monaco);
  registerNavigation(monaco);
  defineThemes(monaco);
}

const PLAIN: Monaco.languages.IState = { clone: () => PLAIN, equals: (other) => other === PLAIN };
