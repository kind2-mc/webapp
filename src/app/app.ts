import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';

import { LineMarker } from './core/results';
import { readStored, writeStored } from './core/storage';
import { ThemeService } from './core/theme';
import { PanelTab, Workspace } from './core/workspace';
import { CodeEditor } from './editor/code-editor';
import { ExamplesPanel } from './panels/examples-panel';
import { LogPanel } from './panels/log-panel';
import { OptionsPanel } from './panels/options-panel';
import { ResultsPanel } from './panels/results-panel';
import { SimulationPanel } from './panels/simulation-panel';
import { StateIcon } from './ui/state-icon';
import { IconName } from './ui/state-icons';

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
    OptionsPanel,
    ResultsPanel,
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
    { id: 'results', label: 'Results', icon: 'codicon-checklist' },
    { id: 'simulation', label: 'Simulation', icon: 'codicon-pulse' },
    { id: 'log', label: 'Log', icon: 'codicon-output' },
    { id: 'options', label: 'Options', icon: 'codicon-settings-gear' },
  ];

  protected readonly running = computed(() => this.ws.checkStatus() === 'running');

  protected readonly statusIcon = computed<IconName>(() => {
    switch (this.ws.checkStatus()) {
      case 'running':
        return 'running';
      case 'error':
        return 'errored';
      case 'cancelled':
        return 'stopped';
      case 'done': {
        const summary = this.ws.summary();
        if (summary.failed > 0) {
          return 'failed';
        }
        if (this.ws.errorCount() > 0) {
          return 'errored';
        }
        return summary.unknown > 0 ? 'unknown' : 'passed';
      }
      default:
        return 'pending';
    }
  });

  /** Example: `Checked in 1.2 s · 25 passed · 1 failed`. */
  protected readonly statusText = computed(() => {
    const seconds = (this.ws.checkElapsed() / 1000).toFixed(1);
    switch (this.ws.checkStatus()) {
      case 'running':
        return `Checking… ${seconds} s`;
      case 'error':
        return 'Check failed';
      case 'cancelled':
        return 'Check cancelled';
      case 'done': {
        const summary = this.ws.summary();
        const errors = this.ws.errorCount();
        if (summary.total === 0) {
          return errors > 0
            ? `Kind 2 reported ${errors} ${errors === 1 ? 'error' : 'errors'}`
            : `Checked in ${seconds} s · no properties`;
        }
        const parts = [`${summary.passed} passed`];
        if (summary.failed > 0) {
          parts.push(`${summary.failed} failed`);
        }
        if (summary.unknown > 0) {
          parts.push(`${summary.unknown} unknown`);
        }
        return `Checked in ${seconds} s · ${parts.join(' · ')}`;
      }
      default:
        return 'Ready';
    }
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
    if (marker.propertyId) {
      this.ws.showCounterexampleById(marker.propertyId);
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
    if (tab === 'results') {
      const summary = this.ws.summary();
      if (summary.failed > 0) {
        return { text: String(summary.failed), kind: 'failed' };
      }
    }
    if (tab === 'log' && this.ws.problemCount() > 0) {
      return {
        text: String(this.ws.problemCount()),
        kind: this.ws.errorCount() > 0 ? 'failed' : 'warning',
      };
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
