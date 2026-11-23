import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatNumber, formatRelativeTime } from './FieldRenderer';

/**
 * Renderer for uadp:media_post — visual social posts (Instagram, TikTok, Pinterest).
 */
export const MediaPostComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const config = () => props.config;
  const author = () => (d().author ?? {}) as Record<string, unknown>;
  const isVideo = () => (d().media_type as string) === 'video' || (d().media_type as string) === 'reel';
  const authorName = () => (author().display_name ?? author().name ?? author().handle ?? '') as string;

  return (
    <div
      style={{
        "border-radius": '10px', overflow: 'hidden', position: 'relative',
        background: 'rgba(0,0,0,0.05)',
      }}
      data-uadp-type="uadp:media_post"
    >
      {/* Media */}
      <div style={{ position: 'relative', width: '100%', "aspect-ratio": '1' }}>
        <Show when={!isVideo()} fallback={
          <video src={d().media_url as string} style={{ width: '100%', height: '100%', "object-fit": 'cover' }} muted loop playsinline preload="metadata" />
        }>
          <img decoding="async" src={d().media_url as string} alt="" style={{ width: '100%', height: '100%', "object-fit": 'cover' }} loading="lazy" />
        </Show>

        <Show when={isVideo()}>
          <div style={{ position: 'absolute', top: '6px', right: '6px', "border-radius": '4px', background: 'rgba(0,0,0,0.6)', padding: '2px 6px', "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: '#fff' }}>
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor" style={{ display: 'inline', "vertical-align": '-1px', "margin-right": '2px' }}><polygon points="5 3 19 12 5 21"/></svg>
            Video
          </div>
        </Show>
      </div>

      {/* Caption */}
      <Show when={config().layout !== 'compact' && config().layout !== 'minimal'}>
        <div style={{ padding: '8px 10px' }}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
            <Show when={author().avatar_url}>
              <img loading="lazy" decoding="async" src={author().avatar_url as string} alt="" style={{ width: '18px', height: '18px', "border-radius": '50%' }} />
            </Show>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', "font-weight": '500', color: 'var(--text-secondary)' }}>{authorName()}</span>
            <Show when={d().ts}>
              <span style={{ "margin-left": 'auto', "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>{formatRelativeTime(d().ts as number)}</span>
            </Show>
          </div>
          <Show when={d().caption}>
            <p style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-secondary)', margin: '4px 0 0', "line-height": '1.4',
              display: '-webkit-box', "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical', overflow: 'hidden' }}>
              {d().caption as string}
            </p>
          </Show>
          <Show when={d().likes !== undefined || d().comments_count !== undefined}>
            <div style={{ display: 'flex', gap: '10px', "margin-top": '4px' }}>
              <Show when={d().likes !== undefined}>
                <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style={{ display: 'inline', "vertical-align": '-1px', "margin-right": '2px' }}>
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                  </svg>
                  {formatNumber((d().likes as number) ?? 0)}
                </span>
              </Show>
              <Show when={d().comments_count !== undefined}>
                <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style={{ display: 'inline', "vertical-align": '-1px', "margin-right": '2px' }}>
                    <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
                  </svg>
                  {formatNumber((d().comments_count as number) ?? 0)}
                </span>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};
