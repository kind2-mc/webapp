import type * as Monaco from 'monaco-editor/editor';

let loading: Promise<typeof Monaco> | null = null;

/**
 * Loads the Monaco editor, once. It is large, so it comes in its own chunk
 * after the page is up.
 */
export function loadMonaco(): Promise<typeof Monaco> {
  loading ??= load().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

async function load(): Promise<typeof Monaco> {
  (globalThis as { MonacoEnvironment?: Monaco.Environment }).MonacoEnvironment = {
    getWorker: () => new Worker(new URL('./monaco.worker', import.meta.url), { type: 'module' }),
  };
  const [monaco, lustre] = await Promise.all([
    import('monaco-editor/editor'),
    import('./lustre-language'),
    import('monaco-editor/features/register.all'),
    loadStylesheet('monaco.css'),
  ]);
  lustre.registerLustre(monaco);
  return monaco;
}

/** `monaco.css` is built from Monaco's stylesheet (see `styles` in angular.json). */
function loadStylesheet(href: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => reject(new Error(`Could not load ${href}`));
    document.head.appendChild(link);
  });
}
