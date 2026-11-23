import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatMoney } from './FieldRenderer';

/**
 * Renderer for uadp:account — bank accounts with balance display.
 */
export const AccountComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const config = () => props.config;
  const accent = () => config().theme.accent;

  const typeLabel = () => {
    switch (d().type as string) {
      case 'checking': return 'Checking';
      case 'savings': return 'Savings';
      case 'credit': return 'Credit';
      case 'loan': return 'Loan';
      default: return (d().type as string) ?? '';
    }
  };

  return (
    <div
      style={{
        "border-radius": '12px',
        border: '1px solid var(--border-subtle)',
        background: 'linear-gradient(135deg, var(--surface-1, rgba(255,255,255,0.03)) 0%, rgba(255,255,255,0.01) 100%)',
        padding: '14px 16px',
        display: 'flex', "flex-direction": 'column', gap: '10px',
      }}
      data-uadp-type="uadp:account"
    >
      <div style={{ display: 'flex', "align-items": 'flex-start', "justify-content": 'space-between' }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
          <div style={{
            width: '28px', height: '28px', "border-radius": '8px',
            background: `${accent()}15`, display: 'flex', "align-items": 'center', "justify-content": 'center',
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={accent()} stroke-width="1.5">
              <rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>
            </svg>
          </div>
          <div>
            <span style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '500', color: 'var(--text-primary)' }}>
              {(d().name as string) ?? (d().label as string)}
            </span>
            <Show when={d().iban_masked}>
              <p style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', margin: '0', "font-family": 'monospace' }}>
                {d().iban_masked as string}
              </p>
            </Show>
          </div>
        </div>
        <Show when={d().status}>
          <span style={{
            "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '500', padding: '2px 6px', "border-radius": '4px',
            color: d().status === 'active' ? '#10b981' : '#ef4444',
            background: d().status === 'active' ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)',
          }}>
            {d().status as string}
          </span>
        </Show>
      </div>

      <span style={{ "font-size": 'calc(22px * var(--uadp-text-scale, 1))', "font-weight": '700', color: 'var(--text-primary)' }}>
        {d().balance ? formatMoney(d().balance) : '\u2014'}
      </span>

      <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', "text-transform": 'capitalize' }}>
        {typeLabel()}{d().currency ? ` \u00B7 ${d().currency}` : ''}
      </span>
    </div>
  );
};
