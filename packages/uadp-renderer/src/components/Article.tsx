import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatRelativeTime } from './FieldRenderer';

/**
 * Renderer for uadp:article — news articles, blog posts, wiki entries.
 * Uses inline styles for compatibility with any host app.
 */
export const ArticleComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const config = () => props.config;
  const author = () => (d().author ?? {}) as Record<string, unknown>;
  const source = () => (d().source ?? {}) as Record<string, unknown>;
  const tags = () => (d().tags ?? []) as string[];

  // Flexible field resolution — articles come in many shapes from different services
  const title = () => (d().title ?? d().headline ?? d().name ?? d().label ?? '') as string;
  const body = () => (d().summary ?? d().body_md ?? d().body_markdown ?? d().body ?? d().content ?? d().description ?? d().snippet ?? '') as string;
  const authorName = () => (author().display_name ?? author().name ?? d().author_name ?? d().writer ?? '') as string;
  const sourceName = () => (source().name ?? source().domain ?? d().source_name ?? d().publisher ?? d().category ?? '') as string;
  const imageUrl = () => (d().image_url ?? d().thumbnail_url ?? d().cover_url ?? d().image ?? d().hero_image ?? '') as string;

  const readTime = () => {
    const s = d().read_time_s as number;
    if (!s) return null;
    return `${Math.ceil(s / 60)} min read`;
  };

  const bodyPreview = () => {
    const text = body();
    if (!text) return '';
    return text.length > 250 ? text.slice(0, 250) + '...' : text;
  };

  return (
    <div
      style={{
        "border-radius": '10px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1, rgba(255,255,255,0.03))',
        overflow: 'hidden',
        display: 'flex', "flex-direction": 'column',
        transition: 'border-color 150ms ease',
        cursor: 'pointer',
        '--accent': config().theme.accent,
      }}
      data-uadp-type="uadp:article"
    >
      {/* Image header (if available) */}
      <Show when={imageUrl()}>
        <div style={{ width: '100%', height: '140px', overflow: 'hidden', "flex-shrink": '0' }}>
          <img
            src={imageUrl()}
            alt=""
            style={{ width: '100%', height: '100%', "object-fit": 'cover' }}
            loading="lazy"
          />
        </div>
      </Show>

      {/* Content */}
      <div style={{ padding: '12px 14px', display: 'flex', "flex-direction": 'column', gap: '6px' }}>
        {/* Source + time row */}
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
          <Show when={sourceName()}>
            <span style={{
              "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '600',
              color: config().theme.accent,
              background: `${config().theme.accent}12`,
              padding: '1px 6px', "border-radius": '4px',
              "text-transform": 'uppercase', "letter-spacing": '0.5px',
            }}>
              {sourceName()}
            </span>
          </Show>
          <Show when={d().ts}>
            <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
              {formatRelativeTime(d().ts as number)}
            </span>
          </Show>
        </div>

        {/* Title */}
        <h3 style={{
          "font-size": 'calc(14px * var(--uadp-text-scale, 1))', "font-weight": '600',
          color: 'var(--text-primary)',
          "line-height": '1.3', margin: '0',
          display: '-webkit-box',
          "-webkit-line-clamp": '2',
          "-webkit-box-orient": 'vertical',
          overflow: 'hidden',
        }}>
          {title()}
        </h3>

        {/* Body preview */}
        <Show when={bodyPreview()}>
          <p style={{
            "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-secondary)',
            "line-height": '1.5', margin: '0',
            display: '-webkit-box',
            "-webkit-line-clamp": '3',
            "-webkit-box-orient": 'vertical',
            overflow: 'hidden',
          }}>
            {bodyPreview()}
          </p>
        </Show>

        {/* Meta row */}
        <div style={{ display: 'flex', "align-items": 'center', gap: '8px', "margin-top": '2px' }}>
          <Show when={authorName()}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', "font-weight": '500', color: 'var(--text-secondary)' }}>
              {authorName()}
            </span>
          </Show>
          <Show when={readTime()}>
            <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
              {readTime()}
            </span>
          </Show>
        </div>

        {/* Tags */}
        <Show when={tags().length > 0}>
          <div style={{ display: 'flex', "flex-wrap": 'wrap', gap: '4px', "margin-top": '2px' }}>
            <For each={tags().slice(0, 4)}>
              {(tag) => (
                <span style={{
                  "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '500',
                  color: config().theme.accent,
                  background: `${config().theme.accent}10`,
                  padding: '1px 6px', "border-radius": '3px',
                }}>
                  {tag}
                </span>
              )}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
};
