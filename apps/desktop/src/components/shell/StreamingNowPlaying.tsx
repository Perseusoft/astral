/**
 * The top bar's now-playing pill for a **streaming** surface, and its popover.
 *
 * Fed by `store/streaming-media.ts` (Rust's `streaming:nowplaying`), driven
 * through `streaming_media_control`. `Topbar.tsx` decides whether this pill or
 * the in-app music pill is shown (`lib/now-playing-source.ts`).
 *
 * ## The popover's video is a native webview, not HTML
 *
 * When the surface is a mounted service with video, the 16:9 box below is a
 * placeholder: `streaming_media_mini_enter` moves the service's own webview
 * onto it (logical px in the main window's content area, which is exactly the
 * frame `getBoundingClientRect` reports — the same frame
 * `StreamingPanelBody` hands `streaming_app_mount`), and
 * `streaming_media_mini_exit` puts it back. Every way the popover goes away —
 * close button, Escape, outside click, the source changing, unmount — ends in
 * exactly one exit, because the exit is in `onCleanup` and the effect that
 * owns the mini state.
 *
 * Enter and exit are **serialized**: both are async Tauri commands and two
 * in-flight invokes are not ordered on the Rust side, so an exit that overtook
 * its enter would find nothing to undo and leave the player stuck in the
 * popover rect for the rest of the session.
 *
 * ## Blockers
 *
 * The popover registers a browser blocker like every other overlay, so other
 * native webviews (browser panels, other services) get out of its way. The
 * blocker also tells the service's own panel to hide its surface — and that
 * does not hide the popover, because Rust defers every `browser_tab_*` move of
 * a webview in mini mode (`defer_if_mini`) and only records it as the bounds
 * to restore on exit.
 */

