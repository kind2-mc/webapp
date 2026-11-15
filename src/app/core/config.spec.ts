import { normalizeApiUrl, resolveLspUrl } from './config';

describe('resolveLspUrl', () => {
  it('defaults to the gateway next to the page, as the VS Code extension uses', () => {
    expect(resolveLspUrl(undefined, 'https://kind.cs.uiowa.edu/app/')).toBe(
      'wss://kind.cs.uiowa.edu/app/lsp',
    );
    expect(resolveLspUrl('lsp', 'http://localhost:4200/#examples/Abs')).toBe(
      'ws://localhost:4200/lsp',
    );
  });

  it('accepts a full address', () => {
    expect(resolveLspUrl('wss://example.org/lsp', 'https://kind.cs.uiowa.edu/app/')).toBe(
      'wss://example.org/lsp',
    );
    expect(resolveLspUrl('/gateway/lsp', 'https://kind.cs.uiowa.edu/app/')).toBe(
      'wss://kind.cs.uiowa.edu/gateway/lsp',
    );
  });
});

describe('normalizeApiUrl', () => {
  it('defaults to the services on the same host', () => {
    expect(normalizeApiUrl(undefined)).toBe('/kindservices/');
  });

  it('adds the trailing slash', () => {
    expect(normalizeApiUrl('https://kind.cs.uiowa.edu/kindservices')).toBe(
      'https://kind.cs.uiowa.edu/kindservices/',
    );
  });
});
