/**
 * The floating window the video lives in.
 *
 * ## The whole feature is one sentence: it keeps playing
 *
 * "Streaming flotante" is not a layout preference. The point is that the user
 * opens a panel, closes three, asks another question, snaps the canvas into a
 * grid — and the film does not stop, does not reload, does not go back to zero.
 * Everything structural in this file exists to protect that, and the three
 * rules it obeys are worth stating before any of the code, because each of them
 * is one careless edit away from being broken and the breakage is invisible
 * until someone is twenty minutes into something:
 *
 *   **1. One element, created once.** There is exactly one `<Show>` above the
 *   player and its condition is `minitvSource()` — see `store/minitv.ts`. The
 *   player is therefore created when a video starts and destroyed when the
 *   video is closed, and at no other time. Nothing above it reads
 *   `dataStore.panels`, or the workspace sidebar, or the arrangement store. If
 *   it did, a panel arriving would recreate a `<video>` and restart the film.
 *
 *   **2. It is never reparented.** Not into a Portal, not into the canvas, not
 *   for fullscreen. Solid has no virtual DOM, so moving a *component* does not
 *   usually recreate its nodes — but moving it between two different parents in
 *   the JSX tree does, because that is two different pieces of compiled
 *   template. A recreated `<video>` restarts from zero and a recreated iframe
 *   reloads the embed, which is the same failure with a worse error message.
 *   Fullscreen is therefore CSS on the element that already exists, and the
 *   window is mounted at the app root where no parent can ever clip it.
 *
 *   **3. Position is style, never structure.** `left`/`top`/`width`/`height` on
 *   that one element. Dragging the Mini TV across the canvas touches no node.
 *
 * ## Why it is in viewport coordinates but thinks in canvas coordinates
 *
 * The frame is `position: fixed`, because it is mounted at the app root — the
 * only place nothing can clip it, and `.astral-canvas-wrap` is
 * `overflow: hidden`. But its remembered position is in **canvas**
 * coordinates, the same space panels live in, and it is drawn at
 * `canvasOrigin() + (x, y)`.
 *
 * That is not indirection for its own sake. "Snap to the bottom-left corner"
 * has to mean the corner of the canvas: snapping to the *window's* bottom-left
 * parks the frame underneath the input bar, and the top-left puts it behind the
 * top bar. The canvas is also the region that changes when a sidebar opens, and
 * a frame that lives in canvas coordinates follows that change for free.
 *
 * ## Dragging from anywhere, without stealing the player's clicks
 *
 * The frame can be picked up anywhere on it, including over the video, which in
 * most players is also the play/pause target — and the player's seek bar and
 * volume slider are themselves drags. Two things resolve that, and both are in
 * `lib/minitv-player-contract.ts` because they are contract, not detail: a
 * press inside `[data-minitv-controls]` never starts a window drag, and
 * everywhere else a press only becomes a drag after `MINITV_DRAG_THRESHOLD`
 * pixels of travel. Under the threshold the press was a click and is left
 * completely alone.
 *
 * Pointer events, not OS drag-and-drop: `tauri.conf.json` sets
 * `dragDropEnabled: false`, so there are no native drag events to listen for
 * and `touch-action: none` is what makes the same gesture work under a finger.
 *
 * ## The player is imported, and type-checked
 *
 * `MiniTvPlayer` used to arrive through `import.meta.glob` and one `as` cast,
 * because it was another branch's unmerged file and a static import of a file
 * that does not exist fails the build. Both branches are merged, so it is now
 * a plain `import('../video')` inside `lazy` — still code-split, no longer
 * asserted. See the comment on `MiniTvPlayer` below for what the cast was
 * measured to hide.
 *
 * The window keeps its "player missing" state anyway, because the import can
 * still fail at runtime: a chunk that 404s behind a stale service worker, or a
 * module that throws while evaluating. A control that looks live and does
 * nothing is the failure mode this project keeps a count of; a control that
 * says what it is waiting for is not that.
 */

import {
  ErrorBoundary,
  type Component,
  type JSX,
  Show,
  Suspense,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onCleanup,
  onMount,
} from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { openExternal } from '@astral/uadp-renderer';
import { t } from '../../i18n';
import { useBrowserBlocker } from '../../store/browser';
import { canvasOrigin, canvasSize } from '../../lib/canvas-bounds';
import type { Size } from '../../lib/panel-layout';
import {
  MINITV_CHROME_HEIGHT,
  MINITV_CORNERS,
  MINITV_DRAG_THRESHOLD,
  isUsableFrame,
  presentationFor,
  type MiniTvGeometry,
  type MiniTvHandle,
} from '../../lib/minitv-geometry';
import {
  MINITV_GRIP_SIZE,
  MINITV_NO_DRAG_SELECTOR,
  channelProvider,
  channelTitle,
  type MiniTvPlaybackSnapshot,
  type MiniTvPlayerApi,
  type MiniTvPlayerProps,
  type MiniTvStatus,
  type MiniTvPlayerErrorLike,
  type MiniTvInitialState,
  type PipResult,
} from '../../lib/minitv-player-contract';
import { registerLocalPlayer, reportLocalPlayer } from '../../store/streaming-media';
import {
  closeMiniTv,
  cycleMiniTvPreset,
  dragMiniTvSize,
  dragMiniTvTo,
  dropMiniTv,
  dropMiniTvSize,
  installMiniTvOwnershipBridge,
  minitvAdoption,
  minitvChannel,
  minitvFullscreen,
  minitvLastChannel,
  minitvRect,
  minitvSurface,
  popOutMiniTv,
  reflowMiniTv,
  registerMiniTvPlayerApi,
  rememberMiniTvPlayback,
  requestMiniTvOwnership,
  retryMiniTv,
  setMiniTvFullscreen,
  setMiniTvPreset,
  setMiniTvSurface,
  snapMiniTv,
  toggleMiniTvFullscreen,
} from '../../store/minitv';

