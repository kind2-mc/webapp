import { InjectionToken } from '@angular/core';

/** Runtime configuration, read from `public/environment.js`. */
export interface KindEnvironment {
  /** Base URL of kind2-webservices (examples, shared programs), e.g. `/kindservices/`. */
  apiUrl: string;
  /** WebSocket URL of the Kind 2 language server gateway, e.g. `wss://host/app/lsp`. */
  lspUrl: string;
  /**
   * Where Kind 2 runs until the user chooses: `server`, the language server,
   * or `browser`, Kind 2 in WebAssembly (public/kind2/).
   */
  engine: Engine;
}

export type Engine = 'server' | 'browser';

declare global {
  interface Window {
    kindEnvironment?: Partial<KindEnvironment>;
  }
}

export const DEFAULT_API_URL = '/kindservices/';
/** Relative to the page: `https://host/app/` gives `wss://host/app/lsp`, as the VS Code extension uses. */
export const DEFAULT_LSP_URL = 'lsp';

export function normalizeApiUrl(url: string | undefined | null): string {
  const value = (url ?? '').trim() || DEFAULT_API_URL;
  return value.endsWith('/') ? value : value + '/';
}

/**
 * Turns the configured address into a WebSocket URL.
 *
 * Example: `lsp` on `https://kind.cs.uiowa.edu/app/` gives `wss://kind.cs.uiowa.edu/app/lsp`.
 */
export function resolveLspUrl(url: string | undefined | null, page: string): string {
  const resolved = new URL((url ?? '').trim() || DEFAULT_LSP_URL, page);
  if (resolved.protocol === 'http:') {
    resolved.protocol = 'ws:';
  } else if (resolved.protocol === 'https:') {
    resolved.protocol = 'wss:';
  }
  resolved.hash = '';
  return resolved.toString();
}

export const KIND_ENVIRONMENT = new InjectionToken<KindEnvironment>('KIND_ENVIRONMENT', {
  providedIn: 'root',
  factory: () => {
    const env = typeof window === 'undefined' ? undefined : window.kindEnvironment;
    return {
      apiUrl: normalizeApiUrl(env?.apiUrl),
      lspUrl: resolveLspUrl(env?.lspUrl, document.baseURI),
      engine: env?.engine === 'browser' ? 'browser' : 'server',
    };
  },
});
