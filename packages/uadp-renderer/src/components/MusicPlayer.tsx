import { type Component, type JSX, Show, createMemo } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { rt } from '../lib/i18n';
import {
  MUSIC_PLAYER_ACTION_EVENT,
  controlRequest,
  formatClock,
  nextRepeat,
  progressPercent,
  readMusicPlayer,
  seekTarget,
  stateAllows,
  type MusicControl,
  type MusicPlayerAction,
  type MusicPlayerActionDetail,
  type MusicPlayerView,
} from '../lib/music-player';

/**
 * `music_player` — renderer for `uadp:playback_state` (Astral_Plugins.md §7.2).
 *
 * Now playing + progress + controls, and nothing that makes a sound. Every
 * string it draws is plugin data and goes in as a text node; see
 * `lib/music-player.ts` for how the raw object is read.
 *
 * Controls the state's `capabilities` (or the host's `supports`) rule out are
 * drawn greyed and disabled rather than hidden, so the layout does not jump
 * between two plugins and the user can see what this app cannot do.
 */
export interface MusicPlayerProps extends AstralComponentProps {
  /** Where a control goes. Absent: a cancelable window event (`MUSIC_PLAYER_ACTION_EVENT`). */
  onAction?: (action: MusicPlayerAction) => void;
  /** The host's narrowing: declared in the manifest and covered by the granted scopes. */
  supports?: (control: MusicControl) => boolean;
  /** The app's name, for the empty state ("Nothing playing in HomeFi"). */
  appName?: string;
}

const ICON: Record<'prev' | 'next' | 'play' | 'pause' | 'shuffle' | 'repeat' | 'note', () => JSX.Element> = {
  prev: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19 20L9 12l10-8v16zM5 19V5h2v14H5z" /></svg>,
  next: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 4l10 8-10 8V4zm12-1h2v18h-2V3z" /></svg>,
  play: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3" /></svg>,
  pause: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>,
  shuffle: () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>,
  repeat: () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17 1l4 4-4 4M3 11V9a4 4 0 014-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 01-4 4H3" /></svg>,
  note: () => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>,
};

