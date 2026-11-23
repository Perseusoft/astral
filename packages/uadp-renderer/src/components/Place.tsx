import { Component, Show } from 'solid-js';
import type { AstralComponentProps } from '../index';

/**
 * Renderer for uadp:place — locations, restaurants, stores, etc.
 */
export const PlaceComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;
  const address = () => (d().address ?? {}) as Record<string, unknown>;

  const ratingStars = () => {
    const r = d().rating as number;
    if (!r) return null;
    const full = Math.max(0, Math.min(5, Math.floor(Number(r) || 0)));
    return '\u2605'.repeat(full) + '\u2606'.repeat(Math.max(0, 5 - full));
  };

  const addressStr = () => {
    const a = address();
    const parts = [a.street, a.city, a.state, a.country].filter(Boolean);
    return parts.join(', ') || (d().address as string) || '';
  };

  return (
    <div style={{
      "border-radius": '10px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      padding: '12px 14px', display: 'flex', gap: '10px',
    }} data-uadp-type="uadp:place">
      {/* Map pin icon */}
      <div style={{
        width: '32px', height: '32px', "border-radius": '8px', "flex-shrink": '0',
        background: `${accent()}10`, display: 'flex', "align-items": 'center', "justify-content": 'center',
      }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={accent()} stroke-width="1.5">
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>
        </svg>
      </div>

      <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', gap: '3px' }}>
        <span style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '500', color: 'var(--text-primary)' }}>
          {(d().name as string) ?? (d().label as string) ?? ''}
        </span>
        <Show when={d().category}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: accent(), "text-transform": 'capitalize' }}>
            {d().category as string}
          </span>
        </Show>
        <Show when={addressStr()}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>{addressStr()}</span>
        </Show>
        <Show when={d().rating}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '4px' }}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: '#f59e0b' }}>{ratingStars()}</span>
            <Show when={d().review_count}>
              <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>({d().review_count as number})</span>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
};
