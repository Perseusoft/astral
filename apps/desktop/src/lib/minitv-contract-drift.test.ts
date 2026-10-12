/**
 * The mirror in `minitv-player-contract.ts`, checked against the original.
 *
 * ## Why there is a mirror at all
 *
 * The player lives behind `@/components/video`'s barrel, on a branch that has
 * not merged yet. A static `import type` from a module that does not exist
 * fails `tsc`, which would mean this window could not be merged until that one
 * was — so every type the window passes or receives is restated in
 * `lib/minitv-player-contract.ts`, copied from that branch's committed source.
 * TypeScript is structural, so the restatements unify with the originals the
 * moment the two branches meet.
 *
 * ## Why this test is the price of that
 *
 * A duplicate is a thing that drifts, and the drift here is the expensive kind:
 * both sides compile, the cast in `MiniTv.tsx` papers over the difference, and
 * the symptom is a video that will not play with no type error anywhere. So
 * this reads the player's own files off disk and asserts that every name the
 * mirror claims is really there.
 *
 * **It is inert while the player branch is unmerged**, and it says so out loud
 * rather than passing silently — a skipped guard that looks like a green one is
 * how a mirror rots. The moment `components/video/` exists it becomes a real
 * assertion, and the moment it fails the right fix is almost never to edit the
 * mirror: it is to delete the mirror and re-export from the barrel, which is
 * what the failure message says.
 *
 * `styles/color-scheme.test.ts` set the precedent for a test that reads project
 * files, and for the same underlying reason — the property being asserted lives
 * in a file the runtime cannot be asked about.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MINITV_CONTROL_BAR_HEIGHT,
  MINITV_GRIP_SIZE,
  MINITV_NO_DRAG_SELECTOR,
  MINITV_RESERVED_TOP,
  sameMiniTvSource,
} from './minitv-player-contract';

const videoDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'components', 'video');
const barrel = join(videoDir, 'index.ts');

/** Present once the player branch has merged; absent before. */
const merged = existsSync(barrel);

const read = (name: string): string => readFileSync(join(videoDir, name), 'utf8');

/**
 * What to do when one of these fails.
 *
 * Spelled out in the message because the obvious reaction — patch the mirror
 * to match — is the wrong one by the time this can fail at all: if these files
 * exist, the import works, and a mirror is no longer buying anything.
 */
const FIX =
  'The player branch has merged, so delete the MIRROR blocks in ' +
  'lib/minitv-player-contract.ts and re-export from ../components/video instead. ' +
  'Patching the mirror to match keeps a duplicate alive for no remaining reason.';

/**
 * Note the asymmetry in how the two kinds of finding are reported.
 *
 * A mirror that has *drifted* fails: both sides compile, the cast in
 * `MiniTv.tsx` hides the difference, and the symptom is a video that will not
 * play with no type error anywhere — exactly the failure a test has to catch
 * because nothing else will.
 *
 * A mirror that is merely *redundant* logs. It was briefly a failure, as a task
 * reminder, and that was a mistake: it would land the merge red for a cleanup,
 * and a red merge gets reverted while a cleanup gets done.
 */

