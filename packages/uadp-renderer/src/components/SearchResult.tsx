import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatRelativeTime } from './FieldRenderer';

/**
 * Renderer for uadp:search_result — search engine results.
 */
export const SearchResultComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const config = () => props.config;
  const accent = () => config().theme.accent;

  const title = () => (d().title ?? d().label ?? '') as string;
  const snippet = () => (d().snippet ?? d().summary ?? d().description ?? '') as string;

  return (
    <div
      style={{ display: 'flex', "flex-direction": 'column', gap: '4px', padding: '10px 0' }}
      data-uadp-type="uadp:search_result"
    >
      <Show when={d().site_name || d().url}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '4px', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
          <Show when={d().site_name}>
            <span style={{ "font-weight": '500', color: 'var(--text-secondary)' }}>{d().site_name as string}</span>
            <span style={{ margin: '0 2px' }}>&middot;</span>
          </Show>
          <span style={{ overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{d().url as string}</span>
        </div>
      </Show>

      <h3 style={{ "font-size": 'calc(14px * var(--uadp-text-scale, 1))', "font-weight": '500', color: accent(), margin: '0', cursor: 'pointer', "line-height": '1.3' }}>
        {title()}
      </h3>

      <Show when={snippet()}>
        <p style={{
          "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-secondary)', margin: '0', "line-height": '1.5',
          display: '-webkit-box', "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical', overflow: 'hidden',
        }}>
          {snippet()}
        </p>
      </Show>

      <Show when={d().ts}>
        <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>{formatRelativeTime(d().ts as number)}</span>
      </Show>
    </div>
  );
};
