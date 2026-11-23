import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatRelativeTime } from './FieldRenderer';

/**
 * Renderer for uadp:email — email messages.
 */
export const EmailComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const from = () => (d().from ?? {}) as Record<string, unknown>;
  const labels = () => (d().labels ?? []) as string[];
  const attachments = () => (d().attachments ?? []) as unknown[];
  const isRead = () => !labels().includes('unread');

  return (
    <div style={{
      display: 'flex', gap: '10px', padding: '10px 14px',
      "border-radius": '8px', border: '1px solid var(--border-subtle)',
      background: isRead() ? 'transparent' : 'rgba(255,122,61,0.02)',
      "border-left": isRead() ? undefined : '3px solid var(--accent)',
      cursor: 'pointer',
    }} data-uadp-type="uadp:email">
      {/* Unread dot */}
      <div style={{ width: '6px', "padding-top": '6px', "flex-shrink": '0' }}>
        <Show when={!isRead()}>
          <div style={{ width: '6px', height: '6px', "border-radius": '50%', background: 'var(--accent)' }} />
        </Show>
      </div>

      <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', gap: '2px' }}>
        {/* From + time */}
        <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center' }}>
          <span style={{
            "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-primary)',
            "font-weight": isRead() ? '400' : '600',
          }}>
            {(from().name ?? from().email ?? d().sender ?? '') as string}
          </span>
          <Show when={d().ts}>
            <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', "flex-shrink": '0' }}>
              {formatRelativeTime(d().ts as number)}
            </span>
          </Show>
        </div>

        {/* Subject */}
        <span style={{
          "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-primary)',
          "font-weight": isRead() ? '400' : '500',
          overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
        }}>
          {(d().subject as string) ?? (d().label as string) ?? ''}
        </span>

        {/* Preview */}
        <Show when={d().body_text}>
          <span style={{
            "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)',
            overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
          }}>
            {((d().body_text as string) ?? '').slice(0, 120)}
          </span>
        </Show>

        {/* Labels + attachments */}
        <Show when={labels().length > 0 || attachments().length > 0}>
          <div style={{ display: 'flex', gap: '4px', "margin-top": '2px' }}>
            <For each={labels().filter(l => l !== 'unread').slice(0, 3)}>
              {(label) => (
                <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '500', color: 'var(--accent)', background: 'rgba(255,122,61,0.08)', padding: '1px 5px', "border-radius": '3px' }}>
                  {label}
                </span>
              )}
            </For>
            <Show when={attachments().length > 0}>
              <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={{ display: 'inline', "vertical-align": '-1px', "margin-right": '2px' }}>
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/>
                </svg>
                {attachments().length}
              </span>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
};
