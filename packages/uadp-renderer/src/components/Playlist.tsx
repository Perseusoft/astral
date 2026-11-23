import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatDuration, formatNumber } from './FieldRenderer';

/**
 * Renderer for uadp:playlist — music/video playlists.
 */
export const PlaylistComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;
  const owner = () => (d().owner ?? {}) as Record<string, unknown>;
  const items = () => (d().items ?? []) as Record<string, unknown>[];

  return (
    <div style={{
      "border-radius": '10px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      overflow: 'hidden',
    }} data-uadp-type="uadp:playlist">
      {/* Header */}
      <div style={{
        padding: '12px 14px',
        background: `linear-gradient(135deg, ${accent()}10 0%, transparent 100%)`,
        display: 'flex', "align-items": 'center', gap: '10px',
      }}>
        <div style={{
          width: '36px', height: '36px', "border-radius": '6px', "flex-shrink": '0',
          background: `${accent()}20`, display: 'flex', "align-items": 'center', "justify-content": 'center',
        }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={accent()} stroke-width="1.5">
            <path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>
          </svg>
        </div>
        <div style={{ flex: '1', "min-width": '0' }}>
          <div style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
            {(d().name as string) ?? (d().label as string) ?? 'Playlist'}
          </div>
          <div style={{ display: 'flex', gap: '6px', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            <Show when={owner().name ?? owner().display_name}>
              <span>{(owner().name ?? owner().display_name) as string}</span>
            </Show>
            <Show when={items().length > 0}>
              <span>{items().length} tracks</span>
            </Show>
            <Show when={d().total_duration_s}>
              <span>{formatDuration(d().total_duration_s as number)}</span>
            </Show>
          </div>
        </div>
      </div>

      {/* Track preview (first 4) */}
      <Show when={items().length > 0}>
        <div style={{ padding: '4px 0' }}>
          <For each={items().slice(0, 4)}>
            {(item, i) => (
              <div style={{
                display: 'flex', "align-items": 'center', gap: '8px',
                padding: '6px 14px', "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))',
              }}>
                <span style={{ width: '16px', color: 'var(--text-muted)', "text-align": 'right', "flex-shrink": '0' }}>
                  {i() + 1}
                </span>
                <span style={{ flex: '1', color: 'var(--text-secondary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                  {(item.title ?? item.name ?? '') as string}
                </span>
                <Show when={item.duration_s}>
                  <span style={{ color: 'var(--text-muted)', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "flex-shrink": '0' }}>
                    {formatDuration(item.duration_s as number)}
                  </span>
                </Show>
              </div>
            )}
          </For>
          <Show when={items().length > 4}>
            <div style={{ padding: '4px 14px', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
              +{items().length - 4} more tracks
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};
