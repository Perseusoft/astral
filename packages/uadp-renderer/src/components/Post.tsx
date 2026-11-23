import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatRelativeTime, formatNumber } from './FieldRenderer';

/**
 * Renderer for uadp:post — text social posts (Twitter, Reddit, Mastodon, etc.)
 */
export const PostComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const author = () => (d().author ?? {}) as Record<string, unknown>;
  const config = () => props.config;
  const accent = () => config().theme.accent;

  const authorName = () => (author().display_name ?? author().name ?? '') as string;
  const handle = () => (author().handle ?? '') as string;
  const avatarUrl = () => (author().avatar_url ?? '') as string;
  const bodyText = () => (d().body ?? d().content ?? d().text ?? d().label ?? '') as string;
  const tags = () => (d().tags ?? []) as string[];

  return (
    <div
      style={{
        "border-radius": '10px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1, rgba(255,255,255,0.03))',
        padding: config().density === 'compact' ? '10px' : '14px',
        display: 'flex', "flex-direction": 'column', gap: '8px',
      }}
      data-uadp-type="uadp:post"
    >
      {/* Header — avatar + author */}
      <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
        <Show when={avatarUrl()} fallback={
          <Show when={authorName()}>
            <div style={{
              width: '32px', height: '32px', "border-radius": '50%',
              background: accent(), display: 'flex', "align-items": 'center', "justify-content": 'center',
              "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', "font-weight": '700', color: '#fff', "flex-shrink": '0',
            }}>
              {authorName().slice(0, 2).toUpperCase()}
            </div>
          </Show>
        }>
          <img loading="lazy" decoding="async" src={avatarUrl()} alt="" style={{
            width: '32px', height: '32px', "border-radius": '50%', "object-fit": 'cover', "flex-shrink": '0',
          }} />
        </Show>
        <div style={{ display: 'flex', "flex-direction": 'column', "min-width": '0' }}>
          <span style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--text-primary)' }}>
            {authorName()}
          </span>
          <Show when={handle()}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>{handle()}</span>
          </Show>
        </div>
        <Show when={d().ts}>
          <span style={{ "margin-left": 'auto', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', "flex-shrink": '0' }}>
            {formatRelativeTime(d().ts as number)}
          </span>
        </Show>
      </div>

      {/* Body */}
      <p style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', color: 'var(--text-primary)', "line-height": '1.5', margin: '0' }}>
        {bodyText()}
      </p>

      {/* Tags */}
      <Show when={tags().length > 0}>
        <div style={{ display: 'flex', "flex-wrap": 'wrap', gap: '4px' }}>
          <For each={tags().slice(0, 5)}>
            {(tag) => (
              <span style={{
                "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '500',
                color: accent(), background: `${accent()}10`,
                padding: '1px 6px', "border-radius": '4px',
              }}>
                #{tag}
              </span>
            )}
          </For>
        </div>
      </Show>

      {/* Metrics + actions */}
      <Show when={config().show_actions}>
        <div style={{
          display: 'flex', "align-items": 'center', gap: '16px',
          "border-top": '1px solid var(--border-subtle)', "padding-top": '8px',
        }}>
          <Show when={d().likes !== undefined}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', cursor: 'pointer' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style={{ display: 'inline', "vertical-align": '-2px', "margin-right": '3px' }}>
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
              </svg>
              {formatNumber((d().likes as number) ?? 0)}
            </span>
          </Show>
          <Show when={d().reposts !== undefined}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', cursor: 'pointer' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style={{ display: 'inline', "vertical-align": '-2px', "margin-right": '3px' }}>
                <path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 014-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 01-4 4H3"/>
              </svg>
              {formatNumber((d().reposts as number) ?? 0)}
            </span>
          </Show>
          <Show when={d().replies_count !== undefined}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', cursor: 'pointer' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style={{ display: 'inline', "vertical-align": '-2px', "margin-right": '3px' }}>
                <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
              </svg>
              {formatNumber((d().replies_count as number) ?? 0)}
            </span>
          </Show>
        </div>
      </Show>
    </div>
  );
};
