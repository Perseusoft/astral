/**
 * The Picture-in-Picture window's contents.
 *
 * A borderless always-on-top window has no system chrome, which means
 * everything the user needs in order to move it, resize it and — above all —
 * close it has to be drawn here. A floating window that cannot be dismissed is
 * not a feature, so the close button is always present and reachable: visible
 * on hover, and permanently visible whenever the pointer is anywhere in the
 * window or the window has focus.
 *
 * The window's own JavaScript decides nothing about audio. It asks
 * ({@link PlaybackGate}), and until Rust answers, `canPlay` is false and the
 * player stays silent.
 */

import { Show, createSignal, onCleanup, onMount } from 'solid-js';
import {
  parseSnapshot,
  isSnapshotFresh,
  measureHandoffGap,
  type PlaybackSnapshot,
} from '../lib/playback-handoff';
import { PlaybackGate } from './playback-surface';
import { MiniTvSlot } from './mini-tv-slot';
import {
  closePipWindow,
  putHandoff,
  setPipAspect,
  takeHandoff,
  tauriPlaybackTransport,
} from './transport';

/** How the window is doing, for the one line of status it can show. */
type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; snapshot: PlaybackSnapshot }
  /** Nothing to play: opened without a snapshot, or with a stale one. */
  | { kind: 'empty'; reason: string };

export default function PipApp() {
  const [status, setStatus] = createSignal<Status>({ kind: 'loading' });
  const [canPlay, setCanPlay] = createSignal(false);
  const [pointerInside, setPointerInside] = createSignal(false);
  /** The measured handoff gap, in ms, shown only in a dev build. */
  const [gapMs, setGapMs] = createSignal<number | null>(null);

  let gate: PlaybackGate | null = null;
  /** The player's live playhead, kept so closing can hand it back. */
  let lastKnown: PlaybackSnapshot | null = null;

  onMount(() => {
    const startedAt = performance.now();

    gate = new PlaybackGate('pip', tauriPlaybackTransport('pip'), {
      teardown: () => {
        // The gate has already set `canPlay` false; mirroring it into the
        // signal is what actually stops the player, because that is the prop
        // the player reads.
        setCanPlay(false);
      },
    });

    void (async () => {
      // Pull, do not wait to be pushed: an event emitted when this window was
      // created arrives before this window can listen for it.
      const raw = await takeHandoff().catch(() => null);
      const snapshot = parseSnapshot(raw);

      if (snapshot === null) {
        setStatus({ kind: 'empty', reason: 'Nothing was handed to this window to play.' });
        return;
      }
      if (!isSnapshotFresh(snapshot)) {
        setStatus({
          kind: 'empty',
          reason: 'The video this window was opened for is no longer current.',
        });
        return;
      }

      lastKnown = snapshot;
      setStatus({ kind: 'ready', snapshot });

      // Only now ask for the audio. Asking before there is anything to play
      // would silence the main window for nothing.
      const granted = await (gate as PlaybackGate).request();
      setCanPlay(granted);
      if (granted) {
        // The number a user actually experienced, start to first playable
        // frame, rather than an estimate. Reported through the log so it shows
        // up in `astral.log` alongside the window opening.
        const gap = measureHandoffGap(startedAt, performance.now());
        setGapMs(gap);
        console.info(`[pip] handoff gap ${Math.round(gap)}ms (kind=${snapshot.kind})`);
      }
    })();
  });

  onCleanup(() => {
    gate?.dispose();
    gate = null;
  });

  /**
   * Put the video back in the main window.
   *
   * The snapshot is left behind *before* the window closes, so the main window
   * resumes where the user left off rather than where they started. Ownership
   * returns to the main window through Rust's `Destroyed` hook regardless of
   * whether this succeeds.
   */
  const popBackIn = async () => {
    const current = lastKnown;
    if (current !== null) {
      await putHandoff({ ...current, capturedAt: Date.now() }).catch(() => {
        // A failed handoff means the main window restarts the video. Worth
        // nothing more than a log line: the window still has to close.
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
        movable — it needs `core:window:allow-start-dragging` in
        capabilities/pip.json, without which the window cannot be moved at all.
      */}
      <div class="pip-bar" data-tauri-drag-region>
        <span class="pip-title" data-tauri-drag-region>
          <Show when={status().kind === 'ready'} fallback="Astral">
            {(status() as { snapshot: PlaybackSnapshot }).snapshot?.title ?? 'Astral'}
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
            {/* An arrow back into a frame. */}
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
          when={status().kind === 'ready'}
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
          {(() => {
            const snapshot = (status() as { snapshot: PlaybackSnapshot }).snapshot;
            return (
              <MiniTvSlot
                src={snapshot.src}
                kind={snapshot.kind}
                title={snapshot.title}
                snapshot={snapshot}
                canPlay={canPlay()}
                onAspectRatio={(ratio) => void setPipAspect(ratio).catch(() => {})}
                onEnded={() => void gate?.stop()}
              />
            );
          })()}
        </Show>
      </div>

      <Show when={import.meta.env.DEV && gapMs() !== null}>
        <div class="pip-gap" title="Measured handoff gap">
          {Math.round(gapMs() as number)}ms
        </div>
      </Show>
    </div>
  );
}
