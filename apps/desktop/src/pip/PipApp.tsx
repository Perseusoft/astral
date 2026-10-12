/**
 * The Picture-in-Picture window's contents.
 *
 * A borderless always-on-top window has no system chrome, so everything needed
 * to move it, and above all to *close* it, is drawn here. A floating window
 * that cannot be dismissed is not a feature, so the close button is always
 * rendered — revealed on hover or focus, and permanently visible whenever there
 * is nothing playing, which is exactly when it matters most.
 *
 * This window decides nothing about audio. It asks ({@link PlaybackGate}), and
 * until Rust answers, the player is torn down.
 *
 * ## Why `api.teardown()` is the gate's teardown
 *
 * `MiniTvPlayerApi.teardown()` is awaitable, idempotent, destroys the hls.js
 * instance and resolves once every resource is gone. That is precisely the
 * handshake the single-audio-owner invariant needs, so it is used directly
 * rather than wrapped in a second one of our own — two teardown protocols for
 * one teardown is how the losing surface ends up reporting silence it has not
 * achieved.
 */

import { Show, createSignal, onCleanup, onMount } from 'solid-js';
import {
  MiniTvPlayer,
  initialStateFromSnapshot,
  type MiniTvPlayerApi,
} from '../components/video';
import {
  isHandoffFresh,
  measureHandoffGap,
  parseHandoff,
  type PipHandoff,
} from '../lib/playback-handoff';
import { PlaybackGate } from './playback-surface';
import {
  closePipWindow,
  putHandoff,
  takeHandoff,
  tauriPlaybackTransport,
} from './transport';

/** What the window is doing, for the one line of status it can show. */
type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; handoff: PipHandoff }
  /** Nothing to play: opened without a handoff, or with a stale one. */
  | { kind: 'empty'; reason: string };

