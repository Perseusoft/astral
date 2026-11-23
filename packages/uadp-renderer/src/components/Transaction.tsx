import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatMoney, formatRelativeTime } from './FieldRenderer';

/**
 * Renderer for uadp:transaction — banking transactions.
 */
export const TransactionComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const merchant = () => (d().merchant ?? {}) as Record<string, unknown>;

  const isOutgoing = () => d().direction === 'out';
  const amount = () => d().amount as Record<string, unknown> | undefined;
  const label = () => (d().label ?? merchant().name ?? d().merchant_name ?? 'Transaction') as string;

  return (
    <div
      style={{
        display: 'flex', "align-items": 'center', gap: '10px',
        "border-radius": '8px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1, rgba(255,255,255,0.03))',
        padding: '10px 14px',
      }}
      data-uadp-type="uadp:transaction"
    >
      {/* Direction indicator */}
      <div style={{
        width: '28px', height: '28px', "flex-shrink": '0',
        "border-radius": '50%', display: 'flex', "align-items": 'center', "justify-content": 'center',
        "font-size": 'calc(12px * var(--uadp-text-scale, 1))',
        background: isOutgoing() ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)',
        color: isOutgoing() ? '#ef4444' : '#10b981',
      }}>
        {isOutgoing() ? '\u2191' : '\u2193'}
      </div>

      {/* Label + category + time */}
      <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column' }}>
        <span style={{
          "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '500', color: 'var(--text-primary)',
          overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
        }}>
          {label()}
        </span>
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
          <Show when={d().category}>
            <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>{d().category as string}</span>
          </Show>
          <Show when={d().ts}>
            <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>{formatRelativeTime(d().ts as number)}</span>
          </Show>
        </div>
      </div>

      {/* Amount */}
      <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'flex-end', "flex-shrink": '0' }}>
        <span style={{
          "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '600',
          color: isOutgoing() ? '#ef4444' : '#10b981',
        }}>
          {isOutgoing() ? '-' : '+'}{amount() ? formatMoney(amount()) : ''}
        </span>
        <Show when={d().status && d().status !== 'completed'}>
          <span style={{
            "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '500',
            padding: '1px 5px', "border-radius": '4px', "margin-top": '2px',
            background: d().status === 'pending' ? 'rgba(245,158,11,0.1)' : 'rgba(239,68,68,0.1)',
            color: d().status === 'pending' ? '#f59e0b' : '#ef4444',
          }}>
            {d().status as string}
          </span>
        </Show>
      </div>
    </div>
  );
};
