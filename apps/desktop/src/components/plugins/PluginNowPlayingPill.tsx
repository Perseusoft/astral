/**
 * The top bar's now-playing pill for a **local app plugin** (HomeFi playing in
 * its own window), and its popover. Sibling of `StreamingNowPlayingPill`
 * (docs/Astral_Plugins.md §7); `Topbar` picks which one shows through
 * `pickNowPlayingSource`, where the plugin is the third candidate.
 *
 * Nothing here plays or pauses anything in Astral: every button is a
 * `plugin_action(playback.control)` to the plugin, through `controlPlugin`.
 * Controls the plugin's manifest, granted scopes or `capabilities` rule out
 * are drawn greyed and disabled.
 *
 * ## The popover and native webviews
 *
 * A browser or streaming panel is a native webview that paints above all DOM.
 * The popover is `position: fixed` with `role="dialog"`, so
 * `useNativeOccluderWatch` tracks it and hides only the webviews it crosses;
 * and it is placed with `placePopup` against the on-screen webview rects, so
 * usually it crosses none. No blanket `useBrowserBlocker`: opening a small
 * control popover must not blank a film playing elsewhere on the canvas.
 *
 * Every string from the plugin (title, artist, name) is a text node.
 */

import { type Component, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';

import { MusicPlayerComponent, formatClock, progressPercent, stateAllows, type MusicControl, type MusicPlayerView } from '@astral/uadp-renderer';
import type { UadpObject } from '@astral/uadp-core';

import { t } from '../../i18n';
import type { PluginSummary } from '../../lib/commands';
import { placePopup, toRect } from '../../lib/native-overlap';
import { hostSupports } from '../../lib/plugin-types';
import { musicPlayerConfig } from '../../lib/plugin-views';
import { nativeOcclusion } from '../../store/native-occlusion';
import { dataStore } from '../../store/data';
import { controlPlugin, pluginsStore, sendPlayerAction, type PluginNowPlaying } from '../../store/plugins';

const POPOVER_WIDTH = 320;

/** Can the pill/popover press this control? Host (manifest + scopes + connected) and state. */
export function pillAllows(summary: PluginSummary, view: MusicPlayerView, control: MusicControl): boolean {
  return hostSupports(summary, control) && stateAllows(view, control);
}

const Icon = {
  prev: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 20L9 12l10-8v16zM5 19V5h2v14H5z" /></svg>,
  next: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 4l10 8-10 8V4zm12-1h2v18h-2V3z" /></svg>,
  pause: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>,
  play: () => <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3" /></svg>,
  note: () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>,
};

const Art: Component<{ view: MusicPlayerView; accent: string; size: number }> = (props) => (
  <Show
    when={props.view.item?.artwork}
    fallback={
      <span
        style={{
          width: `${props.size}px`, height: `${props.size}px`, 'border-radius': '4px', 'flex-shrink': '0',
          display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
          background: `color-mix(in srgb, ${props.accent} 20%, transparent)`, color: props.accent,
        }}
      >
        <Icon.note />
      </span>
    }
  >
    {(src) => <img src={src()} alt="" style={{ width: `${props.size}px`, height: `${props.size}px`, 'border-radius': '4px', 'object-fit': 'cover', 'flex-shrink': '0' }} />}
  </Show>
);

export const PluginNowPlayingPopover: Component<{
  np: PluginNowPlaying;
  anchor: HTMLElement;
  onClose: () => void;
}> = (props) => {
  let ref: HTMLDivElement | undefined;
  const [pos, setPos] = createSignal<{ left: number; top: number }>({ left: 8, top: 46 });

  const place = () => {
    const height = ref?.getBoundingClientRect().height || ref?.offsetHeight || 220;
    const p = placePopup({
      anchor: toRect(props.anchor.getBoundingClientRect()),
      size: { width: POPOVER_WIDTH, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
    });
    setPos({ left: p.left, top: p.top });
  };

  onMount(() => {
    place();
    requestAnimationFrame(place);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
      }
    };
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (ref?.contains(target) || props.anchor.contains(target)) return;
      props.onClose();
    };
    window.addEventListener('resize', place);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer, true);
    onCleanup(() => {
      window.removeEventListener('resize', place);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer, true);
    });
  });

  const summary = () => props.np.summary;
  const error = () => pluginsStore.error(summary().id);

  return (
    <Portal>
      <div
        ref={ref}
        role="dialog"
        aria-label={t('plugins.pill.popover', { app: summary().name })}
        data-plugin-popover={summary().id}
        style={{
          position: 'fixed',
          left: `${pos().left}px`,
          top: `${pos().top}px`,
          width: `${POPOVER_WIDTH}px`,
          padding: '10px',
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
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
          {t('plugins.pill.in_app', { app: summary().name })}
        </div>
        <MusicPlayerComponent
          data={pluginsStore.state(summary().id) as UadpObject}
          config={musicPlayerConfig(summary(), 'compact')}
          appName={summary().name}
          supports={(c) => hostSupports(summary(), c)}
          onAction={(a) => void sendPlayerAction(summary().id, a)}
        />
        <Show when={error()}>
          {(e) => (
            <div data-plugin-error style={{ 'font-size': 'var(--font-caption)', color: '#FF8A8A' }}>
              {e().message}
            </div>
          )}
        </Show>
        <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '4px' }}>
          <button
            data-plugin-open-panel
            onClick={() => {
              dataStore.openPluginPanel(summary().id, summary().name);
              props.onClose();
            }}
            style={{
              'font-size': 'var(--font-caption)', padding: '3px 8px', 'border-radius': '6px',
              border: '1px solid var(--border-subtle)', background: 'none', color: 'var(--text-secondary)', cursor: 'pointer',
            }}
          >
            {t('plugins.pill.open_panel')}
          </button>
          <button class="icon-btn" data-plugin-popover-close title={t('common.close')} aria-label={t('common.close')}
            style={{ width: '22px', height: '22px' }} onClick={() => props.onClose()}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
      </div>
    </Portal>
  );
};

