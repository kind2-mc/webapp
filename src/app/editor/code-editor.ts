import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type * as Monaco from 'monaco-editor/editor';

import { Problem } from '../core/kind2';
import { LspDocumentSymbol, LspLocation } from '../core/lsp/protocol';
import { LineMarker } from '../core/model';
import { IconName, TONE_COLORS, Tone, iconSvg } from '../ui/state-icons';
import { iconOf } from '../ui/state-icons';
import { Lens, editorBridge } from './editor-bridge';
import { escapeMarkdown } from './lustre-scopes';
import { loadMonaco } from './monaco-loader';
import { DARK_THEME, LIGHT_THEME, LUSTRE } from './names';

/** Monaco draws the glyph margin itself, so its icons are styled globally. */
function installGlyphStyles(): void {
  if (document.getElementById('kind-glyph-styles')) {
    return;
  }
  const icons: IconName[] = [
    'passed',
    'failed',
    'unknown',
    'running',
    'pending',
    'errored',
    'stopped',
    'arrow',
  ];
  const tones = Object.keys(TONE_COLORS) as Tone[];
  const style = document.createElement('style');
  style.id = 'kind-glyph-styles';
  style.textContent = [
    '.kind-glyph{-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;' +
      '-webkit-mask-position:center;mask-position:center;-webkit-mask-size:16px 16px;mask-size:16px 16px}',
    '.kind-glyph-action{cursor:pointer}',
    ...icons.map((icon) => {
      const image = `url("data:image/svg+xml,${encodeURIComponent(iconSvg(icon))}")`;
      return `.kind-glyph-icon-${icon}{-webkit-mask-image:${image};mask-image:${image}}`;
    }),
    ...tones.map((tone) => `.kind-glyph-tone-${tone}{background-color:${TONE_COLORS[tone]}}`),
  ].join('\n');
  document.head.appendChild(style);
}

/**
 * The Lustre editor: Monaco, the editor of VS Code.
 *
 *   <app-code-editor [value]="code()" (valueChange)="code.set($event)" />
 */