/* ── The player, resolved rather than imported ───────────────────────────── */

/**
 * The player, picked up from its barrel rather than imported from it.
 *
 * `@/components/video/index.ts` is another branch's file and has not merged
 * yet. A static import of a module that does not exist fails the build, which
 * would mean this window could not be merged until that one was. `import.meta
 * .glob` resolves to an empty object when nothing matches and to the real
 * module the moment the file lands — **no edit on either side**.
 *
 * The barrel, not `MiniTvPlayer.tsx` directly, because the barrel is what that
 * branch documents as its contract: "only what is exported here is promised;
 * everything else in this directory is internal and may change without
 * warning." Two patterns are globbed so the file may be either
 * `video/index.ts` or `video/index.tsx` without this needing to know.
 */
/**
 * The player's barrel, imported for its *type* and loaded on demand.
 *
 * `typeof import(...)` is a type-level construct and is erased, so this costs
 * nothing at runtime while giving TypeScript the real module to check against.
 */
type PlayerBarrel = typeof import('../video');

/**
 * The barrel's live exports, once loaded.
 *
 * Kept because the window needs a second thing from it besides the component:
 * `initialStateFromSnapshot`, which turns a snapshot into the player's
 * `initial`. That function is reimplemented nowhere — it encodes two judgements
 * that belong to the player and would be wrong to guess at: that a live stream
 * has no position worth resuming, and what `preferredLevel: null` should
 * become.
 *
 * A module-level `let` rather than a signal, precisely so it is not reactive:
 * nothing above the player may depend on it.
 */
let playerModule: PlayerBarrel | null = null;

/**
 * The player, loaded on demand — and **no longer cast**.
 *
 * ## What was here, and why it had to go
 *
 * This was `import.meta.glob('../video/index.ts')` plus one
 * `as MiniTvPlayerModule & { default?: Component<MiniTvPlayerProps> }`. The
 * glob was right for its moment: the player was another branch's unmerged file,
 * and a static import of a file that does not exist fails the build, which
 * would have meant this window could not be merged until that one was.
 *
 * It is also exactly where a divergence hides. A cast is an assertion that
 * TypeScript stops checking, and this one asserted the real component matched a
 * hand-mirrored copy of its props. The integration measured what that cost:
 * with the glob in place and the two contracts genuinely incompatible,
 * `tsc --noEmit -p apps/desktop` reported **zero errors**. Asserting the same
 * two types against each other through a *static* import produced
 * `TS2719: Two different types with this name exist, but they are unrelated`,
 * naming `source` as the incompatible property. The only thing standing between
 * a silent runtime break and a compile error was the word `as`.
 *
 * Both branches are merged now, so the file exists and the glob's reason is
 * gone. `import('../video')` is a *static specifier* in a dynamic import, which
 * keeps the code-splitting the glob gave — the player and hls.js stay out of
 * the main chunk — while being fully type-checked. `module.MiniTvPlayer` is
 * verified against the player's own `MiniTvPlayerProps`, and the props passed
 * below are verified against the same type.
 *
 * There is no cast in this file.
 */
const MiniTvPlayer = lazy(async () => {
  const module = await import('../video');
  playerModule = module;
  // The barrel re-exports the component both named and as default. The named
  // one is preferred: it is the export the barrel's doc comment promises, and a
  // default re-export is the kind of thing that gets tidied away.
  return { default: module.MiniTvPlayer };
});

/**
 * A snapshot, as the player's `initial` prop.
 *
 * Returns `undefined` for no snapshot and for the window of time before the
 * barrel has loaded — and `undefined` is the right answer in both, because it
 * means "start at the beginning", and before the barrel has loaded there is no
 * player to start.
 */
function initialFrom(snapshot: MiniTvPlaybackSnapshot | null): MiniTvInitialState | undefined {
  if (!snapshot || !playerModule) return undefined;
  return playerModule.initialStateFromSnapshot(snapshot);
}

/* ── Small pieces ────────────────────────────────────────────────────────── */

const Icon: Component<{ d: string; size?: number }> = (props) => (
  <svg
    width={props.size ?? 14}
    height={props.size ?? 14}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    innerHTML={props.d}
  />
);

const PATH = {
  grip: '<circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/>',
  size: '<rect x="3" y="7" width="12" height="10" rx="1.5"/><path d="M9 7V4h12v13h-3"/>',
  fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  collapse: '<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>',
  popout: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="8" height="6" rx="1"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  pip: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="8" height="6" rx="1"/><path d="M6 8h4"/>',
  external:
    '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
};

