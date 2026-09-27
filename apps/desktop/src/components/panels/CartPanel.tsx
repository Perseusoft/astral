import { type Component, For, Show } from 'solid-js';
import { cartStore, type CartItem } from '../../store/cart';
import { formatMoney } from '../../lib/format-locale';
import { SERVICE_COLORS } from '@astral/uadp-core';
import { PackageIcon } from '../../lib/icons';
import { t } from '../../i18n';

/**
 * The one currency every line agrees on, or null when they do not.
 *
 * A subtotal over items in different currencies is not an amount in any of them,
 * so it gets no symbol rather than a borrowed one — `formatMoney` falls back to a
 * plain formatted number. Adding the numbers up at all is a pre-existing
 * question; what this refuses to do is put a currency on the answer.
 */
function sharedCurrency(items: readonly CartItem[]): string | null {
  const first = items[0]?.currency;
  if (!first) return null;
  return items.every((i) => i.currency === first) ? first : null;
}

const CartPanel: Component = () => {
  const shops = () => cartStore.byShop;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('cart.aria')}
      style={{
      position: 'fixed', top: '0', right: '0', bottom: '0',
      width: '360px', "max-width": '100vw',
      background: 'var(--bg)',
      "border-left": '1px solid var(--border-subtle)',
      "box-shadow": '-8px 0 32px rgba(0,0,0,0.4)',
      "z-index": '9999',
      display: 'flex', "flex-direction": 'column',
      animation: 'slide-in-right 200ms ease-out forwards',
    }}>
      {/* Header */}
      <div style={{
        height: '48px', "flex-shrink": '0',
        display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        padding: '0 16px',
        "border-bottom": '1px solid var(--border-subtle)',
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-primary)" stroke-width="1.5"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 002 1.58h9.78a2 2 0 001.95-1.57l1.65-7.43H5.12"/></svg>
          <span style={{ "font-size": '14px', "font-weight": '600', color: 'var(--text-primary)' }}>{t('cart.title')}</span>
          <Show when={cartStore.count > 0}>
            <span style={{
              "font-size": '10px', color: 'var(--text-muted)',
              background: 'var(--surface-2)', padding: '2px 6px', "border-radius": '10px',
            }}>
              {t(cartStore.count === 1 ? 'cart.items_one' : 'cart.items', { count: String(cartStore.count) })}
            </span>
          </Show>
        </div>
        <div style={{ display: 'flex', gap: '4px' }}>
          <Show when={cartStore.count > 0}>
            <button
              title={t('cart.clear_all_tip')}
              onClick={() => cartStore.clearCart()}
              style={{
                background: 'none', border: 'none', color: 'var(--text-muted)',
                cursor: 'pointer', "font-size": '10px', padding: '4px 8px',
              }}
            >
              {t('cart.clear_all')}
            </button>
          </Show>
          <button
            title={t('cart.close')}
            aria-label={t('cart.close')}
            onClick={() => cartStore.setOpen(false)}
            style={{
              width: '28px', height: '28px', display: 'flex', "align-items": 'center', "justify-content": 'center',
              background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', "font-size": '16px',
            }}
          >
            ×
          </button>
        </div>
      </div>

      {/* Cart content */}
      <div style={{ flex: '1', overflow: 'auto', padding: '12px' }}>
        <Show
          when={cartStore.count > 0}
          fallback={
            <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', "justify-content": 'center', height: '200px', gap: '8px' }}>
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="1" style={{ opacity: '0.3' }}><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 002 1.58h9.78a2 2 0 001.95-1.57l1.65-7.43H5.12"/></svg>
              <span style={{ "font-size": '12px', color: 'var(--text-muted)' }}>{t('cart.empty')}</span>
            </div>
          }
        >
          {/* Group by shop */}
          <For each={shops()}>
            {(shop) => {
              const shopColor = () => SERVICE_COLORS[shop.serviceId] || '#FF7A3D';
              return (
                <div style={{ "margin-bottom": '16px' }}>
                  {/* Shop header */}
                  <div style={{
                    display: 'flex', "align-items": 'center', gap: '8px',
                    "margin-bottom": '8px', "padding-bottom": '6px',
                    "border-bottom": `2px solid ${shopColor()}30`,
                  }}>
                    <div style={{
                      width: '8px', height: '8px', "border-radius": '50%',
                      background: shopColor(),
                    }} />
                    <span style={{
                      "font-size": '12px', "font-weight": '600',
                      color: shopColor(),
                      "text-transform": 'capitalize',
                    }}>
                      {shop.shopName}
                    </span>
                    <span style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-left": 'auto' }}>
                      {t(shop.items.length === 1 ? 'cart.items_one' : 'cart.items', { count: String(shop.items.length) })}
                    </span>
                  </div>

                  {/* Items */}
                  <For each={shop.items}>
                    {(item) => (
                      <div style={{
                        display: 'flex', gap: '10px', padding: '8px',
                        background: 'var(--surface-1)', "border-radius": '8px',
                        "margin-bottom": '6px', border: '1px solid var(--border-subtle)',
                      }}>
                        {/* Image */}
                        <Show when={item.image} fallback={
                          <div style={{
                            width: '48px', height: '48px', "flex-shrink": '0', "border-radius": '6px',
                            background: 'var(--surface-2)', display: 'flex', "align-items": 'center', "justify-content": 'center',
                          }}>
                            <PackageIcon size={18} style={{ opacity: '0.3' }} />
                          </div>
                        }>
                          <img
                            src={item.image}
                            style={{
                              width: '48px', height: '48px', "flex-shrink": '0',
                              "border-radius": '6px', "object-fit": 'cover', background: '#fff',
                            }}
                          />
                        </Show>

                        {/* Info */}
                        <div style={{ flex: '1', "min-width": '0' }}>
                          <div style={{
                            "font-size": '11px', "font-weight": '500', color: 'var(--text-primary)',
                            overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
                          }}>
                            {item.name}
                          </div>
                          <div class="mono" style={{ "font-size": '13px', "font-weight": '700', color: 'var(--text-primary)', "margin-top": '2px' }}>
                            {formatMoney(item.price * item.quantity, item.currency)}
                          </div>

                          {/* Quantity controls */}
                          <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-top": '4px' }}>
                            <button
                              title={t('cart.decrease')}
                              aria-label={t('cart.decrease')}
                              onClick={() => cartStore.updateQuantity(item.id, item.quantity - 1)}
                              style={{
                                width: '22px', height: '22px', "border-radius": '4px',
                                display: 'flex', "align-items": 'center', "justify-content": 'center',
                                background: 'var(--surface-2)', border: '1px solid var(--border-subtle)',
                                color: 'var(--text-secondary)', cursor: 'pointer', "font-size": '12px',
                              }}
                            >
                              −
                            </button>
                            <span class="mono" style={{ "font-size": '12px', color: 'var(--text-primary)', "min-width": '16px', "text-align": 'center' }}>
                              {item.quantity}
                            </span>
                            <button
                              title={t('cart.increase')}
                              aria-label={t('cart.increase')}
                              onClick={() => cartStore.updateQuantity(item.id, item.quantity + 1)}
                              style={{
                                width: '22px', height: '22px', "border-radius": '4px',
                                display: 'flex', "align-items": 'center', "justify-content": 'center',
                                background: 'var(--surface-2)', border: '1px solid var(--border-subtle)',
                                color: 'var(--text-secondary)', cursor: 'pointer', "font-size": '12px',
                              }}
                            >
                              +
                            </button>

                            {/* Remove */}
                            <button
                              title={t('cart.remove')}
                              aria-label={t('cart.remove')}
                              onClick={() => cartStore.removeFromCart(item.id)}
                              style={{
                                "margin-left": 'auto',
                                background: 'none', border: 'none',
                                color: 'var(--red)', cursor: 'pointer', "font-size": '10px',
                              }}
                            >
                              {t('common.remove')}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </For>

                  {/* Shop subtotal */}
                  <div style={{
                    display: 'flex', "justify-content": 'space-between', "align-items": 'center',
                    padding: '8px 10px', "margin-top": '4px',
                    background: `${shopColor()}08`, "border-radius": '6px',
                    border: `1px solid ${shopColor()}15`,
                  }}>
                    <span style={{ "font-size": '11px', color: 'var(--text-secondary)' }}>{t('cart.subtotal')}</span>
                    <span class="mono" style={{ "font-size": '14px', "font-weight": '700', color: shopColor() }}>
                      {formatMoney(shop.total, sharedCurrency(shop.items))}
                    </span>
                  </div>
                </div>
              );
            }}
          </For>
        </Show>
      </div>

      {/* Footer — Grand total + Checkout */}
      <Show when={cartStore.count > 0}>
        <div style={{
          "flex-shrink": '0', padding: '12px 16px',
          "border-top": '1px solid var(--border-subtle)',
          background: 'var(--surface-1)',
        }}>
          <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center', "margin-bottom": '10px' }}>
            <span style={{ "font-size": '13px', "font-weight": '500', color: 'var(--text-secondary)' }}>{t('cart.total')}</span>
            <span class="mono" style={{ "font-size": '18px', "font-weight": '700', color: 'var(--text-primary)' }}>
              {formatMoney(cartStore.total, sharedCurrency(cartStore.items))}
            </span>
          </div>

          <button title={t('cart.checkout_tip')} style={{
            width: '100%', padding: '12px', "border-radius": '10px',
            // #0a0a14, not white: white ink measures 4.31:1 on the light `--accent`
            // and this is a 14px label at 4.5:1. Darkening `--accent` is not the
            // fix — astral-ui's primary Button paints #0a0a14 on it and needs it
            // light — so the ink moves. 4.57:1 light / 7.60:1 dark, measured in
            // styles/theme-contrast.test.ts.
            background: 'var(--accent)', color: '#0a0a14', border: 'none',
            cursor: 'pointer', "font-size": '14px', "font-weight": '600',
          }}>
            {t(cartStore.count === 1 ? 'cart.checkout_one' : 'cart.checkout', { count: String(cartStore.count) })}
          </button>

          <Show when={shops().length > 1}>
            <div style={{ "font-size": '10px', color: 'var(--text-muted)', "text-align": 'center', "margin-top": '6px' }}>
              {t('cart.multi_shop', { count: String(shops().length) })}
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};

export default CartPanel;
