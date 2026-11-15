import { State } from '../core/model';

/**
 * Result icons, taken from the Kind 2 extension for VS Code
 * (vscode-kind2/icons). They use `currentColor`, so CSS decides the color.
 */

export type IconName =
  | 'passed'
  | 'failed'
  | 'unknown'
  | 'running'
  | 'pending'
  | 'errored'
  | 'stopped'
  | 'warning'
  | 'arrow';

/** The color of an icon, as a CSS variable of `styles.css`. */
export type Tone = 'passed' | 'failed' | 'unknown' | 'running' | 'muted';

const CIRCLE =
  'M8.6 1c1.6.1 3.1.9 4.2 2 1.3 1.4 2 3.1 2 5.1 0 1.6-.6 3.1-1.6 4.4-1 1.2-2.4 2.1-4 2.4-1.6.3-3.2.1-4.6-.7-1.4-.8-2.5-2-3.1-3.5C.9 9.2.8 7.5 1.3 6c.5-1.6 1.4-2.9 2.8-3.8C5.4 1.3 7 .9 8.6 1zm.5 12.9c1.3-.3 2.5-1 3.4-2.1.8-1.1 1.3-2.4 1.2-3.8 0-1.6-.6-3.2-1.7-4.3-1-1-2.2-1.6-3.6-1.7-1.3-.1-2.7.2-3.8 1-1.1.8-1.9 1.9-2.3 3.3-.4 1.3-.4 2.7.2 4 .6 1.3 1.5 2.3 2.7 3 1.2.7 2.6.9 3.9.6z';

const TRIANGLE =
  'M7.56 1h.88l6.54 12.26-.44.74H1.44L1 13.26 7.56 1zM8 2.28L2.28 13H13.7L8 2.28zM8.625 12v-1h-1.25v1h1.25zm-1.25-2V6h1.25v4h-1.25z';

/** SVG path data for a 16x16 view box. */
export const ICON_PATHS: Record<IconName, string[]> = {
  passed: ['M6.27 10.87h.71l4.56-4.56-.71-.71-4.2 4.21-1.92-1.92L4 8.6l2.27 2.27z', CIRCLE],
  failed: [
    CIRCLE,
    'M7.9 7.5L10.3 5l.7.7-2.4 2.5 2.4 2.5-.7.7-2.4-2.5-2.4 2.5-.7-.7 2.4-2.5-2.4-2.5.7-.7 2.4 2.5z',
  ],
  unknown: [
    'M7.5 1a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zm0 12a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11zm1.55-8.42a1.84 1.84 0 0 0-.61-.42A2.25 2.25 0 0 0 7.53 4a2.16 2.16 0 0 0-.88.17c-.239.1-.45.254-.62.45a1.89 1.89 0 0 0-.38.62 3 3 0 0 0-.15.72h1.23a.84.84 0 0 1 .506-.741.72.72 0 0 1 .304-.049.86.86 0 0 1 .27 0 .64.64 0 0 1 .22.14.6.6 0 0 1 .16.22.73.73 0 0 1 .06.3c0 .173-.037.343-.11.5a2.4 2.4 0 0 1-.27.46l-.35.42c-.12.13-.24.27-.35.41a2.33 2.33 0 0 0-.27.45 1.18 1.18 0 0 0-.1.5v.66H8v-.49a.94.94 0 0 1 .11-.42 3.09 3.09 0 0 1 .28-.41l.36-.44a4.29 4.29 0 0 0 .36-.48 2.59 2.59 0 0 0 .28-.55 1.91 1.91 0 0 0 .11-.64 2.18 2.18 0 0 0-.1-.67 1.52 1.52 0 0 0-.35-.55zM6.8 9.83h1.17V11H6.8V9.83z',
  ],
  running: [
    'M13.507 12.324a7 7 0 0 0 .065-8.56A7 7 0 0 0 2 4.393V2H1v3.5l.5.5H5V5H2.811a6.008 6.008 0 1 1-.135 5.77l-.887.462a7 7 0 0 0 11.718 1.092zm-3.361-.97l.708-.707L8 7.792V4H7v4l.146.354 3 3z',
  ],
  pending: [
    'M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm2.61-4a2.61 2.61 0 1 1-5.22 0 2.61 2.61 0 0 1 5.22 0z',
  ],
  errored: [TRIANGLE],
  warning: [TRIANGLE],
  stopped: ['M6 6h4v4H6z', CIRCLE],
  arrow: [
    'M13.854 8.14576L8.854 3.14576C8.659 2.95076 8.342 2.95076 8.147 3.14576C7.952 3.34076 7.952 3.65776 8.147 3.85276L12.293 7.99876H2.5C2.224 7.99876 2 8.22276 2 8.49876C2 8.77476 2.224 8.99876 2.5 8.99876H12.293L8.147 13.1448C7.952 13.3398 7.952 13.6568 8.147 13.8518C8.245 13.9498 8.373 13.9978 8.501 13.9978C8.629 13.9978 8.757 13.9488 8.855 13.8518L13.855 8.85176C14.05 8.65676 14.05 8.33976 13.855 8.14476L13.854 8.14576Z',
  ],
};

/** The icon and color of each state, as in `statePath` of the extension. */
export function iconOf(state: State): { icon: IconName; tone: Tone } {
  switch (state) {
    case 'pending':
      return { icon: 'pending', tone: 'muted' };
    case 'running':
      return { icon: 'running', tone: 'running' };
    case 'passed':
    case 'reachable':
    case 'realizable':
    case 'inputs realizable':
    case 'contract realizable':
    case 'type realizable':
      return { icon: 'passed', tone: 'passed' };
    case 'failed':
    case 'unreachable':
    case 'unrealizable':
    case 'inputs unrealizable':
    case 'contract unrealizable':
    case 'type unrealizable':
    case 'conflicting':
      return { icon: 'failed', tone: 'failed' };
    case 'unknown':
      return { icon: 'unknown', tone: 'unknown' };
    case 'stopped':
      return { icon: 'stopped', tone: 'failed' };
    case 'errored':
      return { icon: 'errored', tone: 'failed' };
    // The elements of an inductive validity core (green) and of a minimal cut set.
    case 'ivc':
      return { icon: 'arrow', tone: 'passed' };
    case 'mcs property':
      return { icon: 'arrow', tone: 'failed' };
    case 'mcs cut':
      return { icon: 'arrow', tone: 'unknown' };
  }
}

/** The CSS color of a tone. */
export const TONE_COLORS: Record<Tone, string> = {
  passed: 'var(--passed)',
  failed: 'var(--failed)',
  unknown: 'var(--unknown)',
  running: 'var(--running)',
  muted: 'var(--text-faint)',
};

/** A standalone SVG image of an icon, for use as a CSS mask (the editor's glyph margin). */
export function iconSvg(name: IconName): string {
  const paths = ICON_PATHS[name].map(
    (d) => `<path fill-rule="evenodd" clip-rule="evenodd" d="${d}"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${paths.join('')}</svg>`;
}