/** One button in the window's chrome strip. 28px in a 36px strip. */
const ChromeButton: Component<{
  label: string;
  path: string;
  onPress: () => void;
  accent?: boolean;
}> = (props) => (
  <button
    type="button"
    title={props.label}
    aria-label={props.label}
    // The chrome strip is the one place in the frame where a press must never
    // become a window drag, and a button is already in the contract's no-drag
    // selector. Stopping propagation as well costs nothing and makes it true
    // regardless of what the selector grows into.
    onPointerDown={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      props.onPress();
    }}
    style={{
      width: '28px',
      height: '28px',
      'flex-shrink': '0',
      display: 'flex',
      'align-items': 'center',
      'justify-content': 'center',
      'border-radius': '7px',
      border: 'none',
      background: 'transparent',
      color: props.accent ? 'var(--accent)' : 'var(--text-primary)',
      cursor: 'pointer',
      transition: 'background 140ms ease, color 140ms ease',
    }}
    onMouseEnter={(e) => {
      e.currentTarget.style.background = 'rgba(255,255,255,0.14)';
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.background = 'transparent';
    }}
  >
    <Icon d={props.path} />
  </button>
);

/* ── The window ──────────────────────────────────────────────────────────── */

/** The Mini TV's id among Astral's local players (`store/streaming-media.ts`). */
const MINITV_LOCAL_PLAYER_ID = 'minitv';

