import { createEffect, createRoot, createSignal } from 'solid-js';
import type { ServiceThemeLevel } from '@astral/uadp-renderer';

/**
 * The two render preferences the protocol already defines and the app was
 * ignoring: `UserPreferences.service_theme` and `UserPreferences.reduce_motion`.
 *
 * Both existed in `@astral/uadp-core` and were read by nobody, which meant every
 * themed region silently ran at `full` and the only thing that could quieten an
 * animation was the OS. A preference nothing reads is worse than a missing one:
 * it looks like a promise.
 *
 * `service_theme` is taste and travels as a prop — `ServiceThemedRegion` takes
 * the level and the client floor still applies at every one of them.
 *
 * `reduce_motion` is not taste and cannot travel as a prop, because it must also
 * hold over CSS that a service set inline. So it is enforced the same way the
 * renderer enforces `prefers-reduced-motion`: a stylesheet, with `!important`,
 * which is the only thing that outranks an inline custom property. The two
 * compose in one direction only — the app setting can ADD stillness, never take
 * the OS's away — because a user who told their system to stop animating things
 * has said something stronger than a checkbox in one app.
 */

/* ────────────────────────────────────────────────────────────────────
 * service_theme
 * ──────────────────────────────────────────────────────────────────── */

export const SERVICE_THEME_LEVELS: readonly ServiceThemeLevel[] = ['full', 'palette_only', 'off'];

/** The protocol's default: a service that declares an identity gets to show it. */
export const DEFAULT_SERVICE_THEME: ServiceThemeLevel = 'full';

const LS_SERVICE_THEME = 'astral:service-theme';
const LS_REDUCE_MOTION = 'astral:reduce-motion';

export function resolveServiceThemeLevel(value: string | null | undefined): ServiceThemeLevel {
  return SERVICE_THEME_LEVELS.includes(value as ServiceThemeLevel)
    ? (value as ServiceThemeLevel)
    : DEFAULT_SERVICE_THEME;
}

function readServiceTheme(): ServiceThemeLevel {
  try {
    return resolveServiceThemeLevel(localStorage.getItem(LS_SERVICE_THEME));
  } catch {
    return DEFAULT_SERVICE_THEME;
  }
}

const [serviceTheme, setServiceThemeSignal] = createSignal<ServiceThemeLevel>(readServiceTheme());

export function setServiceTheme(value: string): void {
  const next = resolveServiceThemeLevel(value);
  setServiceThemeSignal(next);
  try {
    localStorage.setItem(LS_SERVICE_THEME, next);
  } catch {}
}

export { serviceTheme };

/* ────────────────────────────────────────────────────────────────────
 * reduce_motion
 * ──────────────────────────────────────────────────────────────────── */

function readReduceMotion(): boolean {
  try {
    return localStorage.getItem(LS_REDUCE_MOTION) === 'true';
  } catch {
    return false;
  }
}

/** The app setting, as the user set it. Not the effective answer — see below. */
const [reduceMotionPref, setReduceMotionSignal] = createSignal<boolean>(readReduceMotion());

/** What the operating system asks for. Live: users change it mid-session. */
const [osReducedMotion, setOsReducedMotion] = createSignal<boolean>(queryOsReducedMotion());

function queryOsReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  query.addEventListener('change', () => setOsReducedMotion(query.matches));
}

export function setReduceMotion(value: boolean): void {
  setReduceMotionSignal(value);
  try {
    localStorage.setItem(LS_REDUCE_MOTION, String(value));
  } catch {}
}

/**
 * The effective answer: OR, never AND.
 *
 * Turning the app switch off does not re-enable motion for someone whose system
 * asks for stillness, and the settings row says so rather than pretending the
 * toggle is the whole story.
 */
export function motionReduced(): boolean {
  return reduceMotionPref() || osReducedMotion();
}

export { reduceMotionPref, osReducedMotion };

/* ────────────────────────────────────────────────────────────────────
 * Enforcement — the stylesheet
 * ──────────────────────────────────────────────────────────────────── */

const STYLE_ID = '__astral-render-prefs';
const ROOT_CLASS = 'astral-reduce-motion';

/**
 * Astral's own tokens, captured under names no service can rebind.
 *
 * `resolveServiceTheme` themes a region by re-declaring Astral's token names
 * (`--text-primary`, `--surface-1`, …) on the region root, which is what lets 28
 * existing components pick a service's identity up for free. The cost is that
 * anything rendered inside a region is themed, including chrome that must stay
 * unmistakably Astral's — a translation provenance badge, a permission prompt.
 *
 * These aliases are declared on `:root`, where they resolve against Astral's own
 * values once and are then inherited as resolved values. A region that rebinds
 * `--text-muted` therefore cannot touch `--astral-own-text-muted`, and
 * `.astral-chrome` uses the aliases to put Astral's identity back for its own
 * subtree.
 */
