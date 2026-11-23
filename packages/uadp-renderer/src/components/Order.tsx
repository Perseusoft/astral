import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatMoney, formatRelativeTime } from './FieldRenderer';

/**
 * Renderer for uadp:order — e-commerce orders with status tracking.
 */
export const OrderComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;
  const items = () => (d().items ?? []) as Record<string, unknown>[];
  const tracking = () => (d().tracking ?? []) as Record<string, unknown>[];

  const statusStyle = () => {
    switch ((d().status as string)?.toLowerCase()) {
      case 'delivered': return { color: '#10b981', bg: 'rgba(16,185,129,0.1)' };
      case 'shipped': case 'in_transit': return { color: '#3b82f6', bg: 'rgba(59,130,246,0.1)' };
      case 'processing': return { color: '#f59e0b', bg: 'rgba(245,158,11,0.1)' };
      case 'cancelled': return { color: '#ef4444', bg: 'rgba(239,68,68,0.1)' };
      default: return { color: 'var(--text-muted)', bg: 'var(--border-subtle)' };
    }
  };

  return (
    <div style={{
      "border-radius": '10px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      padding: '12px 14px', display: 'flex', "flex-direction": 'column', gap: '8px',
    }} data-uadp-type="uadp:order">
      <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center' }}>
        <span style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--text-primary)' }}>
          Order #{(d().id as string)?.slice(-8) ?? ''}
        </span>
        <span style={{
          "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '600', padding: '2px 8px', "border-radius": '4px',
          color: statusStyle().color, background: statusStyle().bg, "text-transform": 'capitalize',
        }}>
          {(d().status as string) ?? 'unknown'}
        </span>
      </div>
      <Show when={items().length > 0}>
        <div style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-secondary)' }}>
          {items().length} item{items().length !== 1 ? 's' : ''}
        </div>
      </Show>
      <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center' }}>
        <Show when={d().placed_ts}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            Placed {formatRelativeTime(d().placed_ts as number)}
          </span>
        </Show>
        <Show when={d().total}>
          <span style={{ "font-size": 'calc(14px * var(--uadp-text-scale, 1))', "font-weight": '700', color: accent() }}>
            {formatMoney(d().total)}
          </span>
        </Show>
      </div>
      <Show when={tracking().length > 0}>
        <div style={{ "border-top": '1px solid var(--border-subtle)', "padding-top": '6px', "margin-top": '2px' }}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            Last update: {(tracking()[tracking().length - 1] as any)?.status ?? ''}
          </span>
        </div>
      </Show>
    </div>
  );
};