export default function PipApp() {
  const [status, setStatus] = createSignal<Status>({ kind: 'loading' });
  const [canPlay, setCanPlay] = createSignal(false);
  const [pointerInside, setPointerInside] = createSignal(false);
  const [gapMs, setGapMs] = createSignal<number | null>(null);

  let api: MiniTvPlayerApi | null = null;
  let gate: PlaybackGate | null = null;
  const startedAt = performance.now();

  onMount(() => {
    gate = new PlaybackGate('pip', tauriPlaybackTransport('pip'), {
      // The player's own teardown, awaited. Rust transfers ownership on the
      // confirmation that follows this resolving, so the audio really has
      // stopped before the other window is allowed to start.
      teardown: async () => {
        setCanPlay(false);
        await api?.teardown();
      },
    });

    void (async () => {
      // Pull, do not wait to be pushed: an event emitted when this window was
      // created arrives before this window can listen for it.
      const handoff = parseHandoff(await takeHandoff().catch(() => null));

      if (handoff === null) {
        setStatus({ kind: 'empty', reason: 'Nothing was handed to this window to play.' });
        return;
      }
      if (!isHandoffFresh(handoff)) {
        setStatus({
          kind: 'empty',
          reason: 'The video this window was opened for is no longer current.',
        });
        return;
      }

      setStatus({ kind: 'ready', handoff });

      // Only now ask for the audio. Asking before there is anything to play
      // would silence the main window for nothing.
      setCanPlay(await (gate as PlaybackGate).request());
    })();
  });

  onCleanup(() => {
    gate?.dispose();
    gate = null;
  });

  /**
   * Put the video back in the main window.
   *
   * `api.snapshot()` is synchronous by contract, so the position, rate and
   * level it returns are one coherent instant rather than three reads the user
   * could have seeked between. It is left behind *before* the window closes, so
   * the main window resumes where the user actually was. Ownership returns to
   * the main window through Rust's `Destroyed` hook either way.
   */
  const popBackIn = async () => {
    const current = status();
    if (current.kind === 'ready' && api !== null) {
      await putHandoff({
        ...current.handoff,
        snapshot: api.snapshot(),
      }).catch(() => {
        // A failed handoff means the main window restarts the video. Worth a
        // log line and nothing more — the window still has to close.
        console.warn('[pip] could not hand the playhead back; the video will restart');
      });
    }
    await closePipWindow().catch(() => {});
  };

  const chromeVisible = () => pointerInside() || status().kind !== 'ready';

  return (
    <div
      class="pip-root"
      classList={{ 'pip-chrome-visible': chromeVisible() }}
      onPointerEnter={() => setPointerInside(true)}
      onPointerLeave={() => setPointerInside(false)}
    >
      {/*
        The whole top strip is the drag handle. A borderless window has no title
        bar, and `data-tauri-drag-region` is the only thing that makes it
        movable — which needs `core:window:allow-start-dragging` in
        capabilities/pip.json, without which the window cannot be moved at all.
      */}
      <div class="pip-bar" data-tauri-drag-region>
        <span class="pip-title" data-tauri-drag-region>
          <Show when={status()} keyed>
            {(s) => (s.kind === 'ready' ? (s.handoff.source.title ?? 'Astral') : 'Astral')}
          </Show>
        </span>
        <div class="pip-actions">
          <button
            type="button"
            class="pip-button"
            title="Put it back in the Astral window"
            aria-label="Return to the Astral window"
            onClick={() => void popBackIn()}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M2 3.5h12v9H2zM9.5 8H5.5m0 0 2-2m-2 2 2 2"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          {/*
            Always rendered, never conditional. The one control a floating
            always-on-top window must never be able to lose.
          */}
          <button
            type="button"
            class="pip-button pip-close"
            title="Close"
            aria-label="Close the Picture-in-Picture window"
            onClick={() => void closePipWindow()}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M4 4l8 8M12 4l-8 8"
                fill="none"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </div>
      </div>

      <div class="pip-stage">
        <Show
          when={status().kind === 'ready' ? (status() as { handoff: PipHandoff }).handoff : null}
          keyed
          fallback={
            <div class="pip-message">
              <Show
                when={status().kind === 'empty'}
                fallback={<span class="pip-spinner" aria-label="Loading" />}
              >
                {(status() as { reason: string }).reason}
              </Show>
            </div>
          }
        >
          {(handoff) => (
            <MiniTvPlayer
              source={handoff.source}
              // `startAt` reaches hls.js as its `startPosition`, so the first
              // fragment fetched is the one at the resume point: no visible
              // restart and no wasted fetch. A handoff whose playhead was never
              // readable carries `timeIsKnown: false`, and the UI said so
              // before the user clicked, so it starts at zero.
              initial={
                handoff.timeIsKnown
                  ? initialStateFromSnapshot(handoff.snapshot)
                  : { ...initialStateFromSnapshot(handoff.snapshot), startAt: undefined }
              }
              // The small-window chrome: seek bar, play, mute, and the menus
              // collapsed behind one settings button.
              presentation="compact"
              // This window IS the pop-out. Offering the OS's own
              // Picture-in-Picture here would be a second answer to a question
              // the user has already answered.
              nativePip={false}
              onReady={(handle) => {
                api = handle;
                const gap = measureHandoffGap(startedAt, performance.now());
                setGapMs(gap);
                // The number a user actually experienced, not an estimate.
                console.info(
                  `[pip] handoff gap ${Math.round(gap)}ms (kind=${handoff.source.kind}, ` +
                    `resumed=${handoff.timeIsKnown})`,
                );
              }}
              onEnded={() => void gate?.stop()}
            />
          )}
        </Show>
      </div>

      <Show when={import.meta.env.DEV && gapMs() !== null && canPlay()}>
        <div class="pip-gap" title="Measured handoff gap">
          {Math.round(gapMs() as number)}ms
        </div>
      </Show>
    </div>
  );
}