const CSS = `
:root {
  --astral-own-bg: var(--bg);
  --astral-own-surface-1: var(--surface-1);
  --astral-own-surface-2: var(--surface-2);
  --astral-own-text-primary: var(--text-primary);
  --astral-own-text-secondary: var(--text-secondary);
  --astral-own-text-muted: var(--text-muted);
  --astral-own-accent: var(--accent);
  --astral-own-accent-bg: var(--accent-bg);
  --astral-own-accent-text: var(--accent-text);
  --astral-own-border-subtle: var(--border-subtle);
  --astral-own-border-default: var(--border-default);
  --astral-own-font-caption: var(--font-caption);
  --astral-own-font-small: var(--font-small);
  --astral-own-font-body: var(--font-body);
}

/* Astral speaking as Astral, wherever it is rendered — including inside a
   themed region. Never put service content in here: the point of the class is
   that what it wraps is the client's own statement. */
.astral-chrome {
  --bg: var(--astral-own-bg);
  --surface-1: var(--astral-own-surface-1);
  --surface-2: var(--astral-own-surface-2);
  --text-primary: var(--astral-own-text-primary);
  --text-secondary: var(--astral-own-text-secondary);
  --text-muted: var(--astral-own-text-muted);
  --accent: var(--astral-own-accent);
  --accent-bg: var(--astral-own-accent-bg);
  --accent-text: var(--astral-own-accent-text);
  --border-subtle: var(--astral-own-border-subtle);
  --border-default: var(--astral-own-border-default);
  --font-caption: var(--astral-own-font-caption);
  --font-small: var(--astral-own-font-small);
  --font-body: var(--astral-own-font-body);
  /* Mirrors index.css \`body\`. A service's display face must not end up on
     Astral's own sentences. */
  font-family: 'Space Grotesk', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  /* \`.uadp-theme-region\` sets \`color: var(--uadp-t-ink)\`, which would otherwise
     inherit the service's ink into Astral's own sentences. */
  color: var(--astral-own-text-primary);
}

/* --- Reduced motion, by app setting --------------------------------------
   The renderer's own sheet does this under \`prefers-reduced-motion\`. This block
   is the app switch, and it is deliberately the same shape: \`!important\` so it
   outranks a value set inline from service data, and every motion variable
   zeroed rather than only the ones a given theme happens to use.

   1ms rather than 0ms on the sweeping rule: \`transitionend\` and \`animationend\`
   still fire, so nothing that waits for them (a panel that removes itself when
   its exit finishes) hangs forever. */
.${ROOT_CLASS} *,
.${ROOT_CLASS} *::before,
.${ROOT_CLASS} *::after {
  animation-duration: 1ms !important;
  animation-delay: 0ms !important;
  animation-iteration-count: 1 !important;
  transition-duration: 1ms !important;
  transition-delay: 0ms !important;
}
.${ROOT_CLASS} { scroll-behavior: auto !important; }
.${ROOT_CLASS} .uadp-theme-region,
.${ROOT_CLASS} .uadp-theme-region * {
  --uadp-t-duration: 0ms !important;
  --uadp-t-duration-fast: 0ms !important;
  --uadp-t-stagger: 0ms !important;
  --uadp-t-translate: 0px !important;
  --uadp-t-entrance-scale: 1 !important;
  --uadp-t-press-scale: 1 !important;
  --uadp-t-hover-scale: 1 !important;
}
.${ROOT_CLASS} .uadp-theme-region .uadp-t-enter,
.${ROOT_CLASS} .uadp-theme-region .uadp-t-interactive:hover,
.${ROOT_CLASS} .uadp-theme-region .uadp-t-interactive:active {
  transform: none !important;
}
`;

/** Inject the render-preference stylesheet once per document. */
export function ensureRenderPrefStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = CSS;
  document.head.appendChild(el);
}

/** The stylesheet text, so a test can assert on it without a DOM. */
export const RENDER_PREFS_CSS = CSS;

/**
 * Keep `<html>`'s class in step with the effective answer.
 *
 * `createRoot` because this is module scope, not a component: the effect must
 * own itself and live as long as the document does.
 */
if (typeof document !== 'undefined') {
  ensureRenderPrefStyles();
  createRoot(() => {
    createEffect(() => {
      document.documentElement.classList.toggle(ROOT_CLASS, motionReduced());
    });
  });
}
