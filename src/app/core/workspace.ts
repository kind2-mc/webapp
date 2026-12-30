import { Injectable, inject, signal } from '@angular/core';

import { Examples, describeHttpError } from './examples';
import { Kind2 } from './kind2';
import { Action, KAnalysis, KComponent, KProperty } from './model';
import { PROGRAM_PREFIX, programFromFragment, programToFragment } from './share-link';
import { readStored, writeStored } from './storage';

export type PanelTab = 'results' | 'simulation' | 'log' | 'settings';

interface Draft {
  /** URL fragment the draft was started from, e.g. `examples/Abs`. */
  origin: string;
  code: string;
  fileName: string;
}

const DRAFT_KEY = 'kind2.draft';
const EXAMPLE_PREFIX = 'examples/';

/** The URL fragment without `#`, e.g. `examples/Abs`. */
function currentFragment(): string {
  const raw = window.location.hash.replace(/^#\/?/, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** The program being edited, and what the page does with it. */
@Injectable({ providedIn: 'root' })
export class Workspace {
  private readonly exampleFiles = inject(Examples);
  readonly kind2 = inject(Kind2);

  // --- Document -------------------------------------------------------------
  readonly code = signal('');
  readonly fileName = signal('untitled.lus');
  readonly loadingDocument = signal(false);

  // --- Examples -------------------------------------------------------------
  readonly examples = signal<string[]>([]);
  readonly examplesStatus = signal<'loading' | 'ready' | 'error'>('loading');
  readonly activeExample = signal<string | null>(null);

  // --- Page -----------------------------------------------------------------
  readonly activeTab = signal<PanelTab>('results');
  /** Position the editor should scroll to. `seq` changes on every request. */
  readonly reveal = signal<{ line: number; column: number; seq: number } | null>(null);
  readonly toast = signal<{ text: string; kind: 'info' | 'error'; seq: number } | null>(null);
  private seq = 0;
  private draftTimer: ReturnType<typeof setTimeout> | undefined;

  // ==========================================================================
  // Start-up and URL
  // ==========================================================================

  /** Starts Kind 2, loads what the URL points to, and follows URL changes. */
  start(): void {
    this.kind2.notify = (text, kind) => this.notify(text, kind);
    this.kind2.start(this.code());
    void this.loadExamples();
    void this.openFromLocation(true);
    window.addEventListener('hashchange', () => void this.openFromLocation(false));
  }

  /**
   * URL fragments:
   *   #examples/StopwatchSpec   an example
   *   #program/S0ksSs0r...      a program, in the link itself (share-link.ts)
   */
  private async openFromLocation(restoreDraft: boolean): Promise<void> {
    const origin = currentFragment();
    const draft = restoreDraft ? readStored<Draft>(DRAFT_KEY) : null;
    if (draft && draft.origin === origin && draft.code.trim() !== '') {
      this.setDocument(draft.code, draft.fileName);
      this.activeExample.set(
        origin.startsWith(EXAMPLE_PREFIX) ? origin.slice(EXAMPLE_PREFIX.length) : null,
      );
      return;
    }
    if (origin.startsWith(EXAMPLE_PREFIX)) {
      await this.fetchExample(origin.slice(EXAMPLE_PREFIX.length));
    } else if (origin.startsWith(PROGRAM_PREFIX)) {
      try {
        this.setDocument(await programFromFragment(origin), 'shared.lus');
        this.activeExample.set(null);
      } catch {
        this.notify(
          'This link does not hold a whole program. It may have been cut short.',
          'error',
        );
      }
    } else if (origin !== '') {
      this.notify(
        'This link is from the previous web client, which kept shared programs on its server. ' +
          'Ask for a new link.',
        'error',
      );
    }
  }

  private async fetchExample(name: string): Promise<void> {
    this.loadingDocument.set(true);
    try {
      this.setDocument(await this.exampleFiles.code(name), `${name}.luce`);
      this.activeExample.set(name);
    } catch (error) {
      this.notify(`Could not open the example "${name}": ${describeHttpError(error)}`, 'error');
    } finally {
      this.loadingDocument.set(false);
    }
  }

  private setFragment(fragment: string): void {
    const url =
      fragment === '' ? window.location.pathname + window.location.search : '#' + fragment;
    window.history.pushState(null, '', url);
    this.saveDraft();
  }

  // ==========================================================================
  // Document
  // ==========================================================================

  /** Replaces the program and forgets everything computed for the previous one. */
  private setDocument(code: string, fileName: string): void {
    this.code.set(code);
    this.fileName.set(fileName);
    this.kind2.setText(code, true);
  }

  /** Called by the editor on every change. */
  edit(code: string): void {
    if (code === this.code()) {
      return;
    }
    this.code.set(code);
    this.kind2.setText(code);
    clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => this.saveDraft(), 400);
  }

  private saveDraft(): void {
    const draft: Draft = {
      origin: currentFragment(),
      code: this.code(),
      fileName: this.fileName(),
    };
    writeStored(DRAFT_KEY, draft);
  }

  async openExample(name: string): Promise<void> {
    this.setFragment(EXAMPLE_PREFIX + name);
    await this.fetchExample(name);
    this.saveDraft();
  }

  async openFile(file: File): Promise<void> {
    try {
      const code = await file.text();
      this.setDocument(code, file.name);
      this.activeExample.set(null);
      this.setFragment('');
    } catch {
      this.notify(`Could not read ${file.name}.`, 'error');
    }
  }

  /** Saves the program as a file on the user's machine. */
  download(): void {
    const url = URL.createObjectURL(new Blob([this.code()], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = this.fileName();
    link.click();
    URL.revokeObjectURL(url);
  }

  /** Puts the program in the address of the page and copies it. */
  async share(): Promise<void> {
    const code = this.code();
    if (code.trim() === '') {
      this.notify('There is nothing to share: the editor is empty.', 'error');
      return;
    }
    try {
      this.setFragment(await programToFragment(code));
    } catch {
      this.notify('Could not make a link: this browser cannot compress the program.', 'error');
      return;
    }
    this.activeExample.set(null);
    try {
      await navigator.clipboard.writeText(window.location.href);
      this.notify('Link copied. It holds the program itself: nothing is stored anywhere.', 'info');
    } catch {
      this.notify('Copy the link from the address bar to share the program.', 'info');
    }
  }

  private async loadExamples(): Promise<void> {
    this.examplesStatus.set('loading');
    try {
      const names = await this.exampleFiles.names();
      this.examples.set(
        names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
      );
      this.examplesStatus.set('ready');
    } catch {
      this.examplesStatus.set('error');
    }
  }

  reloadExamples(): void {
    void this.loadExamples();
  }

  // ==========================================================================
  // Kind 2
  // ==========================================================================

  /** Checks the top-level components, or stops the checks that are running. */
  check(): void {
    this.activeTab.set('results');
    if (this.kind2.busy()) {
      this.kind2.cancelAll();
    } else {
      void this.kind2.checkTopLevel();
    }
  }

  /** Opens the simulator on the main node. */
  simulate(): void {
    this.activeTab.set('simulation');
    void this.kind2.simulateMain();
  }

  /** Does what a code lens of the VS Code extension does. */
  run(action: Action, component: KComponent): void {
    switch (action) {
      case 'check':
      case 'minimalCutSet':
      case 'realizability':
        this.activeTab.set('results');
        this.kind2.reveal(component.name);
        void this.kind2.analyze(action, component.name);
        break;
      case 'cancel':
        this.kind2.cancel(component.name);
        break;
      case 'simulate':
        this.activeTab.set('simulation');
        void this.kind2.simulate(component.name);
        break;
      case 'raw':
        void this.kind2.showRaw(component.name);
        break;
      case 'reveal':
        this.activeTab.set('results');
        this.kind2.reveal(component.name);
        break;
    }
  }

  showTrace(component: string, analysis: KAnalysis | null, property: KProperty): void {
    this.activeTab.set('simulation');
    void this.kind2.showTrace(component, analysis, property);
  }

  showTraceOf(component: string, property: string): void {
    this.activeTab.set('simulation');
    void this.kind2.showTraceOf(component, property);
  }

  showDeadlock(component: string, analysis: KAnalysis): void {
    this.activeTab.set('simulation');
    void this.kind2.showDeadlock(component, analysis);
  }

  // ==========================================================================
  // Editor and notifications
  // ==========================================================================

  /** Scrolls the editor to a position. Lines and columns are 1-based. */
  goTo(line: number, column = 1): void {
    if (line > 0) {
      this.reveal.set({ line, column: Math.max(column, 1), seq: ++this.seq });
    }
  }

  notify(text: string, kind: 'info' | 'error'): void {
    const seq = ++this.seq;
    this.toast.set({ text, kind, seq });
    setTimeout(
      () => this.toast()?.seq === seq && this.toast.set(null),
      kind === 'error' ? 8000 : 4500,
    );
  }

  dismissToast(): void {
    this.toast.set(null);
  }
}