const MiniTv: Component = () => {
  /**
   * The canvas, measured.
   *
   * `canvasOrigin()` and `canvasSize()` read the DOM, so they are not reactive
   * on their own; this signal is what makes them reactive. A `ResizeObserver`
   * on `.astral-canvas` covers everything that matters, including the two cases
   * a `window.resize` listener misses entirely: the workspace sidebar opening
   * on the left and the chat sidebar being resized or hidden. Both change the
   * canvas without the window changing at all.
   */
  const [canvasBox, setCanvasBox] = createSignal({ left: 0, top: 0, width: 0, height: 0 });

  const canvas = (): Size => {
    const box = canvasBox();
    return box.width > 0 ? { width: box.width, height: box.height } : canvasSize();
  };

  function measure(): void {
    const origin = canvasOrigin();
    const size = canvasSize();
    setCanvasBox({ left: origin.x, top: origin.y, width: size.width, height: size.height });
  }

  onMount(() => {
    measure();
    // Re-fit after measuring: the geometry was restored from `localStorage` at
    // import time against an *unmeasured* canvas (the arithmetic fallback in
    // `canvas-bounds.ts`), which is a guess. This is the first moment the real
    // numbers exist.
    reflowMiniTv(canvas());

    const onResize = () => {
      measure();
      reflowMiniTv(canvas());
    };

    let observer: ResizeObserver | null = null;
    const element = document.querySelector('.astral-canvas');
    if (element && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onResize);
      observer.observe(element);
    }
    window.addEventListener('resize', onResize);

    const stopOwnership = installMiniTvOwnershipBridge();

    onCleanup(() => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
      stopOwnership();
    });
  });

  /**
   * While fullscreen, hide native browser webviews.
   *
   * A native Tauri webview lives in the OS compositor and paints above every
   * pixel of HTML in the window, so an open browser panel would cover a
   * fullscreen Mini TV completely. `browserOverlays` is the app's existing fix
   * and this registers as one.
   *
   * Only while fullscreen, deliberately. A *floating* Mini TV is not modal —
   * the user may well be watching something while reading a page in a browser
   * panel, and hiding their page to keep a 320px frame on top would be the
   * window deciding it matters more than what the user is doing. The cost is
   * named in the report: a floating Mini TV is covered by a browser panel on
   * the platforms where webviews are OS-composited.
   */
  useBrowserBlocker('minitv-fullscreen', () => minitvFullscreen() && minitvChannel() !== null);

  /* ── Chrome visibility ──────────────────────────────────────────────── */

  const [hovered, setHovered] = createSignal(false);
  const [gesture, setGesture] = createSignal<'none' | 'move' | 'resize'>('none');

  /**
   * The chrome strip is always drawn, and fades rather than disappears.
   *
   * "Always visibly closable" is a hard requirement, and a close button that
   * only exists on hover does not meet it — a user who cannot find the thing
   * that stops the sound is trapped by a 320px window. So the strip is
   * translucent when idle and solid when the pointer is on the frame. The
   * window's own two chrome strips are what the smallest preset's arithmetic is
   * sized against (`MINITV_MIN_WIDTH`), and because they are translucent that
   * arithmetic is the worst case rather than the typical one.
   */
  const chromeOpacity = () => (hovered() || gesture() !== 'none' ? 1 : 0.42);

  /* ── Geometry on screen ─────────────────────────────────────────────── */

  const rect = (): MiniTvGeometry => minitvRect();

  const frameStyle = createMemo((): JSX.CSSProperties => {
    const box = canvasBox();
    const r = rect();
    const full = minitvFullscreen();
    return {
      position: 'fixed',
      left: full ? '0' : `${box.left + r.x}px`,
      top: full ? '0' : `${box.top + r.y}px`,
      width: full ? '100vw' : `${r.width}px`,
      height: full ? '100vh' : `${r.height}px`,
      // Above every panel — panels start at z-index 10 and climb one per
      // interaction — and below the modal layer, which starts at 9996 with the
      // notifications backdrop. Fullscreen crosses into that layer because
      // fullscreen *is* modal; floating does not, because floating is not.
      'z-index': full ? '9995' : '8000',
      'border-radius': full ? '0' : '12px',
      overflow: 'hidden',
      background: '#000',
      border: full ? 'none' : '1px solid var(--border-default)',
      'box-shadow': full ? 'none' : 'var(--shadow-panel)',
      // No transition on left/top/width/height: these change every pointermove
      // during a drag and an interpolation would make the frame lag the cursor.
      // The snap on release is the one place a transition would help and it is
      // not worth special-casing the gesture end for.
      'touch-action': 'none',
      // Suppressed only during a gesture: a drag that selects the title text on
      // its way past is a drag that leaves a blue smear behind it.
      'user-select': gesture() === 'none' ? 'auto' : 'none',
      display: 'flex',
      'flex-direction': 'column',
    };
  });

  /** How much chrome the player should draw at this width. Reactive. */
  const presentation = () => presentationFor(rect().width);

  /* ── Moving ─────────────────────────────────────────────────────────── */

  /**
   * Pick the frame up — from anywhere on it.
   *
   * Nothing moves until the pointer has travelled `MINITV_DRAG_THRESHOLD`. That
   * is what lets this handler sit on the whole frame, over the player's own
   * surface, without stealing a click: under the threshold `preventDefault` is
   * never called and the click proceeds to whatever was underneath.
   */
  function onFramePointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(MINITV_NO_DRAG_SELECTOR)) return;
    if (minitvFullscreen()) return;

    const start = rect();
    const originX = event.clientX;
    const originY = event.clientY;
    let armed = false;

    const onMove = (move: PointerEvent): void => {
      const dx = move.clientX - originX;
      const dy = move.clientY - originY;
      if (!armed) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < MINITV_DRAG_THRESHOLD) return;
        armed = true;
        setGesture('move');
      }
      move.preventDefault();
      dragMiniTvTo(start.x + dx, start.y + dy, canvas());
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (armed) dropMiniTv(canvas());
      setGesture('none');
    };

    // On `window`, not the frame: a fast drag outruns the element under the
    // cursor, and a listener on the frame would stop receiving moves the moment
    // the pointer left it — leaving the frame stuck mid-flight.
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  /* ── Resizing ───────────────────────────────────────────────────────── */

  function onGripPointerDown(handle: MiniTvHandle, event: PointerEvent): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const start = rect();
    const originX = event.clientX;
    setGesture('resize');

    const onMove = (move: PointerEvent): void => {
      // Only the horizontal component is read: the frame is aspect-locked, so
      // width is the whole gesture, and `resizeFrom` already knows which edge
      // the handle anchors. See its doc.
      dragMiniTvSize(handle, start, move.clientX - originX, canvas());
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dropMiniTvSize(canvas());
      setGesture('none');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  const GRIP_CURSOR: Readonly<Record<MiniTvHandle, string>> = {
    'top-left': 'nwse-resize',
    'top-right': 'nesw-resize',
    'bottom-left': 'nesw-resize',
    'bottom-right': 'nwse-resize',
  };

  /* ── Escape out of fullscreen ───────────────────────────────────────── */

  onMount(() => {
    /**
     * At the document, in the capture phase, and only acted on while
     * fullscreen.
     *
     * The same reasoning `LinkOpenDialog` wrote down after finding it the hard
     * way: focus may be inside a native webview, which is a surface outside
     * this document, and then a keydown handler on an element never fires at
     * all. A fullscreen Mini TV with no way out by keyboard is the definition
     * of trapping the user. Unconditionally installed and conditionally acted
     * on, so Escape keeps meaning whatever it meant everywhere else the rest of
     * the time.
     */
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !minitvFullscreen()) return;
      event.preventDefault();
      event.stopPropagation();
      setMiniTvFullscreen(false);
    };
    document.addEventListener('keydown', onKey, true);
    onCleanup(() => document.removeEventListener('keydown', onKey, true));
  });

  /* ── What the player reports ────────────────────────────────────────── */

  /**
   * The handle, for as long as there is a player.
   *
   * Registered with the store, which needs it for two things the window cannot
   * do without: a synchronous `snapshot()` at the instant of a pop-out click,
   * and an awaitable `teardown()` for Rust's single-audio-owner handshake.
   * Kept locally too, because the "float it over everything" button below asks
   * it for native PiP.
   */
  const [api, setApi] = createSignal<MiniTvPlayerApi | null>(null);

  /**
   * This window as one of Astral's own players, for Rust's media referee
   * (`store/streaming-media.ts`): a streaming service starting with sound
   * pauses it, and the OS media keys reach it when it played last.
   */
  let unregisterLocal: (() => void) | null = null;

  function reportLocal(handle: MiniTvPlayerApi, status: MiniTvStatus): void {
    const playing = status === 'playing' || status === 'stalled';
    let position: number | undefined;
    let duration: number | undefined;
    try {
      const snap = handle.snapshot();
      position = snap.currentTime;
      duration = snap.duration ?? undefined;
    } catch {
      // Mid-teardown; the state without a position is still the right state.
    }
    const ch = minitvChannel();
    const source = ch?.source;
    const poster = source && source.kind !== 'embed' ? source.poster : undefined;
    const title = ch ? channelTitle(ch) || channelProvider(ch) : '';
    reportLocalPlayer(MINITV_LOCAL_PLAYER_ID, {
      playing,
      ...(title ? { title } : {}),
      ...(ch ? { artist: channelProvider(ch) } : {}),
      ...(poster ? { artwork: poster } : {}),
      ...(position !== undefined ? { position } : {}),
      ...(duration !== undefined ? { duration } : {}),
      present: status !== 'error',
    });
  }

  function onReady(next: MiniTvPlayerApi): void {
    setApi(next);
    registerMiniTvPlayerApi(next);
    unregisterLocal?.();
    unregisterLocal = registerLocalPlayer(MINITV_LOCAL_PLAYER_ID, {
      pause: () => next.pause(),
      play: () => void next.play(),
      toggle: () => {
        const st = next.status();
        if (st === 'playing' || st === 'stalled') next.pause();
        else void next.play();
      },
      seek: (seconds) => next.seek(seconds),
    });
    reportLocal(next, next.status());
  }

  function onTeardown(): void {
    setApi(null);
    registerMiniTvPlayerApi(null);
    unregisterLocal?.();
    unregisterLocal = null;
  }
  onCleanup(() => {
    unregisterLocal?.();
    unregisterLocal = null;
  });

  /**
   * Remember where playback got to, at the moments it changes meaningfully.
   *
   * There is **no polling anywhere in this feature**, and that is a direct
   * consequence of `snapshot()` being synchronous by the player's contract:
   * anything that needs a position can take one at the moment it needs it. All
   * this does is keep a recent copy for the one case where there will be no
   * player left to ask — an ungraceful return from the PiP window, which
   * arrives with no payload because the window was closed or crashed.
   *
   * Status changes are the right trigger: play, pause, stall and end are
   * exactly the transitions after which the stored position would otherwise be
   * misleading.
   */
  function onStatusChange(status: MiniTvStatus): void {
    const handle = api();
    if (!handle) return;
    reportLocal(handle, status);
    try {
      rememberMiniTvPlayback(handle.snapshot());
    } catch {
      // Mid-teardown. The stored snapshot stays as it was, which is the better
      // of the two answers and is certainly better than throwing out of a
      // callback the player invoked.
    }
  }

  /**
   * The last fatal error, as a sentence and whether to offer a retry.
   *
   * Cleared when the channel changes, by the effect below — an error about the
   * previous video left on screen over the next one is a frame that lies.
   */
  const [error, setError] = createSignal<{ text: string; retryable: boolean } | null>(null);

  function onError(next: MiniTvPlayerErrorLike): void {
    // `messageKey`, resolved here and now. The player keeps one table of codes
    // to i18n keys so no sentence can go missing; resolving it at throw time
    // would have frozen it in whatever language was active then.
    setError({ text: t(next.messageKey), retryable: next.retryable !== false });
    if (import.meta.env.DEV && next.detail) {
      console.warn(`[minitv] player error ${next.code}: ${next.detail}`);
    }
  }

  createEffect(() => {
    // Depend on the channel and nothing else. This runs *below* the gate in
    // effect order but is a sibling of it in the tree, so it cannot cause a
    // remount; it only clears a message.
    minitvChannel();
    setError(null);
  });

  /**
   * Native PiP entered or left, with the player's *verified* result.
   *
   * On entering, the window shrinks to the thumbnail — what is left here is a
   * frame with no picture in it — but **does not hide or unmount the player**.
   * Detaching or `display: none`-ing the subtree of a natively-PiP'd video can
   * end PiP in WebKit, and ending it is exactly the failure this window is the
   * fallback for. Resizing is safe: once the element is lifted, its layout box
   * is not what is being drawn.
   *
   * On leaving, the surface goes back to `inline` and the video is simply here
   * again. No fallback call is needed for that: this window is already the
   * fallback and the player never left it.
   */
  function onPipChange(active: boolean, result: PipResult): void {
    if (active) {
      setMiniTvSurface('native-pip');
      setMiniTvPreset('small', canvas());
      return;
    }
    setMiniTvSurface('inline');
    if (import.meta.env.DEV && !result.ok) {
      console.log(`[minitv] native pip left: ${result.reason} — ${result.detail}`);
    }
  }

  /**
   * One button, two mechanisms: "float it over everything".
   *
   * Native OS Picture-in-Picture is the better answer where it genuinely works
   * — a real OS window that survives Astral being minimised — and Astral's own
   * always-on-top window is the cross-platform one. The user does not care
   * which; they asked for the video to float above everything else. So the
   * window asks for native PiP first and falls back, and the player's
   * `requestNativePip()` is what makes that possible: it returns a **verified**
   * result rather than WebKit's success event, so `ok: false` with
   * `reason: 'unconfirmed'` is a real answer and not a hang.
   *
   * This is also why the player is passed `nativePip={false}` — its own PiP
   * button would be a second control for the same intention, with a worse
   * fallback story.
   */
  async function floatOverEverything(): Promise<void> {
    const handle = api();
    if (handle) {
      try {
        const result = await handle.requestNativePip();
        if (result.ok) return;
        if (import.meta.env.DEV) {
          console.log(`[minitv] native pip declined: ${result.reason} — ${result.detail}`);
        }
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[minitv] native pip threw:', e);
      }
    }
    // Astral's own window. The snapshot is taken inside `popOutMiniTv`, from
    // the live handle, at this instant.
    popOutMiniTv();
  }

  return (
    <>
      {/*
        The one structural conditional. Its dependency is `minitvSource()` and
        nothing else, which is rule 1 in the module doc. Un-keyed on purpose:
        changing channel hands the existing player a new `source` prop rather
        than building a second player.
      */}
      <Show when={minitvChannel()}>
        {(video) => (
          <section
            class="astral-minitv"
            data-native-shell
            role="region"
            aria-label={t('minitv.title')}
            style={frameStyle()}
            onPointerDown={onFramePointerDown}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
          >
            {/* ── The player, filling the frame ─────────────────────── */}
            <div style={{ position: 'absolute', inset: '0', background: '#000' }}>
              {/*
                An `ErrorBoundary`, where this was `<Show when={MiniTvPlayer}>`.
                That condition existed because the player arrived from a glob and
                could legitimately be absent. It is a static import now, so the
                condition was always true and everything in this `fallback` had
                become unreachable — a "player missing" notice and an "open the
                original" escape that no state could reach. This repository keeps
                a count of controls that look live and do nothing, and quietly
                leaving one here would have added to it.
                
                The failure it guards is real and still worth an escape: a
                dynamically imported chunk can 404 behind a stale cache, and a
                module can throw while evaluating. Either arrives as a thrown
                error from the lazy component rather than as a falsy value, so a
                boundary catches what the condition no longer can.
              */}
              <ErrorBoundary
                fallback={
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      'flex-direction': 'column',
                      'align-items': 'center',
                      'justify-content': 'center',
                      gap: '8px',
                      padding: `${MINITV_CHROME_HEIGHT}px 16px`,
                      'text-align': 'center',
                    }}
                  >
                    <span
                      style={{
                        'font-size': 'var(--font-caption)',
                        color: 'var(--text-muted)',
                        'line-height': '1.5',
                        'max-width': '40ch',
                      }}
                    >
                      {t('minitv.player_missing')}
                    </span>
                    <Show when={video().pageUrl}>
                      {(href) => (
                        <button
                          type="button"
                          onClick={() => void openExternal(href())}
                          style={{
                            display: 'flex',
                            'align-items': 'center',
                            gap: '6px',
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--accent)',
                            cursor: 'pointer',
                            font: 'inherit',
                            'font-size': 'var(--font-caption)',
                          }}
                        >
                          <Icon d={PATH.external} size={12} />
                          {t('minitv.open_original')}
                        </button>
                      )}
                    </Show>
                  </div>
                }
              >
                <Suspense
                  fallback={
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        display: 'flex',
                        'align-items': 'center',
                        'justify-content': 'center',
                        'font-size': 'var(--font-caption)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {t('minitv.loading')}
                    </div>
                  }
                >
                  {/*
                    `Dynamic`, not a static tag, because the component itself
                    arrives from a glob. Every prop is still a getter, so a
                    resize or a channel change reaches the player without
                    recreating it. `startAt` and the `initial*` family are read
                    once at creation, which is why `store/minitv.ts` writes the
                    adoption payload before it writes the source.
                  */}
                  <Dynamic
                    component={MiniTvPlayer}
                    source={video().source}
                    // The window has corner resize grips and they paint above
                    // the player, so it is the window's job to say how much
                    // room they take. See `controlInset` on the player.
                    controlInset={MINITV_GRIP_SIZE}
                    initial={initialFrom(minitvAdoption())}
                    presentation={presentation()}
                    shortcuts={true}
                    nativePip={false}
                    style={{ width: '100%', height: '100%' }}
                    onReady={onReady}
                    onStatusChange={onStatusChange}
                    onError={onError}
                    onRequestFullscreen={setMiniTvFullscreen}
                    onRequestPopOut={(snapshot) => void popOutMiniTv(snapshot)}
                    onPipChange={onPipChange}
                    onTeardown={onTeardown}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>

            {/* ── The window's own chrome strip ─────────────────────── */}
            <div
              style={{
                position: 'relative',
                height: `${MINITV_CHROME_HEIGHT}px`,
                'flex-shrink': '0',
                display: 'flex',
                'align-items': 'center',
                gap: '2px',
                // Right padding is `MINITV_GRIP_SIZE`-sized so the close button
                // clears the top-right resize grip, which sits above it. Two
                // pixels still overlap; the button is 28px, so what is left is
                // unambiguously a close button.
                padding: `0 ${MINITV_GRIP_SIZE - 2}px 0 6px`,
                background: 'linear-gradient(to bottom, rgba(0,0,0,0.72), rgba(0,0,0,0))',
                opacity: chromeOpacity(),
                transition: 'opacity 160ms ease',
                cursor: minitvFullscreen() ? 'default' : 'grab',
              }}
            >
              <span style={{ color: 'var(--text-muted)', display: 'flex', 'flex-shrink': '0' }}>
                <Icon d={PATH.grip} size={13} />
              </span>
              <span
                title={`${channelProvider(video())} · ${channelTitle(video())}`}
                style={{
                  flex: '1',
                  'min-width': '0',
                  'margin-left': '2px',
                  'font-size': 'var(--font-caption)',
                  'font-weight': 'var(--font-weight-semibold)',
                  color: '#fff',
                  overflow: 'hidden',
                  'text-overflow': 'ellipsis',
                  'white-space': 'nowrap',
                  'text-shadow': '0 1px 3px rgba(0,0,0,0.8)',
                }}
              >
                {channelTitle(video()) || channelProvider(video())}
              </span>

              {/* Corner chips. Four 16px targets rather than four buttons: a
                  36px strip on a 320px frame has room for the size, pop-out,
                  fullscreen and close buttons and not for four more, and a
                  corner is reachable by drag anyway. These are the keyboard and
                  precision path to the same four places. */}
              <Show when={!minitvFullscreen() && presentation() === 'full'}>
                <div style={{ display: 'flex', gap: '1px', 'margin-right': '2px' }}>
                  {MINITV_CORNERS.map((corner) => (
                    <button
                      type="button"
                      title={t(`minitv.corner.${corner}`)}
                      aria-label={t(`minitv.corner.${corner}`)}
                      aria-pressed={rect().corner === corner}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => snapMiniTv(corner, canvas())}
                      style={{
                        width: '14px',
                        height: '14px',
                        padding: '0',
                        border: '1px solid rgba(255,255,255,0.3)',
                        'border-radius': '3px',
                        background:
                          rect().corner === corner ? 'var(--accent)' : 'rgba(255,255,255,0.08)',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </Show>

              <ChromeButton
                label={t('minitv.size_cycle')}
                path={PATH.size}
                onPress={() => cycleMiniTvPreset(canvas())}
              />
              <ChromeButton
                label={t('minitv.popout')}
                path={PATH.popout}
                onPress={() => void floatOverEverything()}
              />
              <ChromeButton
                label={minitvFullscreen() ? t('minitv.exit_fullscreen') : t('minitv.fullscreen')}
                path={minitvFullscreen() ? PATH.collapse : PATH.fullscreen}
                onPress={toggleMiniTvFullscreen}
              />
              <ChromeButton label={t('minitv.close')} path={PATH.close} onPress={closeMiniTv} />
            </div>

            {/* The strip above is the frame's first child in flex order, so this
                spacer is what pushes the control area the player draws to the
                bottom. The player is absolutely positioned behind both. */}
            <div style={{ flex: '1', 'min-height': '0', 'pointer-events': 'none' }} />

            {/* ── Native PiP: the pixels left, the element did not ──── */}
            <Show when={minitvSurface() === 'native-pip'}>
              <div
                style={{
                  position: 'absolute',
                  inset: `${MINITV_CHROME_HEIGHT}px 0 0 0`,
                  display: 'flex',
                  'flex-direction': 'column',
                  'align-items': 'center',
                  'justify-content': 'center',
                  gap: '4px',
                  background: 'rgba(0,0,0,0.82)',
                  'text-align': 'center',
                  padding: '0 12px',
                }}
              >
                <span style={{ color: 'var(--text-primary)' }}>
                  <Icon d={PATH.pip} size={18} />
                </span>
                <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-primary)' }}>
                  {t('minitv.native_pip')}
                </span>
              </div>
            </Show>

            {/* ── A fatal error, with both ways out ─────────────────── */}
            <Show when={error()}>
              {(fault) => (
                <div
                  style={{
                    position: 'absolute',
                    inset: `${MINITV_CHROME_HEIGHT}px 0 0 0`,
                    display: 'flex',
                    'flex-direction': 'column',
                    'align-items': 'center',
                    'justify-content': 'center',
                    gap: '8px',
                    padding: '0 14px',
                    background: 'rgba(0,0,0,0.88)',
                    'text-align': 'center',
                  }}
                >
                  <span
                    style={{
                      'font-size': 'var(--font-caption)',
                      color: 'var(--text-secondary)',
                      'line-height': '1.5',
                      'max-width': '40ch',
                    }}
                  >
                    {fault().text}
                  </span>
                  <div style={{ display: 'flex', gap: '10px', 'align-items': 'center' }}>
                    {/* Only when the player says a retry could plausibly work. */}
                    <Show when={fault().retryable}>
                      <button
                        type="button"
                        onClick={() => retryMiniTv()}
                        style={{
                          padding: '5px 10px',
                          'border-radius': '7px',
                          border: '1px solid var(--border-default)',
                          background: 'var(--surface-1)',
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          font: 'inherit',
                          'font-size': 'var(--font-caption)',
                        }}
                      >
                        {t('minitv.retry')}
                      </button>
                    </Show>
                    {/* The escape that always exists. */}
                    <Show when={video().pageUrl}>
                      {(href) => (
                        <button
                          type="button"
                          onClick={() => void openExternal(href())}
                          style={{
                            display: 'flex',
                            'align-items': 'center',
                            gap: '6px',
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--accent)',
                            cursor: 'pointer',
                            font: 'inherit',
                            'font-size': 'var(--font-caption)',
                          }}
                        >
                          <Icon d={PATH.external} size={12} />
                          {t('minitv.open_original')}
                        </button>
                      )}
                    </Show>
                  </div>
                </div>
              )}
            </Show>

            {/* ── A canvas too small to be honest about ─────────────── */}
            <Show when={!isUsableFrame(rect())}>
              <div
                style={{
                  position: 'absolute',
                  inset: '0',
                  display: 'flex',
                  'align-items': 'center',
                  'justify-content': 'center',
                  padding: '0 10px',
                  background: 'rgba(0,0,0,0.78)',
                  'font-size': 'var(--font-caption)',
                  color: 'var(--text-muted)',
                  'text-align': 'center',
                  'pointer-events': 'none',
                }}
              >
                {t('minitv.too_small')}
              </div>
            </Show>

            {/* ── Resize grips ──────────────────────────────────────── */}
            <Show when={!minitvFullscreen()}>
              {MINITV_CORNERS.map((handle) => (
                <div
                  role="separator"
                  aria-label={t('minitv.resize')}
                  title={t('minitv.resize')}
                  onPointerDown={(e) => onGripPointerDown(handle, e)}
                  style={{
                    position: 'absolute',
                    width: `${MINITV_GRIP_SIZE}px`,
                    height: `${MINITV_GRIP_SIZE}px`,
                    top: handle.startsWith('top') ? '0' : 'auto',
                    bottom: handle.startsWith('bottom') ? '0' : 'auto',
                    left: handle.endsWith('left') ? '0' : 'auto',
                    right: handle.endsWith('right') ? '0' : 'auto',
                    cursor: GRIP_CURSOR[handle],
                    // Invisible but present, and above both chrome strips: a
                    // resize that works from two of four corners feels broken.
                    // That precedence is why `MINITV_GRIP_SIZE` is a contract
                    // term — the player must keep its controls out of these
                    // twelve pixels. The cursor change is the affordance, and
                    // the corner chips above are the discoverable path for
                    // anyone who never finds it.
                    opacity: '0',
                  }}
                />
              ))}
            </Show>
          </section>
        )}
      </Show>

      {/*
        A second, independent conditional — not nested inside the first, which
        is what keeps the player's `<Show>` dependent on `minitvSource()` alone.
        While the separate always-on-top window owns playback there is no source
        here (this window tore its player down, as Rust requires of the losing
        side) and this says where the video went and how to get it back.
      */}
      <Show when={minitvSurface() === 'pip-window' && minitvLastChannel()}>
        {(video) => (
          <div
            class="astral-minitv-away"
            style={{
              position: 'fixed',
              left: `${canvasBox().left + rect().x}px`,
              top: `${canvasBox().top + rect().y}px`,
              width: `${rect().width}px`,
              'z-index': '8000',
              display: 'flex',
              'align-items': 'center',
              gap: '8px',
              padding: '8px 10px',
              'border-radius': '10px',
              background: 'var(--panel-bg)',
              'backdrop-filter': 'var(--panel-blur)',
              border: '1px solid var(--border-subtle)',
              'box-shadow': 'var(--shadow-panel)',
            }}
          >
            <span style={{ color: 'var(--accent)', display: 'flex', 'flex-shrink': '0' }}>
              <Icon d={PATH.pip} size={15} />
            </span>
            <div style={{ flex: '1', 'min-width': '0' }}>
              <div
                style={{
                  'font-size': 'var(--font-caption)',
                  color: 'var(--text-primary)',
                  overflow: 'hidden',
                  'text-overflow': 'ellipsis',
                  'white-space': 'nowrap',
                }}
              >
                {t('minitv.pip_window')}
              </div>
              <div
                style={{
                  'font-size': 'var(--font-caption)',
                  color: 'var(--text-ghost)',
                  overflow: 'hidden',
                  'text-overflow': 'ellipsis',
                  'white-space': 'nowrap',
                }}
              >
                {channelTitle(video()) || channelProvider(video())}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void requestMiniTvOwnership()}
              title={t('minitv.bring_back')}
              style={{
                'flex-shrink': '0',
                padding: '5px 9px',
                'border-radius': '7px',
                border: '1px solid var(--border-default)',
                background: 'var(--surface-1)',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                font: 'inherit',
                'font-size': 'var(--font-caption)',
              }}
            >
              {t('minitv.bring_back')}
            </button>
            <ChromeButton label={t('minitv.close')} path={PATH.close} onPress={closeMiniTv} />
          </div>
        )}
      </Show>
    </>
  );
};

export default MiniTv;
