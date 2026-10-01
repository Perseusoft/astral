/**
 * The first five seconds.
 *
 * On a machine that has never run Astral, the canvas would otherwise open empty
 * with a logo and a sentence. Instead the first thing on it is
 * `astral.perseusoft.tech` — fetched through UADP, composed by the render layer,
 * attributed to its publisher in Astral's own chrome. The product's argument is
 * the screen, not a paragraph about the screen.
 *
 * Three rules this file exists to keep:
 *
 *   1. **Once.** The flag is durable (localStorage), not per-session. The
 *      welcome dialog deliberately returns every launch — it is a ten-second
 *      splash and the playground wants it — but a network fetch that drops a
 *      panel onto the canvas is not a splash, and a returning user with their
 *      own workspace restored must never find one shoved into it.
 *   2. **Never into occupied space.** If a session was restored, the canvas
 *      belongs to the user and this does nothing, flag or no flag.
 *   3. **Fail soft, and say so.** A machine with no network must end up with a
 *      usable app and an honest sentence, never an empty window with an error in
 *      it. A failure leaves the flag unset so the next launch — on the train, at
 *      home, with a connection — gets the introduction it missed.
 */

import { createSignal } from 'solid-js';
import { dataStore } from './data';
import { language } from './language';
import {
  ASTRAL_SERVICE_ID,
  fetchAstralHome,
  providerOf,
  renderingOf,
  siteResultBlocks,
} from '../lib/astral-site';
import { declaredHintsFrom } from '../lib/declared-hints';
import { serviceMapFrom } from '../lib/service-map';
import type { RenderHints } from './data';

/** Durable, and versioned so a future introduction can be shown again on purpose. */
export const FIRST_RUN_KEY = 'astral:first-run:v1';

export type IntroductionOutcome = 'rendered' | 'skipped' | 'failed';

/* ────────────────────────────────────────────────────────────────────
 * The gate
 * ──────────────────────────────────────────────────────────────────── */

export function introductionDone(): boolean {
  try {
    return localStorage.getItem(FIRST_RUN_KEY) === '1';
  } catch {
    // No storage means no memory, and an introduction that repeats forever is
    // worse than one that never happens. Treat it as done.
    return true;
  }
}

export function markIntroductionDone(): void {
  try {
    localStorage.setItem(FIRST_RUN_KEY, '1');
  } catch {
    /* noop — nothing to do about a storage that refuses writes */
  }
}

/**
 * Whether to introduce Astral with Astral.
 *
 * Pure, and takes the panel count rather than reading the store, because the one
 * thing that must never happen — a panel appearing on top of a restored
 * workspace — is worth being able to assert without a DOM.
 */
export function shouldIntroduce(input: { done: boolean; panelCount: number }): boolean {
  return !input.done && input.panelCount === 0;
}

/* ────────────────────────────────────────────────────────────────────
 * The failure, surfaced
 * ──────────────────────────────────────────────────────────────────── */

const [introFailed, setIntroFailed] = createSignal(false);

/**
 * True when the introduction was attempted and could not be rendered.
 *
 * Read by the welcome dialog, which then says so in one line rather than leaving
 * the user to wonder why the canvas they were promised is empty.
 */
export { introFailed };

export function clearIntroFailure(): void {
  setIntroFailed(false);
}

/* ────────────────────────────────────────────────────────────────────
 * The introduction
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The flattened hints the layout heuristics read.
 *
 * `category` from the manifest plus the contents of `ai_hints.rendering`, which
 * is exactly what `RenderHints` documents itself as. The informational types
 * this service publishes are dispatched on their `uadp_type` before any of this
 * is consulted, so it changes nothing today; it is passed because dropping a
 * block a service published is how fields go unread for a release at a time.
 */
function hintsFrom(manifest: unknown): RenderHints {
  const m = manifest as { category?: unknown } | null;
  const rendering = renderingOf(manifest);
  const flat =
    rendering !== null && typeof rendering === 'object' && !Array.isArray(rendering)
      ? (rendering as Record<string, unknown>)
      : {};
  return {
    ...flat,
    ...(typeof m?.category === 'string' ? { category: m.category } : {}),
  };
}

/**
 * Fetch Astral's own home page and put it on the canvas.
 *
 * Returns what happened rather than throwing: every caller is a boot path, and a
 * boot path that can reject is a boot path that can take the app down with it.
 */
export async function introduceAstral(): Promise<IntroductionOutcome> {
  if (!shouldIntroduce({ done: introductionDone(), panelCount: dataStore.panels.length })) {
    return 'skipped';
  }

  try {
    const home = await fetchAstralHome(language());
    dataStore.addRawData(
      ASTRAL_SERVICE_ID,
      home.body,
      hintsFrom(home.manifest),
      declaredHintsFrom(renderingOf(home.manifest)),
      home.report,
      providerOf(home.manifest),
      serviceMapFrom(siteResultBlocks(home.manifest)),
    );
    // Only now. A panel that never arrived is not an introduction given, and the
    // next launch should try again.
    if (dataStore.panels.length === 0) {
      setIntroFailed(true);
      return 'failed';
    }
    markIntroductionDone();
    setIntroFailed(false);
    return 'rendered';
  } catch (err) {
    console.warn('[first-run] could not render astral.perseusoft.tech:', (err as Error)?.message);
    setIntroFailed(true);
    return 'failed';
  }
}
