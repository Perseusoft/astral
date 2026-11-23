import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatMoney } from './FieldRenderer';

/**
 * Renderer for uadp:card — bank/payment cards (debit, credit, virtual).
 */
export const CardComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;

  const networkLogo = () => {
    switch ((d().network as string)?.toLowerCase()) {
      case 'visa': return 'VISA';
      case 'mc': case 'mastercard': return 'MC';
      case 'amex': return 'AMEX';
      default: return (d().network as string) ?? '';
    }
  };

  const isFrozen = () => d().status === 'frozen' || d().status === 'blocked';

  return (
    <div style={{
      "border-radius": '12px', padding: '16px 18px',
      background: isFrozen()
        ? 'linear-gradient(135deg, rgba(107,114,128,0.15) 0%, rgba(107,114,128,0.05) 100%)'
        : `linear-gradient(135deg, ${accent()}20 0%, ${accent()}08 100%)`,
      border: `1px solid ${isFrozen() ? 'var(--border-subtle)' : accent() + '30'}`,
      display: 'flex', "flex-direction": 'column', gap: '12px',
      opacity: isFrozen() ? '0.7' : '1',
    }} data-uadp-type="uadp:card">
      <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center' }}>
        <span style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', "font-weight": '600', color: accent(), "letter-spacing": '1px' }}>
          {networkLogo()}
        </span>
        <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '500', color: 'var(--text-muted)', "text-transform": 'uppercase' }}>
          {(d().type as string) ?? 'card'}
        </span>
      </div>
      <span style={{ "font-size": 'calc(16px * var(--uadp-text-scale, 1))', "font-weight": '500', color: 'var(--text-primary)', "letter-spacing": '2px', "font-family": 'monospace' }}>
        **** **** **** {(d().last4 as string) ?? '----'}
      </span>
      <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'flex-end' }}>
        <div>
          <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>EXPIRES</span>
          <div style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-secondary)' }}>{(d().expires as string) ?? ''}</div>
        </div>
        <Show when={isFrozen()}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: '#ef4444', background: 'rgba(239,68,68,0.1)', padding: '2px 8px', "border-radius": '4px' }}>
            FROZEN
          </span>
        </Show>
        <Show when={d().status === 'active'}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: '#10b981', background: 'rgba(16,185,129,0.1)', padding: '2px 8px', "border-radius": '4px' }}>
            ACTIVE
          </span>
        </Show>
      </div>
    </div>
  );
};
