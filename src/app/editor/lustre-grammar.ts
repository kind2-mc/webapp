import type { languages } from 'monaco-editor/editor';
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma';
import { INITIAL, IRawGrammar, Registry, StateStack } from 'vscode-textmate';

import grammar from './lustre.tmLanguage.json';
import { tokenType } from './lustre-scopes';

/**
 * Highlights Lustre with the TextMate grammar of the Kind 2 extension for
 * VS Code. `lustre.tmLanguage.json` is a copy of
 * vscode-kind2/syntaxes/lustre.tmLanguage.json: to update the highlighting,
 * copy the file again.
 */

const SCOPE_NAME = 'source.lus';
/** Copied next to index.html from vscode-oniguruma (see `assets` in angular.json). */
const ONIG_WASM = 'onig.wasm';

/** Where the tokenizer is at the end of a line. */
class LineState implements languages.IState {
  constructor(readonly stack: StateStack) {}

  clone(): LineState {
    // Rule stacks are immutable.
    return this;
  }

  equals(other: languages.IState): boolean {
    return other instanceof LineState && other.stack.equals(this.stack);
  }
}

export async function createLustreTokensProvider(): Promise<languages.TokensProvider> {
  // TextMate grammars need the Oniguruma regular expression engine.
  const wasm = await fetch(ONIG_WASM);
  if (!wasm.ok) {
    throw new Error(`Could not load ${ONIG_WASM} (HTTP ${wasm.status})`);
  }
  await loadWASM(await wasm.arrayBuffer());

  const registry = new Registry({
    onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
    loadGrammar: async (scopeName) =>
      scopeName === SCOPE_NAME ? (grammar as unknown as IRawGrammar) : null,
  });
  const lustre = await registry.loadGrammar(SCOPE_NAME);
  if (!lustre) {
    throw new Error('Could not load the Lustre grammar');
  }

  return {
    getInitialState: () => new LineState(INITIAL),
    tokenize(line, state) {
      const result = lustre.tokenizeLine(line, (state as LineState).stack);
      return {
        endState: new LineState(result.ruleStack),
        tokens: result.tokens.map((token) => ({
          startIndex: token.startIndex,
          scopes: tokenType(token.scopes),
        })),
      };
    },
  };
}