export const PluginNowPlayingPill: Component<{ np: PluginNowPlaying }> = (props) => {
  let anchorRef: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);
  const summary = () => props.np.summary;
  const view = () => props.np.view;
  const accent = () => summary().accent ?? 'var(--accent)';
  const allows = (c: MusicControl) => pillAllows(summary(), view(), c);
  const press = (c: MusicControl) => {
    if (allows(c)) void controlPlugin(summary().id, c);
  };

  const ctlStyle = (c: MusicControl, size: number) => ({
    width: `${size}px`, height: `${size}px`,
    opacity: allows(c) ? '1' : '0.35',
    cursor: allows(c) ? 'pointer' : 'not-allowed',
  });

  return (
    <div
      ref={anchorRef}
      data-plugin-pill={summary().id}
      style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '0 12px', 'max-width': '380px', animation: 'fadeIn 0.3s ease' }}
    >
      <button
        data-plugin-pill-open
        onClick={() => setOpen((v) => !v)}
        title={t('plugins.pill.show', { app: summary().name })}
        aria-expanded={open()}
        aria-haspopup="dialog"
        style={{ display: 'flex', 'align-items': 'center', gap: '8px', cursor: 'pointer', background: 'none', border: 'none', padding: '0', 'min-width': '0', color: 'inherit', 'text-align': 'left' }}
      >
        <Art view={view()} accent={accent()} size={24} />
        <div style={{ 'min-width': '0', 'max-width': '140px' }}>
          <div data-plugin-pill-title style={{ 'font-size': 'var(--font-small)', 'font-weight': '500', color: 'var(--text-primary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {view().item?.title ?? ''}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {view().item?.artist || summary().name}
          </div>
        </div>
      </button>

      <Show when={progressPercent(view()) !== null}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '4px', 'min-width': '80px', flex: '1' }}>
          <span style={{ 'font-size': '8px', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums', 'min-width': '24px', 'text-align': 'right' }}>
            {formatClock(view().position)}
          </span>
          <div style={{ flex: '1', height: '3px', 'border-radius': '1.5px', background: 'var(--border-subtle)', overflow: 'hidden' }}>
            <div style={{ width: `${progressPercent(view()) ?? 0}%`, height: '100%', background: accent(), 'border-radius': '1.5px' }} />
          </div>
          <span style={{ 'font-size': '8px', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums', 'min-width': '24px' }}>
            {formatClock(view().item?.duration ?? 0)}
          </span>
        </div>
      </Show>

      <div style={{ display: 'flex', 'align-items': 'center', gap: '2px' }}>
        <button class="icon-btn" data-plugin-control="previous" disabled={!allows('previous')}
          title={t('player.prev')} aria-label={t('player.prev')} style={ctlStyle('previous', 20)} onClick={() => press('previous')}>
          <Icon.prev />
        </button>
        <button class="icon-btn" data-plugin-control="toggle" disabled={!allows('toggle')}
          title={view().playing ? t('player.pause') : t('player.play')}
          aria-label={view().playing ? t('player.pause') : t('player.play')}
          style={{ ...ctlStyle('toggle', 24), background: 'var(--surface-1)', 'border-radius': '50%' }}
          onClick={() => press('toggle')}>
          {view().playing ? <Icon.pause /> : <Icon.play />}
        </button>
        <button class="icon-btn" data-plugin-control="next" disabled={!allows('next')}
          title={t('player.next')} aria-label={t('player.next')} style={ctlStyle('next', 20)} onClick={() => press('next')}>
          <Icon.next />
        </button>
      </div>

      <Show when={open() && anchorRef}>
        {(anchor) => <PluginNowPlayingPopover np={props.np} anchor={anchor()} onClose={() => setOpen(false)} />}
      </Show>
    </div>
  );
};