@Component({
  selector: 'app-code-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!--
      Monaco opens its menus inside this element, outside the editor that
      carries its theme colors. "monaco-component" gives them those colors.
    -->
    <div #host class="host monaco-component"></div>
    @switch (state()) {
      @case ('loading') {
        <div class="veil"><span class="spinner"></span> Loading the editor…</div>
      }
      @case ('failed') {
        <div class="veil" role="alert">
          The editor could not be loaded.
          <button type="button" class="link" (click)="create()">Try again</button>
        </div>
      }
    }
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      height: 100%;
      min-height: 0;
    }
    .host {
      height: 100%;
    }
    .veil {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      color: var(--text-muted);
    }
  `,
})
export class CodeEditor {
  readonly value = input('');
  /** Result icons for the glyph margin. */
  readonly markers = input<LineMarker[]>([]);
  /** Messages of Kind 2 to underline in the text. */
  readonly problems = input<Problem[]>([]);
  /** Actions shown above lines, like the code lenses of VS Code. */
  readonly lenses = input<Lens[]>([]);
  /** Gives the declarations of the program, for the outline. */
  readonly symbols = input<(() => Promise<LspDocumentSymbol[]>) | null>(null);
  /** Gives where the name at a 1-based position is declared. */
  readonly definition = input<((line: number, column: number) => Promise<LspLocation[]>) | null>(
    null,
  );
  readonly dark = input(false);
  /** Position to scroll to; `seq` distinguishes two requests for the same position. */
  readonly reveal = input<{ line: number; column: number; seq: number } | null>(null);

  readonly valueChange = output<string>();
  /** A glyph that has a trace was clicked. */
  readonly markerClick = output<LineMarker>();
  /** Ctrl+Enter or Cmd+Enter. */
  readonly submit = output<void>();
  readonly cursorChange = output<{ line: number; column: number }>();

  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  private readonly ready = computed(() => this.state() === 'ready');
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');

  private monaco!: typeof Monaco;
  private editor!: Monaco.editor.IStandaloneCodeEditor;
  private glyphs!: Monaco.editor.IEditorDecorationsCollection;
  /** Markers behind `glyphs`, in the same order. */
  private shown: LineMarker[] = [];
  /** True while the application, not the user, changes the text. */
  private applying = false;
  private destroyed = false;

  constructor() {
    afterNextRender(() => void this.create());
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      editorBridge.lenses = [];
      editorBridge.symbols = editorBridge.definition = null;
      if (this.ready()) {
        this.editor.getModel()?.dispose();
        this.editor.dispose();
      }
    });

    effect(() => {
      const value = this.value();
      if (this.ready() && value !== this.editor.getValue()) {
        this.applying = true;
        this.editor.setValue(value);
        this.applying = false;
        this.editor.setPosition({ lineNumber: 1, column: 1 });
        this.editor.setScrollTop(0);
      }
    });

    effect(() => {
      const markers = this.markers();
      if (this.ready()) {
        this.showMarkers(markers);
      }
    });

    effect(() => {
      const problems = this.problems();
      if (this.ready()) {
        this.showProblems(problems);
      }
    });

    effect(() => {
      editorBridge.lenses = this.lenses();
      editorBridge.symbols = this.symbols();
      editorBridge.definition = this.definition();
      if (this.ready()) {
        editorBridge.lensesChanged();
      }
    });

    effect(() => {
      const dark = this.dark();
      if (this.ready()) {
        this.monaco.editor.setTheme(dark ? DARK_THEME : LIGHT_THEME);
      }
    });

    effect(() => {
      const target = this.reveal();
      if (!target || !this.ready()) {
        return;
      }
      const model = this.editor.getModel()!;
      const lineNumber = Math.min(Math.max(target.line, 1), model.getLineCount());
      const column = Math.min(Math.max(target.column, 1), model.getLineMaxColumn(lineNumber));
      this.editor.setPosition({ lineNumber, column });
      this.editor.revealPositionInCenter({ lineNumber, column });
      // On a touch screen, focusing would open the keyboard over the result.
      if (!window.matchMedia('(pointer: coarse)').matches) {
        this.editor.focus();
      }
    });
  }

  protected async create(): Promise<void> {
    this.state.set('loading');
    try {
      this.monaco = await loadMonaco();
    } catch (error) {
      console.error(error);
      this.state.set('failed');
      return;
    }
    if (this.destroyed) {
      return;
    }
    const monaco = this.monaco;
    installGlyphStyles();

    const css = getComputedStyle(document.documentElement);
    // On a phone, every column of the margin is taken from the code.
    const compact = window.matchMedia('(max-width: 639px)').matches;
    this.editor = monaco.editor.create(this.host().nativeElement, {
      value: this.value(),
      language: LUSTRE,
      theme: this.dark() ? DARK_THEME : LIGHT_THEME,
      ariaLabel: 'Lustre program',
      placeholder: '-- Write a Lustre program here, or pick an example.',
      fontFamily: css.getPropertyValue('--font-mono').trim() || 'monospace',
      fontSize: parseFloat(css.getPropertyValue('--editor-font-size')) || 13.5,
      tabSize: 2,
      detectIndentation: false,
      // Results are shown left of the line numbers, like test results in VS Code.
      glyphMargin: true,
      lineNumbersMinChars: compact ? 3 : 4,
      folding: !compact,
      automaticLayout: true,
      // Hovers and suggestions may extend over the neighboring panels.
      fixedOverflowWidgets: true,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 8, bottom: 8 },
    });
    this.glyphs = this.editor.createDecorationsCollection();

    this.editor.onDidChangeModelContent(() => {
      if (!this.applying) {
        this.valueChange.emit(this.editor.getValue());
      }
    });
    this.editor.onDidChangeCursorPosition((event) => {
      this.cursorChange.emit({ line: event.position.lineNumber, column: event.position.column });
    });
    this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => this.submit.emit());
    this.editor.onMouseDown((event) => {
      if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) {
        return;
      }
      const line = event.target.position.lineNumber;
      const index = this.glyphs.getRanges().findIndex((range) => range.startLineNumber === line);
      if (index >= 0 && this.shown[index].trace) {
        this.markerClick.emit(this.shown[index]);
      }
    });

    this.state.set('ready');
  }

  /** The icons follow their line when the text is edited. */
  private showMarkers(markers: LineMarker[]): void {
    const monaco = this.monaco;
    const lines = this.editor.getModel()!.getLineCount();
    this.shown = markers.filter((marker) => marker.line >= 1 && marker.line <= lines);
    this.glyphs.set(
      this.shown.map((marker) => {
        const { icon, tone } = iconOf(marker.state);
        const title = marker.trace
          ? `${marker.title}\nClick the icon to show the trace.`
          : marker.title;
        return {
          range: new monaco.Range(marker.line, 1, marker.line, 1),
          options: {
            glyphMarginClassName:
              `kind-glyph kind-glyph-icon-${icon} kind-glyph-tone-${tone}` +
              (marker.trace ? ' kind-glyph-action' : ''),
            glyphMarginHoverMessage: { value: escapeMarkdown(title) },
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
            // Failures also show in the scroll bar.
            overviewRuler:
              tone === 'failed'
                ? { color: '#f14c4c', position: monaco.editor.OverviewRulerLane.Left }
                : undefined,
          },
        };
      }),
    );
  }

  private showProblems(problems: Problem[]): void {
    const monaco = this.monaco;
    const model = this.editor.getModel()!;
    const severities = {
      error: monaco.MarkerSeverity.Error,
      warning: monaco.MarkerSeverity.Warning,
      info: monaco.MarkerSeverity.Info,
    };
    monaco.editor.setModelMarkers(
      model,
      'kind2',
      problems
        // A message about the whole program has no place to underline.
        .filter((problem) => problem.located && problem.line <= model.getLineCount())
        .map((problem) => ({
          severity: severities[problem.severity],
          source: problem.source,
          message: problem.message,
          startLineNumber: problem.line,
          startColumn: problem.column,
          endLineNumber: problem.endLine,
          endColumn: problem.endColumn,
        })),
    );
  }
}