describe('the mirrored player contract', () => {
  it('is a mirror of something that exists, or is waiting for it', () => {
    // Not an assertion about the merge — it is a statement of which mode the
    // rest of this file is running in, so a reader of CI output can tell a
    // guard that passed from a guard that did not run.
    if (!merged) {
      console.log(
        '[minitv] contract drift checks are INERT: components/video/ has not merged yet. ' +
          'They become real assertions when it does.',
      );
    }
    expect(typeof merged).toBe('boolean');
  });

  it.runIf(merged)('names every type the window passes or receives', () => {
    const source = read('source.ts');
    const state = read('state.ts');
    const player = read('MiniTvPlayer.tsx');
    const pip = read('pip.ts');

    for (const name of ['MiniTvSource', 'EmbedSource', 'HlsSource', 'FileSource', 'SubtitleSource']) {
      expect(source, `${name}: ${FIX}`).toContain(name);
    }
    for (const name of ['MiniTvPlaybackSnapshot', 'MiniTvInitialState', 'initialStateFromSnapshot']) {
      expect(state, `${name}: ${FIX}`).toContain(name);
    }
    for (const name of ['MiniTvPlayerProps', 'MiniTvPlayerApi', 'MiniTvStatus', 'MiniTvPresentation']) {
      expect(player, `${name}: ${FIX}`).toContain(name);
    }
    for (const name of ['PipResult', 'PipFailure', 'PipMode']) {
      expect(pip, `${name}: ${FIX}`).toContain(name);
    }
  });

  it.runIf(merged)('names every prop the window actually sets', () => {
    const player = read('MiniTvPlayer.tsx');
    // Exactly the props `MiniTv.tsx` passes. A rename on their side is silent
    // otherwise: an unknown prop on a Solid component is simply ignored, so
    // `presentation` becoming `chrome` would cost the compact layout at the
    // smallest preset and nothing would warn.
    //
    // `source` is the one required prop, so it is declared `source:` while the
    // rest are `name?:`. Matching both forms rather than assuming — the first
    // version of this test assumed, asserted `source?`, and failed on a
    // perfectly correct contract. Which is the whole argument for running a
    // drift check against the real file instead of trusting a copy.
    const declared = (prop: string): boolean =>
      player.includes(`${prop}?:`) || player.includes(`${prop}:`);

    for (const prop of [
      'source',
      'initial',
      'presentation',
      'shortcuts',
      'nativePip',
      'style',
      'onReady',
      'onStatusChange',
      'onError',
      'onRequestFullscreen',
      'onRequestPopOut',
      'onPipChange',
      'onTeardown',
    ]) {
      expect(declared(prop), `prop \`${prop}\`: ${FIX}`).toBe(true);
    }
  });

  it.runIf(merged)('keeps the error fields the window renders', () => {
    const errors = read('errors.ts');
    // `messageKey`, not `message`. The window resolves it through `t()`, and
    // this was the one real mismatch the pre-merge mirror had — caught by
    // type-checking a throwaway merge, not by reading. `retryable` decides
    // whether the error overlay offers a retry at all.
    expect(errors, `messageKey: ${FIX}`).toContain('messageKey');
    expect(errors, `retryable: ${FIX}`).toContain('retryable');
  });

  it.runIf(merged)('names every method the window calls on the handle', () => {
    const player = read('MiniTvPlayer.tsx');
    for (const method of ['snapshot(', 'teardown(', 'requestNativePip(', 'status(']) {
      expect(player, `${method}): ${FIX}`).toContain(method);
    }
  });

  it.runIf(merged)('keeps the three presentation values the window chooses between', () => {
    const player = read('MiniTvPlayer.tsx');
    for (const value of ["'full'", "'compact'", "'bare'"]) {
      expect(player, `presentation ${value}: ${FIX}`).toContain(value);
    }
  });

  it.runIf(merged)('keeps the PiP failure reasons the fallback branches on', () => {
    const pip = read('pip.ts');
    // `unconfirmed` is the one that matters: the WKWebView case where the API
    // takes the call, fires success, and no window appears. If it is ever
    // renamed, `requestMiniTvFallback`'s reason union is wrong and the window
    // stops being able to say why it took over.
    for (const value of ["'unsupported'", "'rejected'", "'unconfirmed'"]) {
      expect(pip, `PipFailure ${value}: ${FIX}`).toContain(value);
    }
  });

  it.runIf(merged)('agrees with the player about what "the same video" means', () => {
    // `sameMiniTvSource` mirrors their `sameSource`, and the window's whole
    // no-restart guarantee rests on the two agreeing: `openMiniTv` uses it to
    // decide whether a press is a channel change or a no-op.
    const source = read('source.ts');
    expect(source, `sameSource: ${FIX}`).toContain('export function sameSource');
    expect(source, `sameSource fields: ${FIX}`).toContain('a.provider === b.provider');
  });

  it.runIf(merged)('is redundant once the barrel is importable, and says so', () => {
    // Deliberately not a failure. The temptation was to fail here as a task
    // reminder — "the merge happened, now collapse the mirror" — and that was
    // wrong: it would land the merge red for a cleanup, and a red merge gets
    // reverted while a cleanup gets done. Every check above already proves the
    // mirror is *equivalent*, which is the property that matters; being a
    // duplicate is a tidiness debt, not a defect.
    const contract = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'minitv-player-contract.ts'),
      'utf8',
    );
    if (!contract.includes("from '../components/video'")) {
      console.log(`[minitv] ${FIX}`);
    }
    expect(contract).toContain('MINITV_NO_DRAG_SELECTOR');
  });
});

