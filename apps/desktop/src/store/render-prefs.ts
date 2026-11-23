import { createEffect, createRoot, createSignal } from 'solid-js';
import {
  ensureAstralChromeStyles,
  resolveTextSize,
  setRendererLocale,
  type ServiceThemeLevel,
} from '@astral/uadp-renderer';
import type { TextSize } from '@astral/uadp-core';
import { language } from './language';

/**
 * The render preferences the protocol already defines and the app was ignoring:
 * `UserPreferences.service_theme` and `UserPreferences.reduce_motion`, plus the
 * one piece of language the renderer cannot reach on its own.
 *
 * The first two existed in `@astral/uadp-core` and were read by nobody, which
 * meant every themed region silently ran at `full` and the only thing that could
 * quieten an animation was the OS. A preference nothing reads is worse than a
 * missing one: it looks like a promise.
 *
 * `service_theme` is taste and travels as a prop — `ServiceThemedRegion` takes
 * the level and the client floor still applies at every one of them. So does
 * `reduce_motion` now, but it ALSO stays enforced here as a stylesheet with
 * `!important`, because the prop only changes what the resolver emits on the
 * paths that read it — and its neutral early return does not — while `!important`
 * is the only thing that outranks a custom property set inline. See the CSS below
 * for exactly which region that leaves. The two compose in one direction only —
 * the app setting can ADD stillness, never take the OS's away — because a user who
 * told their system to stop animating things has said something stronger than a
 * checkbox in one app.
 *
 * The locale is the third: `Intl` inside `@astral/uadp-renderer` formatted for
 * the *machine's* locale, so a user reading Astral in Spanish still got
 * `3/12/2026` and `1,234.56`. The package cannot import this store, so the tag
 * is injected, the same way its translator is. Which locale to write a number in
 * is a render preference, which is why it is set from here rather than from a
 * fourth bridge nobody would remember to keep in step.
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
 * font_size — the text size of UADP content
 * ──────────────────────────────────────────────────────────────────── */

const LS_TEXT_SIZE = 'astral:text-size';

function readTextSize(): TextSize {
  try {
    return resolveTextSize(localStorage.getItem(LS_TEXT_SIZE));
  } catch {
    return resolveTextSize(null);
  }
}

/**
 * `UserPreferences.font_size`. It is the base of the type scale inside themed
 * regions only (UADP content); app chrome keeps its own sizes. Local like the
 * other render preferences: the desktop keeps no synced UserProfile for them.
 */
const [textSize, setTextSizeSignal] = createSignal<TextSize>(readTextSize());

export function setTextSize(value: string): void {
  const next = resolveTextSize(value);
  setTextSizeSignal(next);
  try {
    localStorage.setItem(LS_TEXT_SIZE, next);
  } catch {}
}

export { textSize };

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
 * The chrome escape hatch used to live here — the `--astral-own-*` aliases and
 * `.astral-chrome`. It now lives in `@astral/uadp-renderer`
 * (`lib/chrome-tokens.ts`) and is injected by `ensureAstralChromeStyles`.
 *
 * It moved because the renderer owns the list of Astral token names a themed
 * region rebinds, and a guard whose token list sits in a different package from
 * the rebinding it defends against drifts the first time someone adds a token —
 * leaving an escape hatch that restores most of what it claims to, which is worse
 * than none because it still looks safe. It now also restores things this copy
 * never did; see that file.
 */
const CSS = `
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

/* The themed-region half is now ALSO handled properly: \`ServiceThemedRegion\`
   takes a \`reducedMotion\` prop that ORs into the resolver, and the one call site
   (\`FloatingPanel\`) passes it, so a themed region emits zeroed motion variables
   inline and never animates in the first place.

   This block is not therefore redundant, and the reason is worth writing down so
   nobody deletes it twice. \`resolveServiceTheme\` returns its neutral resolution
   from an early \`return\` — for an absent theme and for one that fails validation
   — and that return never reads \`reducedMotion\`. The neutral vars carry Astral's
   own 160ms/150ms, and \`.uadp-theme-region .uadp-t-interactive\` declares a
   transition on \`--uadp-t-duration-fast\` for EVERY region, themed or not. So the
   most common region there is — an un-themed service, which is most of them —
   still has live 150ms paint inline that only \`!important\` can outrank.

   It is the same belt-and-braces the renderer's own sheet applies to
   \`prefers-reduced-motion\`, for the same reason: the user's setting is a veto,
   not an input. */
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

/* Ambient motion (§20.4) is the one continuous thing in the vocabulary, and the
   sweeping rule above is not enough for it: \`animation-iteration-count: 1\` ends
   a loop, but it still runs one cycle of it, and "the logo breathed once when I
   opened the panel" is not what someone who asked for stillness asked for.

   The resolver already collapses every ambient role when this setting is on,
   and the run controller never turns on, so in practice nothing here has
   anything to switch off. It is the belt to those braces, for the same reason
   the block above it exists: the user's setting is a veto, and a veto that
   depends on one code path being correct is a preference, not a veto. */
.${ROOT_CLASS} .uadp-theme-region .uadp-t-mark,
.${ROOT_CLASS} .uadp-theme-region .uadp-t-lockup-halo,
.${ROOT_CLASS} .uadp-theme-region .uadp-t-wordmark,
.${ROOT_CLASS} .uadp-theme-region .uadp-t-connector::after {
  animation: none !important;
  transform: none !important;
  opacity: 1 !important;
  background-position: 0% 50% !important;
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

/* ────────────────────────────────────────────────────────────────────
 * Boot
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Keep `<html>`'s class and the renderer's locale in step with what the user set.
 *
 * `createRoot` because this is module scope, not a component: the effects must own
 * themselves and live as long as the document does.
 *
 * The locale effect re-injects on every language change rather than once at boot,
 * because `rlocale()` is read inside JSX: a panel that is already on screen
 * re-renders its dates and amounts in the new language instead of keeping the old
 * ones until it is re-fetched.
 */
if (typeof document !== 'undefined') {
  ensureRenderPrefStyles();
  // `.astral-chrome` is used by app chrome that can render before any themed
  // region mounts, so the escape hatch is injected at boot rather than waiting
  // for the first region to bring it in.
  ensureAstralChromeStyles();
  createRoot(() => {
    createEffect(() => {
      document.documentElement.classList.toggle(ROOT_CLASS, motionReduced());
    });
    createEffect(() => {
      setRendererLocale(language());
    });
  });
}
