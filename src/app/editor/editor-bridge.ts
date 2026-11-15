import { LspDocumentSymbol, LspLocation } from '../core/lsp/protocol';

/** An action shown above a line of the program, like a code lens of VS Code. */
export interface Lens {
  /** 1-based. */
  line: number;
  title: string;
  run: () => void;
}

/**
 * What the page gives to the Lustre language registered with Monaco.
 *
 * Monaco registers language features once, globally; the editor component
 * fills this in with the data of the page.
 */
export const editorBridge = {
  lenses: [] as Lens[],
  /** Tells Monaco that `lenses` changed. Set when the language is registered. */
  lensesChanged: (): void => undefined,
  /** The declarations of the program, for the outline. */
  symbols: null as null | (() => Promise<LspDocumentSymbol[]>),
  /** Where the name at a 1-based position is declared. */
  definition: null as null | ((line: number, column: number) => Promise<LspLocation[]>),
};
