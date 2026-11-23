import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatMoney, formatNumber } from './FieldRenderer';

/**
 * Renderer for uadp:product — e-commerce products.
 */
export const ProductComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const config = () => props.config;
  const accent = () => config().theme.accent;
  const seller = () => (d().seller ?? {}) as Record<string, unknown>;
  const images = () => (d().images ?? []) as string[];
  const price = () => d().price as Record<string, unknown> | undefined;
  const inStock = () => (d().in_stock ?? true) as boolean;
  const title = () => (d().title ?? d().name ?? d().label ?? '') as string;

  const ratingStars = () => {
    const rating = d().rating as number;
    if (!rating) return null;
    const full = Math.max(0, Math.min(5, Math.floor(Number(rating) || 0)));
    return '\u2605'.repeat(full) + '\u2606'.repeat(Math.max(0, 5 - full));
  };

  return (
    <div
      style={{
        "border-radius": '10px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1, rgba(255,255,255,0.03))',
        overflow: 'hidden',
      }}
      data-uadp-type="uadp:product"
    >
      {/* Image */}
      <Show when={images().length > 0}>
        <div style={{ position: 'relative', width: '100%', "aspect-ratio": '1', background: 'rgba(0,0,0,0.05)' }}>
          <img src={images()[0]} alt={title()} style={{ width: '100%', height: '100%', "object-fit": 'contain' }} loading="lazy" />
          <Show when={!inStock()}>
            <div style={{
              position: 'absolute', inset: '0',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              background: 'rgba(0,0,0,0.5)',
            }}>
              <span style={{ "border-radius": '20px', background: '#ef4444', padding: '4px 10px', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '700', color: '#fff' }}>
                Out of stock
              </span>
            </div>
          </Show>
        </div>
      </Show>

      {/* Info */}
      <div style={{ padding: '10px 12px', display: 'flex', "flex-direction": 'column', gap: '4px' }}>
        <h4 style={{
          "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '500', color: 'var(--text-primary)',
          "line-height": '1.3', margin: '0',
          display: '-webkit-box', "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical', overflow: 'hidden',
        }}>
          {title()}
        </h4>

        <Show when={d().rating}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '4px' }}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: '#f59e0b' }}>{ratingStars()}</span>
            <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>({formatNumber((d().review_count as number) ?? 0)})</span>
          </div>
        </Show>

        <Show when={price()}>
          <span style={{ "font-size": 'calc(16px * var(--uadp-text-scale, 1))', "font-weight": '700', color: accent() }}>
            {formatMoney(price())}
          </span>
        </Show>

        <Show when={seller().name}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            by {seller().name as string}
          </span>
        </Show>
      </div>
    </div>
  );
};
