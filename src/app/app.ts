import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';

import { Kind2 } from './core/kind2';
import { ACTION_TITLES, LineMarker, State, actionsOf } from './core/model';
import { readStored, writeStored } from './core/storage';
import { ThemeService } from './core/theme';
import { PanelTab, Workspace } from './core/workspace';
import { CodeEditor } from './editor/code-editor';
import { Lens } from './editor/editor-bridge';
import { ExamplesPanel } from './panels/examples-panel';
import { LogPanel } from './panels/log-panel';
import { PropertiesPanel } from './panels/properties-panel';
import { RawDialog } from './panels/raw-dialog';
import { SettingsPanel } from './panels/settings-panel';
import { SimulationPanel } from './panels/simulation-panel';
import { StateIcon } from './ui/state-icon';

type Layout = 'side' | 'bottom';

interface LayoutPrefs {
  layout?: Layout;
  sideSize?: number;
  bottomSize?: number;
  sidebar?: boolean;
}

const LAYOUT_KEY = 'kind2.layout';
/** Below this width the results go under the editor and the examples become a drawer. */
const NARROW = '(max-width: 899px)';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CodeEditor,
    ExamplesPanel,
    LogPanel,
    PropertiesPanel,
    RawDialog,
    SettingsPanel,
    SimulationPanel,
    StateIcon,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
  host: {
    '(document:keydown.escape)': 'onEscape()',
    '(document:click)': 'menuOpen.set(false)',
  },
})
export class App {
  protected readonly ws = inject(Workspace);
  protected readonly kind2 = inject(Kind2);
  protected readonly themes = inject(ThemeService);

  private readonly prefs = readStored<LayoutPrefs>(LAYOUT_KEY) ?? {};
  private readonly narrowQuery = window.matchMedia(NARROW);
  protected readonly narrow = signal(this.narrowQuery.matches);

  private readonly preferredLayout = signal<Layout>(
    this.prefs.layout === 'bottom' ? 'bottom' : 'side',
  );
  protected readonly layout = computed<Layout>(() =>
    this.narrow() ? 'bottom' : this.preferredLayout(),
  );
  private readonly sideSize = signal(this.prefs.sideSize ?? 460);
  private readonly bottomSize = signal(
    this.prefs.bottomSize ?? Math.round(window.innerHeight * 0.42),
  );
  protected readonly panelSize = computed(() =>
    this.layout() === 'side' ? this.sideSize() : this.bottomSize(),
  );
  protected readonly panelMaximized = signal(false);

  /** On a narrow screen the examples start closed, since they cover the editor. */
  protected readonly sidebarOpen = signal(
    this.narrowQuery.matches ? false : (this.prefs.sidebar ?? true),
  );
  protected readonly menuOpen = signal(false);
  protected readonly cursor = signal({ line: 1, column: 1 });

  private readonly workspace = viewChild.required<ElementRef<HTMLElement>>('workspace');

  protected readonly tabs: { id: PanelTab; label: string; icon: string }[] = [
    { id: 'results', label: 'Properties', icon: 'codicon-checklist' },
    { id: 'simulation', label: 'Simulation', icon: 'codicon-pulse' },
    { id: 'log', label: 'Log', icon: 'codicon-output' },
    { id: 'settings', label: 'Settings', icon: 'codicon-settings-gear' },
  ];

  /**
   * The actions above each component in the editor, as in the VS Code
   * extension: "Check Properties | Simulate | ...".
   */
  protected readonly lenses = computed<Lens[]>(() =>
    this.kind2.components().flatMap((component) =>
      actionsOf(component).map((action) => ({
        line: component.line,
        title: ACTION_TITLES[action],
        run: () => this.ws.run(action, component),
      })),
    ),
  );

  protected readonly symbols = () => this.kind2.symbols();
  protected readonly definition = (line: number, column: number) =>
    this.kind2.definition(line, column);

  protected readonly errorCount = computed(
    () => this.kind2.problems().filter((problem) => problem.severity === 'error').length,
  );
  protected readonly warningCount = computed(
    () => this.kind2.problems().filter((problem) => problem.severity === 'warning').length,
  );

  protected readonly statusIcon = computed<State>(() => {
    if (this.kind2.busy()) {
      return 'running';
    }
    const summary = this.kind2.summary();
    if (summary.failed > 0) {
      return 'failed';
    }
    if (this.errorCount() > 0) {
      return 'errored';
    }
    if (summary.unknown > 0) {
      return 'unknown';
    }
    return summary.passed > 0 ? 'passed' : 'pending';
  });