describe('the window-side half of the contract, which has no mirror', () => {
  it('reuses the panel layout’s strip height rather than a literal', () => {
    // Both chrome strips are `MINIMIZED_HEIGHT`. Asserted here as well as in
    // the geometry tests because this is the file the player reads the number
    // out of, and the iOS app and the Rust mobile core assert against
    // `panel-layout.ts` to detect exactly this kind of drift.
    expect(MINITV_RESERVED_TOP).toBe(MINITV_CONTROL_BAR_HEIGHT);
  });

  it('matches the player’s real controls with the no-drag selector', () => {
    // Verified against their markup, not assumed: the seek bar is a
    // `role="slider"` with its own `onPointerDown`, the volume control is an
    // `<input type="range">`, and every other control is a `<button>`. All
    // three are matched, so the player has to do nothing for a drag-from-
    // anywhere frame to stop stealing its gestures.
    for (const selector of ['[role="slider"]', 'input', 'button']) {
      expect(MINITV_NO_DRAG_SELECTOR).toContain(selector);
    }
    // The forward-compatible hook, for a control that is none of those.
    expect(MINITV_NO_DRAG_SELECTOR).toContain('[data-minitv-controls]');
  });

  it.runIf(merged)('still matches the player’s controls after a change to them', () => {
    const player = read('MiniTvPlayer.tsx');
    const usesSlider = player.includes('role="slider"');
    const usesInput = player.includes('<input');
    expect(
      usesSlider || usesInput || player.includes('data-minitv-controls'),
      'The player’s controls are no longer <button>/<input>/[role="slider"]. ' +
        'A drag started on one will now move the window instead of seeking. ' +
        'Add `data-minitv-controls` to its control surface, or widen ' +
        'MINITV_NO_DRAG_SELECTOR.',
    ).toBe(true);
  });

  it('keeps the corner grips small enough for a control bar to clear them', () => {
    expect(MINITV_GRIP_SIZE).toBeLessThan(MINITV_CONTROL_BAR_HEIGHT);
  });

  it('decides sameness on provider and id for an embed, and on URL otherwise', () => {
    // The behaviour, not the spelling — this is what `openMiniTv`'s no-restart
    // guard actually depends on.
    const a = { kind: 'embed' as const, provider: 'youtube', videoId: 'dQw4w9WgXcQ' };
    expect(sameMiniTvSource(a, { ...a, title: 'retitled' })).toBe(true);
    expect(sameMiniTvSource(a, { ...a, videoId: 'aaaaaaaaaaa' })).toBe(false);
    expect(sameMiniTvSource(a, { ...a, provider: 'vimeo' })).toBe(false);

    const b = { kind: 'file' as const, url: 'https://cdn.example.com/a.mp4' };
    expect(sameMiniTvSource(b, { ...b, poster: 'x' })).toBe(true);
    expect(sameMiniTvSource(b, { ...b, url: 'https://cdn.example.com/b.mp4' })).toBe(false);
    // Different transports for the same URL are different sources: one goes
    // through hls.js and one straight to the element.
    expect(sameMiniTvSource(b, { kind: 'hls', url: b.url })).toBe(false);
    expect(sameMiniTvSource(null, null)).toBe(true);
    expect(sameMiniTvSource(a, null)).toBe(false);
  });
});