import { type Component, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';

import { t } from '../../i18n';
import {
  streamingAppOpen,
  streamingMediaControl,
  streamingMediaMiniEnter,
  streamingMediaMiniExit,
  type StreamingMediaAction,
  type StreamingNowPlaying,
} from '../../lib/commands';
import { useBrowserBlocker } from '../../store/browser';
import { nativeOcclusion } from '../../store/native-occlusion';
import { dataStore } from '../../store/data';
import { BrandMark } from './BrandMark';

/** The popover's video box, at most. 16:9. */
export const POPOVER_VIDEO_WIDTH = 320;
/** Kept between the popover and the window edge. */
const EDGE_MARGIN = 8;
const PADDING = 10;
/** Room the header and controls take below/above the video box, for clamping. */
const CHROME_HEIGHT = 96;
const MIN_VIDEO_WIDTH = 160;
const SEEK_STEP_SECONDS = 10;

function formatTime(s: number): string {
  const total = Math.max(0, Math.floor(s));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const mm = h > 0 && m < 10 ? `0${m}` : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${sec < 10 ? '0' : ''}${sec}`;
}

function control(np: StreamingNowPlaying, action: StreamingMediaAction, value?: number): void {
  streamingMediaControl(np.serviceId, action, value).catch((error) => {
    console.warn(`[media] ${action} on ${np.serviceId} failed:`, error);
  });
}

/** A position to draw, or `null` when there is no bar to draw (live, or no duration). */
function progress(np: StreamingNowPlaying): number | null {
  if (np.live || !np.duration || np.duration <= 0) return null;
  return Math.min(100, Math.max(0, ((np.position ?? 0) / np.duration) * 100));
}

/** Restore the service: its panel when mounted, its window otherwise. */
function goToService(np: StreamingNowPlaying): void {
  if (np.surface === 'window') {
    streamingAppOpen(np.serviceId).catch((e) => console.warn('[media] could not focus the window:', e));
    return;
  }
  const panel = dataStore.panels.find((p) => p.kind === 'streaming' && p.streamingServiceId === np.serviceId);
  if (!panel) {
    // Mounted but no panel is holding it (should not happen: closing the panel
    // closes the webview). A new panel re-mounts idempotently, without reloading.
    dataStore.spawnStreamingPanel(np.serviceId, np.serviceName);
    return;
  }
  if (panel.hidden) dataStore.showPanel(panel.id);
  if (panel.minimized) dataStore.toggleMinimize(panel.id);
  dataStore.bringToFront(panel.id);
}

const Icon = {
  prev: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M19 20L9 12l10-8v16zM5 19V5h2v14H5z" /></svg>,
  next: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M5 4l10 8-10 8V4zm12-1h2v18h-2V3z" /></svg>,
  pause: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>,
  play: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3" /></svg>,
};

/** Prev / play-pause / next. Shared by the pill and the popover. */
const Controls: Component<{ np: StreamingNowPlaying; size?: number }> = (props) => {
  const size = () => props.size ?? 20;
  return (
    <div style={{ display: 'flex', 'align-items': 'center', gap: '2px' }}>
      <button class="icon-btn" data-media-action="prev" title={t('player.prev')} aria-label={t('player.prev')}
        style={{ width: `${size()}px`, height: `${size()}px` }} onClick={() => control(props.np, 'prev')}>
        <Icon.prev />
      </button>
      <button class="icon-btn" data-media-action="toggle"
        title={props.np.playing ? t('player.pause') : t('player.play')}
        aria-label={props.np.playing ? t('player.pause') : t('player.play')}
        style={{ width: `${size() + 4}px`, height: `${size() + 4}px`, background: 'var(--surface-1)', 'border-radius': '50%' }}
        onClick={() => control(props.np, 'toggle')}>
        {props.np.playing ? <Icon.pause /> : <Icon.play />}
      </button>
      <button class="icon-btn" data-media-action="next" title={t('player.next')} aria-label={t('player.next')}
        style={{ width: `${size()}px`, height: `${size()}px` }} onClick={() => control(props.np, 'next')}>
        <Icon.next />
      </button>
    </div>
  );
};

/** Elapsed · bar · total, or nothing at all when live or the length is unknown. */
const Progress: Component<{ np: StreamingNowPlaying }> = (props) => (
  <Show when={progress(props.np) !== null}>
    <div data-media-progress style={{ display: 'flex', 'align-items': 'center', gap: '4px', 'min-width': '80px', flex: '1' }}>
      <span style={{ 'font-size': '8px', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums', 'min-width': '24px', 'text-align': 'right' }}>
        {formatTime(props.np.position ?? 0)}
      </span>
      <div
        role="slider"
        aria-label={t('topbar.streaming.seek')}
        aria-valuemin={0}
        aria-valuemax={Math.round(props.np.duration ?? 0)}
        aria-valuenow={Math.round(props.np.position ?? 0)}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const d = props.np.duration;
          if (!d || r.width <= 0) return;
          control(props.np, 'seek', Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d);
        }}
        style={{ flex: '1', height: '3px', 'border-radius': '1.5px', background: 'var(--border-subtle)', overflow: 'hidden', cursor: 'pointer' }}
      >
        <div style={{ width: `${progress(props.np) ?? 0}%`, height: '100%', background: 'var(--accent)', 'border-radius': '1.5px' }} />
      </div>
      <span style={{ 'font-size': '8px', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums', 'min-width': '24px' }}>
        {formatTime(props.np.duration ?? 0)}
      </span>
    </div>
  </Show>
);

const Art: Component<{ np: StreamingNowPlaying; size: number }> = (props) => (
  <Show when={props.np.artwork} fallback={<BrandMark seed={props.np.serviceId} size={props.size} />}>
    {(src) => (
      <img src={src()} alt="" style={{ width: `${props.size}px`, height: `${props.size}px`, 'border-radius': '4px', 'object-fit': 'cover', 'flex-shrink': '0' }} />
    )}
  </Show>
);

/* ── The popover ─────────────────────────────────────────────────────────── */

interface Layout {
  left: number;
  top: number;
  videoW: number;
  videoH: number;
}

/** Under the anchor, centred on it, clamped into the window. */
export function popoverLayout(anchor: DOMRect, viewport: { width: number; height: number }): Layout {
  const top = Math.round(anchor.bottom + 6);
  const byWidth = viewport.width - 2 * EDGE_MARGIN - 2 * PADDING;
  const byHeight = ((viewport.height - top - EDGE_MARGIN - CHROME_HEIGHT - 2 * PADDING) * 16) / 9;
  const videoW = Math.round(Math.max(MIN_VIDEO_WIDTH, Math.min(POPOVER_VIDEO_WIDTH, byWidth, byHeight)));
  const videoH = Math.round((videoW * 9) / 16);
  const outer = videoW + 2 * PADDING;
  const centred = anchor.left + anchor.width / 2 - outer / 2;
  const left = Math.round(Math.max(EDGE_MARGIN, Math.min(centred, viewport.width - outer - EDGE_MARGIN)));
  return { left, top, videoW, videoH };
}

export const StreamingNowPlayingPopover: Component<{
  np: StreamingNowPlaying;
  anchor: HTMLElement;
  onClose: () => void;
}> = (props) => {
  let popoverRef: HTMLDivElement | undefined;
  let videoRef: HTMLDivElement | undefined;
  const [viewportTick, setViewportTick] = createSignal(0);
  const [error, setError] = createSignal<string | null>(null);

  useBrowserBlocker('nowplaying-popover', () => true);

  // Memos with value equality: `props.np` changes every second while playing
  // (the playhead), and an effect that re-ran on each of those would re-enter
  // mini mode once a second for no reason.
  const layout = createMemo(
    (): Layout => {
      viewportTick();
      return popoverLayout(props.anchor.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
    },
    undefined,
    { equals: (a: Layout, b: Layout) => a.left === b.left && a.top === b.top && a.videoW === b.videoW && a.videoH === b.videoH },
  );

  /** The service whose video belongs in the box, or `null` for controls only. */
  const videoService = createMemo((): string | null =>
    props.np.hasVideo && props.np.surface === 'mounted' ? props.np.serviceId : null,
  );

  /* ── Mini mode, serialized ──────────────────────────────────────────── */

  let chain: Promise<unknown> = Promise.resolve();
  const queue = (step: () => Promise<unknown>): void => {
    chain = chain.then(step, step).catch(() => {});
  };
  /** The service currently in mini mode on our behalf (as far as we asked). */
  let entered: string | null = null;
  let disposed = false;

  function enter(serviceId: string): void {
    if (!videoRef || disposed) return;
    const r = videoRef.getBoundingClientRect();
    const rect = { x: Math.round(r.left), y: Math.round(r.top), w: Math.max(1, Math.round(r.width)), h: Math.max(1, Math.round(r.height)) };
    entered = serviceId;
    queue(() =>
      streamingMediaMiniEnter(serviceId, rect).then(
        () => {
          setError(null);
          // The service's webview is now *here*. Registered so a popup opened
          // meanwhile is placed clear of it; it is never hidden by one, because
          // Rust's `defer_if_mini` keeps a mini webview where it is.
          if (entered === serviceId) nativeOcclusion.reportSurface(`mini:${serviceId}`, rect);
        },
        (e: unknown) => setError(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e)),
      ),
    );
  }

  function exit(): void {
    const serviceId = entered;
    if (!serviceId) return;
    entered = null;
    nativeOcclusion.reportSurface(`mini:${serviceId}`, null);
    queue(() => streamingMediaMiniExit(serviceId));
  }

  createEffect(
    on([videoService, layout], ([serviceId]) => {
      if (entered && entered !== serviceId) exit();
      if (!serviceId) return;
      // After layout, so the box has its final rect.
      requestAnimationFrame(() => {
        if (!disposed && videoService() === serviceId) enter(serviceId);
      });
    }),
  );

  onCleanup(() => {
    disposed = true;
    exit();
  });

  /* ── Closing ─────────────────────────────────────────────────────────── */

  onMount(() => {
    const onResize = () => setViewportTick((n) => n + 1);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
      }
    };
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef?.contains(target) || props.anchor.contains(target)) return;
      props.onClose();
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer, true);
    onCleanup(() => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer, true);
    });
  });

  return (
    <Portal>
      <div
        ref={popoverRef}
        role="dialog"
        aria-label={t('topbar.streaming.popover', { service: props.np.serviceName })}
        data-streaming-popover={props.np.serviceId}
        style={{
          position: 'fixed',
          left: `${layout().left}px`,
          top: `${layout().top}px`,
          width: `${layout().videoW + 2 * PADDING}px`,
          padding: `${PADDING}px`,
          'box-sizing': 'border-box',
          background: 'var(--surface-1, var(--bg))',
          border: '1px solid var(--border-subtle)',
          'border-radius': '10px',
          'box-shadow': '0 10px 30px rgba(0,0,0,0.35)',
          'z-index': '9990',
          display: 'flex',
          'flex-direction': 'column',
          gap: '8px',
          animation: 'fadeIn 0.15s ease',
        }}
      >
        <Show
          when={videoService()}
          fallback={
            <div data-streaming-popover-novideo style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
              {props.np.surface === 'window'
                ? t('topbar.streaming.in_window', { service: props.np.serviceName })
                : t('topbar.streaming.no_video')}
            </div>
          }
        >
          <div
            ref={videoRef}
            data-streaming-popover-video
            style={{
              width: `${layout().videoW}px`,
              height: `${layout().videoH}px`,
              background: '#000',
              'border-radius': '6px',
              display: 'flex',
              'align-items': 'center',
              'justify-content': 'center',
              color: 'rgba(255,255,255,0.6)',
              'font-size': 'var(--font-caption)',
              'text-align': 'center',
              padding: '0 12px',
              'box-sizing': 'border-box',
            }}
          >
            {error() ?? ''}
          </div>
        </Show>

        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'min-width': '0' }}>
          <Art np={props.np} size={28} />
          <div style={{ 'min-width': '0', flex: '1' }}>
            <div style={{ 'font-size': 'var(--font-small)', 'font-weight': '500', color: 'var(--text-primary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              {props.np.title}
            </div>
            <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              {props.np.artist || props.np.serviceName}
            </div>
          </div>
          <Show when={props.np.live}>
            <span data-media-live style={{ 'font-size': '9px', 'font-weight': '700', color: '#ef4444', 'letter-spacing': '0.04em' }}>
              {t('topbar.streaming.live')}
            </span>
          </Show>
        </div>

        <Progress np={props.np} />

        <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '6px' }}>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '2px' }}>
            <Show when={!props.np.live && props.np.duration}>
              <button class="icon-btn" data-media-action="back" title={t('topbar.streaming.back10')} aria-label={t('topbar.streaming.back10')}
                style={{ width: '22px', height: '22px', 'font-size': '9px' }} onClick={() => control(props.np, 'seekBy', -SEEK_STEP_SECONDS)}>
                −10
              </button>
            </Show>
            <Controls np={props.np} size={22} />
            <Show when={!props.np.live && props.np.duration}>
              <button class="icon-btn" data-media-action="forward" title={t('topbar.streaming.forward10')} aria-label={t('topbar.streaming.forward10')}
                style={{ width: '22px', height: '22px', 'font-size': '9px' }} onClick={() => control(props.np, 'seekBy', SEEK_STEP_SECONDS)}>
                +10
              </button>
            </Show>
          </div>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
            <button
              data-streaming-go-to-panel
              onClick={() => {
                goToService(props.np);
                props.onClose();
              }}
              style={{
                'font-size': 'var(--font-caption)', padding: '3px 8px', 'border-radius': '6px',
                border: '1px solid var(--border-subtle)', background: 'none', color: 'var(--text-secondary)', cursor: 'pointer',
              }}
            >
              {props.np.surface === 'window' ? t('topbar.streaming.go_to_window') : t('topbar.streaming.go_to_panel')}
            </button>
            <button class="icon-btn" data-streaming-popover-close title={t('common.close')} aria-label={t('common.close')}
              style={{ width: '22px', height: '22px' }} onClick={() => props.onClose()}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
};

/* ── The pill ────────────────────────────────────────────────────────────── */

export const StreamingNowPlayingPill: Component<{ np: StreamingNowPlaying }> = (props) => {
  let anchorRef: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);

  return (
    <div
      ref={anchorRef}
      data-streaming-pill={props.np.serviceId}
      style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '0 12px', 'max-width': '380px', animation: 'fadeIn 0.3s ease' }}
    >
      <button
        data-streaming-pill-open
        onClick={() => setOpen((v) => !v)}
        title={props.np.hasVideo && props.np.surface === 'mounted' ? t('topbar.streaming.show_video') : t('topbar.streaming.show')}
        aria-expanded={open()}
        style={{ display: 'flex', 'align-items': 'center', gap: '8px', cursor: 'pointer', background: 'none', border: 'none', padding: '0', 'min-width': '0', color: 'inherit', 'text-align': 'left' }}
      >
        <Art np={props.np} size={24} />
        <div style={{ 'min-width': '0', 'max-width': '140px' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': '500', color: 'var(--text-primary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {props.np.title}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {props.np.artist || props.np.serviceName}
          </div>
        </div>
      </button>

      <Show when={props.np.live}>
        <span data-media-live style={{ 'font-size': '9px', 'font-weight': '700', color: '#ef4444', 'letter-spacing': '0.04em' }}>
          {t('topbar.streaming.live')}
        </span>
      </Show>
      <Progress np={props.np} />
      <Controls np={props.np} />

      <Show when={open() && anchorRef}>
        {(anchor) => <StreamingNowPlayingPopover np={props.np} anchor={anchor()} onClose={() => setOpen(false)} />}
      </Show>
    </div>
  );
};