  /** Example: `25 passed · 1 failed`. */
  protected readonly statusText = computed(() => {
    if (this.kind2.busy()) {
      return 'Checking…';
    }
    const summary = this.kind2.summary();
    const errors = this.errorCount();
    if (summary.passed + summary.failed + summary.unknown === 0) {
      return errors > 0 ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : 'Ready';
    }
    const parts = [`${summary.passed} passed`];
    if (summary.failed > 0) {
      parts.push(`${summary.failed} failed`);
    }
    if (summary.unknown > 0) {
      parts.push(`${summary.unknown} unknown`);
    }
    return parts.join(' · ');
  });

  constructor() {
    this.narrowQuery.addEventListener('change', (event) => {
      this.narrow.set(event.matches);
      if (event.matches) {
        this.sidebarOpen.set(false);
      }
    });
    this.ws.start();
  }

  // --- Header -----------------------------------------------------------------

  protected toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
    this.savePrefs();
  }

  protected onExamplePicked(): void {
    if (this.narrow()) {
      this.sidebarOpen.set(false);
    }
  }

  protected toggleMenu(event: Event): void {
    // Keep the document click handler from closing the menu right away.
    event.stopPropagation();
    this.menuOpen.update((open) => !open);
  }

  protected onFileChosen(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      void this.ws.openFile(file);
    }
    // Allow choosing the same file again.
    input.value = '';
  }

  protected onEscape(): void {
    this.menuOpen.set(false);
    if (this.narrow()) {
      this.sidebarOpen.set(false);
    }
  }

  // --- Editor -----------------------------------------------------------------

  protected onMarkerClick(marker: LineMarker): void {
    if (marker.trace) {
      this.ws.showTraceOf(marker.trace.component, marker.trace.property);
    }
  }

  // --- Panel ------------------------------------------------------------------

  protected selectTab(tab: PanelTab): void {
    this.ws.activeTab.set(tab);
  }

  /** Left, Right, Home and End move between the tabs. */
  protected onTabKey(event: KeyboardEvent): void {
    const current = this.tabs.findIndex((tab) => tab.id === this.ws.activeTab());
    const last = this.tabs.length - 1;
    const next: Record<string, number> = {
      ArrowRight: current === last ? 0 : current + 1,
      ArrowLeft: current === 0 ? last : current - 1,
      Home: 0,
      End: last,
    };
    if (!(event.key in next)) {
      return;
    }
    event.preventDefault();
    const tab = this.tabs[next[event.key]];
    this.selectTab(tab.id);
    document.getElementById('tab-' + tab.id)?.focus();
  }

  protected badge(tab: PanelTab): { text: string; kind: string } | null {
    if (tab === 'results' && this.kind2.summary().failed > 0) {
      return { text: String(this.kind2.summary().failed), kind: 'failed' };
    }
    if (tab === 'log' && this.errorCount() > 0) {
      return { text: String(this.errorCount()), kind: 'failed' };
    }
    if (tab === 'log' && this.warningCount() > 0) {
      return { text: String(this.warningCount()), kind: 'warning' };
    }
    return null;
  }

  protected toggleLayout(): void {
    this.preferredLayout.update((layout) => (layout === 'side' ? 'bottom' : 'side'));
    this.savePrefs();
  }

  protected toggleMaximized(): void {
    this.panelMaximized.update((maximized) => !maximized);
  }

  /** Drags the border between the editor and the panel. */
  protected onSplitterDown(event: PointerEvent): void {
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
    const move = (e: PointerEvent) => this.resizeTo(e.clientX, e.clientY);
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      document.body.style.userSelect = '';
      this.savePrefs();
    };
    document.body.style.userSelect = 'none';
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  /** Arrow keys move the border too. */
  protected onSplitterKey(event: KeyboardEvent): void {
    const side = this.layout() === 'side';
    const grow = side ? 'ArrowLeft' : 'ArrowUp';
    const shrink = side ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== grow && event.key !== shrink) {
      return;
    }
    event.preventDefault();
    this.setPanelSize(this.panelSize() + (event.key === grow ? 24 : -24));
    this.savePrefs();
  }

  private resizeTo(x: number, y: number): void {
    const box = this.workspace().nativeElement.getBoundingClientRect();
    this.setPanelSize(this.layout() === 'side' ? box.right - x : box.bottom - y);
  }

  private setPanelSize(size: number): void {
    const box = this.workspace().nativeElement.getBoundingClientRect();
    if (this.layout() === 'side') {
      this.sideSize.set(Math.round(Math.min(Math.max(size, 280), Math.max(box.width - 240, 280))));
    } else {
      this.bottomSize.set(
        Math.round(Math.min(Math.max(size, 120), Math.max(box.height - 100, 120))),
      );
    }
  }

  private savePrefs(): void {
    const prefs: LayoutPrefs = {
      layout: this.preferredLayout(),
      sideSize: this.sideSize(),
      bottomSize: this.bottomSize(),
      sidebar: this.narrow() ? this.prefs.sidebar : this.sidebarOpen(),
    };
    writeStored(LAYOUT_KEY, prefs);
  }
}