export const MusicPlayerComponent: Component<MusicPlayerProps> = (props) => {
  const view = createMemo<MusicPlayerView | null>(() => readMusicPlayer(props.data));
  const accent = () => props.config?.theme?.accent || 'var(--accent)';
  const compact = () => props.config?.layout === 'compact' || props.config?.density === 'compact';

  const allowed = (control: MusicControl): boolean => {
    const v = view();
    if (!v) return false;
    if (!stateAllows(v, control)) return false;
    return props.supports ? props.supports(control) : true;
  };

  const emit = (action: MusicPlayerAction) => {
    if (props.onAction) {
      props.onAction(action);
      return;
    }
    if (typeof window === 'undefined') return;
    const detail: MusicPlayerActionDetail = { ...action, stateId: view()?.id ?? '' };
    window.dispatchEvent(new CustomEvent(MUSIC_PLAYER_ACTION_EVENT, { detail, cancelable: true }));
  };

  const send = (control: MusicControl, value?: number | boolean | 'off' | 'all' | 'one') => {
    if (!allowed(control)) return;
    emit(controlRequest(control, value));
  };

  const btn = (control: MusicControl, label: string, icon: JSX.Element, extra?: JSX.CSSProperties) => (
    <button
      type="button"
      data-music-control={control}
      disabled={!allowed(control)}
      aria-disabled={!allowed(control)}
      title={allowed(control) ? label : rt('render.music.unsupported', { control: label })}
      aria-label={label}
      onClick={() => send(control)}
      style={{
        display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
        width: '30px', height: '30px', 'border-radius': '50%', border: 'none',
        background: 'transparent', color: 'var(--text-primary)',
        cursor: allowed(control) ? 'pointer' : 'not-allowed',
        opacity: allowed(control) ? '1' : '0.35',
        ...extra,
      }}
    >
      {icon}
    </button>
  );

  const seekFromPointer = (e: MouseEvent) => {
    const v = view();
    if (!v || !allowed('seek')) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (r.width <= 0) return;
    const target = seekTarget(v, (e.clientX - r.left) / r.width);
    if (target !== null) send('seek', target);
  };

  const seekFromKey = (e: KeyboardEvent) => {
    const v = view();
    if (!v || !allowed('seek') || !v.item?.duration) return;
    const step = e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0;
    if (!step) return;
    e.preventDefault();
    send('seek', Math.max(0, Math.min(v.item.duration, v.position + step)));
  };

  return (
    <div
      data-uadp-type="uadp:playback_state"
      data-music-player
      style={{
        'border-radius': '12px', border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1, rgba(255,255,255,0.03))',
        padding: compact() ? '10px' : '14px',
        display: 'flex', 'flex-direction': 'column', gap: compact() ? '8px' : '12px',
        'min-width': '0',
      }}
    >
      <Show
        when={view()?.item}
        fallback={
          <div data-music-empty style={{ display: 'flex', 'align-items': 'center', gap: '10px', color: 'var(--text-muted)', 'font-size': 'calc(12px * var(--uadp-text-scale, 1))' }}>
            <span style={{ color: accent() }}>{ICON.note()}</span>
            {props.appName ? rt('render.music.nothing_in', { app: props.appName }) : rt('render.music.nothing')}
          </div>
        }
      >
        {(item) => (
          <div style={{ display: 'flex', 'align-items': 'center', gap: '12px', 'min-width': '0' }}>
            <Show
              when={item().artwork}
              fallback={
                <div style={{
                  width: compact() ? '40px' : '64px', height: compact() ? '40px' : '64px', 'flex-shrink': '0',
                  'border-radius': '8px', display: 'flex', 'align-items': 'center', 'justify-content': 'center',
                  background: `color-mix(in srgb, ${accent()} 18%, transparent)`, color: accent(),
                }}>
                  {ICON.note()}
                </div>
              }
            >
              {(src) => (
                <img loading="lazy" decoding="async"
                  src={src()}
                  alt=""
                  data-music-artwork
                  style={{ width: compact() ? '40px' : '64px', height: compact() ? '40px' : '64px', 'border-radius': '8px', 'object-fit': 'cover', 'flex-shrink': '0' }}
                />
              )}
            </Show>
            <div style={{ 'min-width': '0', flex: '1' }}>
              <div data-music-title style={{ 'font-size': compact() ? 'calc(12px * var(--uadp-text-scale, 1))' : 'calc(14px * var(--uadp-text-scale, 1))', 'font-weight': '600', color: 'var(--text-primary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                {item().title}
              </div>
              <Show when={item().artist}>
                <div data-music-artist style={{ 'font-size': 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                  {item().artist}
                </div>
              </Show>
              <Show when={item().album && !compact()}>
                <div style={{ 'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                  {item().album}
                </div>
              </Show>
            </div>
          </div>
        )}
      </Show>

      <Show when={view() && progressPercent(view()!) !== null}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
          <span style={{ 'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums', 'min-width': '32px', 'text-align': 'right' }}>
            {formatClock(view()!.position)}
          </span>
          <div
            role="slider"
            tabindex={allowed('seek') ? 0 : -1}
            data-music-seek
            aria-label={rt('render.music.position')}
            aria-disabled={!allowed('seek')}
            aria-valuemin={0}
            aria-valuemax={Math.round(view()!.item?.duration ?? 0)}
            aria-valuenow={Math.round(view()!.position)}
            aria-valuetext={`${formatClock(view()!.position)} / ${formatClock(view()!.item?.duration ?? 0)}`}
            onClick={seekFromPointer}
            onKeyDown={seekFromKey}
            style={{
              flex: '1', height: '4px', 'border-radius': '2px', background: 'var(--border-subtle)', overflow: 'hidden',
              cursor: allowed('seek') ? 'pointer' : 'default',
            }}
          >
            <div style={{ width: `${progressPercent(view()!) ?? 0}%`, height: '100%', background: accent(), 'border-radius': '2px' }} />
          </div>
          <span style={{ 'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums', 'min-width': '32px' }}>
            {formatClock(view()!.item?.duration ?? 0)}
          </span>
        </div>
      </Show>

      <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '8px', 'flex-wrap': 'wrap' }}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '2px' }}>
          {btn('shuffle', rt('render.music.shuffle'), ICON.shuffle(), {
            color: view()?.shuffle ? accent() : 'var(--text-secondary)',
          })}
          {btn('previous', rt('render.music.previous'), ICON.prev())}
          <button
            type="button"
            data-music-control="toggle"
            disabled={!allowed('toggle')}
            aria-disabled={!allowed('toggle')}
            aria-label={view()?.playing ? rt('render.music.pause') : rt('render.music.play')}
            title={view()?.playing ? rt('render.music.pause') : rt('render.music.play')}
            onClick={() => send('toggle')}
            style={{
              display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
              width: '36px', height: '36px', 'border-radius': '50%', border: 'none',
              background: accent(), color: '#fff',
              cursor: allowed('toggle') ? 'pointer' : 'not-allowed', opacity: allowed('toggle') ? '1' : '0.35',
            }}
          >
            {view()?.playing ? ICON.pause() : ICON.play()}
          </button>
          {btn('next', rt('render.music.next'), ICON.next())}
          <button
            type="button"
            data-music-control="repeat"
            data-repeat-mode={view()?.repeat ?? 'off'}
            disabled={!allowed('repeat')}
            aria-disabled={!allowed('repeat')}
            aria-label={rt(`render.music.repeat_${view()?.repeat ?? 'off'}`)}
            title={allowed('repeat') ? rt(`render.music.repeat_${view()?.repeat ?? 'off'}`) : rt('render.music.unsupported', { control: rt('render.music.repeat') })}
            onClick={() => send('repeat', nextRepeat(view()?.repeat ?? 'off'))}
            style={{
              display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
              width: '30px', height: '30px', 'border-radius': '50%', border: 'none', background: 'transparent',
              color: view()?.repeat && view()!.repeat !== 'off' ? accent() : 'var(--text-secondary)',
              cursor: allowed('repeat') ? 'pointer' : 'not-allowed', opacity: allowed('repeat') ? '1' : '0.35',
            }}
          >
            {ICON.repeat()}
          </button>
        </div>
        <label
          style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', opacity: allowed('volume') ? '1' : '0.35' }}
          title={allowed('volume') ? rt('render.music.volume') : rt('render.music.unsupported', { control: rt('render.music.volume') })}
        >
          <span>{rt('render.music.volume')}</span>
          <input
            type="range"
            data-music-volume
            min="0"
            max="100"
            step="5"
            disabled={!allowed('volume')}
            aria-label={rt('render.music.volume')}
            value={Math.round((view()?.volume ?? 0) * 100)}
            onChange={(e) => send('volume', Number(e.currentTarget.value) / 100)}
            style={{ width: '80px', 'accent-color': accent() }}
          />
        </label>
      </div>

      <Show when={view()?.device && !compact()}>
        <div style={{ 'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
          {rt('render.music.device', { device: view()!.device! })}
        </div>
      </Show>
    </div>
  );
};
