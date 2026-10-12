/**
 * The half of the pop-out that nobody had written.
 *
 * ## What was missing
 *
 * Two branches built the two ends of "float this video over everything" and
 * neither built the middle. `store/minitv.ts` dispatches a DOM
 * `astral:minitv-popout` carrying a {@link MiniTvHandoff}, deliberately as an
 * event so the store need not import the PiP window's module. `pip/transport.ts`
 * exposes `openPipWindowVerified`, which opens the window and confirms the
 * webview actually booted. At the point the branches were merged:
 *
 *   • nothing anywhere called `openPipWindowVerified`, and
 *   • nothing anywhere listened for `astral:minitv-popout`.
 *
 * Both halves were implemented, both were tested, and the feature could not
 * happen. Pressing "float it over everything" dispatched an event into an empty
 * room: the player stayed where it was, no window opened, and nothing was
 * logged, because from the store's point of view the dispatch succeeded. This
 * repository keeps a count of controls that look live and do nothing; this file
 * is the one that would have been next on it.
 *
 * ## Why a listener here and not an import there
 *
 * The store's reasoning for using an event is sound and is kept: a direct call
 * would make `store/minitv.ts` import the PiP window's transport, which imports
 * `@tauri-apps/api`, which would couple the in-canvas Mini TV to a feature it
 * must work without — the window has to be usable in web mode, where there is
 * no Rust to open a second window with. So the event stays and this is its
 * routing, installed from `App.tsx` next to `astral:read-agentic` and
 * `OPEN_LINK_EVENT`, which cross module boundaries exactly the same way.
 *
 * ## Why failure is safe without doing anything
 *
 * This never tears the inline player down. Ownership moves only when Rust says
 * so, and Rust says so only once the PiP window's gate has *claimed* playback —
 * which it can only do after its JavaScript is running. So a PiP window that
 * fails to boot produces no `playback:yield`, the inline player is never asked
 * to stop, and the video keeps playing where it is. The user sees the pop-out
 * not happen, which is the correct outcome and the one that needs no recovery
 * path.
 */

import {
  embedProviders,
  findProvider,
  type MiniTvPlaybackSnapshot,
  type MiniTvSource,
} from '../components/video';
import { resolveTimeBridge, type PipHandoff } from './playback-handoff';
import { MINITV_POPOUT_EVENT, type MiniTvHandoff } from '../store/minitv';
import { openPipWindowVerified } from '../pip/transport';
import { snapshotPlayback } from '../components/video';

/**
 * Whether the position in a snapshot means anything for this source.
 *
 * `hls` and `file` play through an element we own, so the number was read off
 * that element and is exact. An `embed` is someone else's player in an iframe
 * and the only way to know its playhead is a time bridge — so the answer is
 * whether a bridge exists for the provider *and* whether it got as far as
 * reporting something.
 *
 * This is the field the shell's envelope had no slot for and the PiP window's
 * had, and it is not bookkeeping: it is what lets the UI say "this will restart
 * from the beginning" *before* the user commits to a pop-out, rather than
 * showing them a video that silently jumped to zero afterwards.
 */
export async function timeIsKnownFor(
  source: MiniTvSource,
  snapshot: MiniTvPlaybackSnapshot,
): Promise<boolean> {
  if (source.kind !== 'embed') return true;
  try {
    const provider = findProvider(await embedProviders(), source.provider);
    if (resolveTimeBridge(source, provider) === null) return false;
  } catch {
    // The provider table could not be read. A position we cannot vouch for is
    // one the receiver should not seek to, so this degrades to "restarts" —
    // which is the honest answer and the one already shown to the user.
    return false;
  }
  return snapshot.currentTime > 0;
}

/**
 * Turn the window's handoff into the one that crosses the IPC boundary.
 *
 * The two envelopes were written independently and differ in three ways, all
 * resolved here rather than by changing either side:
 *
 *  • the window carries a `MiniTvChannel` (a source plus the page it came
 *    from); the wire carries the bare `source`, because `pageUrl` is an escape
 *    hatch the *window* draws and the PiP window has no use for it;
 *  • the wire carries `v: 1`, so a blob left in Rust by an older build is
 *    discarded rather than misread;
 *  • the wire carries `timeIsKnown`, which the window's shape had no slot for.
 *
 * A `null` snapshot becomes a snapshot of nothing rather than being passed
 * through, because the receiving end's `parseHandoff` requires the field — and
 * "no snapshot" and "a snapshot that says position 0, paused" are the same
 * instruction, so saying it explicitly costs nothing and removes a branch.
 */
export async function toPipHandoff(handoff: MiniTvHandoff): Promise<PipHandoff> {
  const snapshot = handoff.snapshot ?? snapshotPlayback(null);
  return {
    v: 1,
    source: handoff.channel.source,
    snapshot,
    timeIsKnown: handoff.snapshot === null
      ? false
      : await timeIsKnownFor(handoff.channel.source, snapshot),
  };
}

/**
 * Route `astral:minitv-popout` to the PiP window, for the life of the app.
 *
 * Returns a teardown for `onCleanup`, and a no-op one where there is no DOM.
 */
export function installMiniTvPopoutBridge(): () => void {
  if (typeof window === 'undefined') return () => {};

  const onPopOut = (event: Event): void => {
    const detail = (event as CustomEvent<MiniTvHandoff>).detail;
    if (!detail || !detail.channel) return;
    void (async () => {
      try {
        const verdict = await openPipWindowVerified(await toPipHandoff(detail));
        if (verdict !== 'usable' && import.meta.env.DEV) {
          // `openPipWindowVerified` already warns with the measured detail.
          // This says what it means for the user, which the transport cannot
          // know: nothing moved, and the video they were watching is still
          // playing where it was.
          console.warn('[minitv] pop-out did not come up; staying inline');
        }
      } catch (error) {
        // No Tauri (web mode), or the command is missing. Either way the inline
        // player was never asked to stop, so there is nothing to undo.
        if (import.meta.env.DEV) {
          console.warn('[minitv] could not open the pop-out window:', error);
        }
      }
    })();
  };

  window.addEventListener(MINITV_POPOUT_EVENT, onPopOut);
  return () => window.removeEventListener(MINITV_POPOUT_EVENT, onPopOut);
}
