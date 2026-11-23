import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatRelativeTime } from './FieldRenderer';

/**
 * Renderer for uadp:conversation — chat/messaging conversations.
 */
export const ConversationComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const lastMsg = () => (d().last_message ?? {}) as Record<string, unknown>;
  const members = () => (d().members ?? []) as Record<string, unknown>[];
  const unread = () => (d().unread_count ?? 0) as number;

  const displayName = () => (d().name ?? (members().length > 0 ? (members()[0] as any)?.name : null) ?? d().label ?? '') as string;

  return (
    <div style={{
      display: 'flex', gap: '10px', padding: '10px 14px',
      "border-radius": '8px', border: '1px solid var(--border-subtle)',
      background: unread() > 0 ? 'rgba(255,122,61,0.02)' : 'transparent',
      cursor: 'pointer',
    }} data-uadp-type="uadp:conversation">
      {/* Avatar */}
      <div style={{
        width: '36px', height: '36px', "border-radius": '50%', "flex-shrink": '0',
        background: 'var(--accent-bg)', display: 'flex', "align-items": 'center', "justify-content": 'center',
        "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--accent)',
      }}>
        {displayName().slice(0, 2).toUpperCase()}
      </div>

      <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', gap: '2px' }}>
        <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center' }}>
          <span style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', "font-weight": unread() > 0 ? '600' : '400', color: 'var(--text-primary)' }}>
            {displayName()}
          </span>
          <Show when={lastMsg().ts}>
            <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
              {formatRelativeTime(lastMsg().ts as number)}
            </span>
          </Show>
        </div>

        <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center' }}>
          <span style={{
            "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)',
            overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap', flex: '1',
          }}>
            {(lastMsg().body ?? lastMsg().text ?? '') as string}
          </span>
          <Show when={unread() > 0}>
            <span style={{
              "min-width": '16px', height: '16px', "border-radius": '8px',
              background: 'var(--accent)', color: '#fff',
              "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '700',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              padding: '0 4px', "flex-shrink": '0', "margin-left": '6px',
            }}>
              {unread()}
            </span>
          </Show>
        </div>

        <Show when={d().type === 'group' && members().length > 0}>
          <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            {members().length} members
          </span>
        </Show>
      </div>

      <Show when={d().muted}>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.5" style={{ "flex-shrink": '0', "align-self": 'center' }}>
          <path d="M11 5 6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>
        </svg>
      </Show>
    </div>
  );
};
