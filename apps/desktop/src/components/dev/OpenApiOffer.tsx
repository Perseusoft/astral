/**
 * "This page describes N API operations. Import into Requests" (#210): a quiet strip in Astral's
 * chrome, above the page. Developer mode only; it renders nothing otherwise. Detection runs once
 * per finished load (see `store/openapi-offer.ts`), after a short wait so a docs page has time to
 * fetch its spec.
 */

import { type Component, Show, createEffect, onCleanup } from 'solid-js';

import { t } from '../../i18n';
import { consumeOpenApiOffer, detectOpenApi, dismissOpenApiOffer, forgetOpenApiTab, openApiOfferOf } from '../../store/openapi-offer';
import { startOpenApiImport } from '../../store/requests-openapi';
import { devmcpEnabled } from '../../store/devmcp';

const SETTLE_MS = 900;

export const OpenApiOffer: Component<{ tabId: string; url: string | null; title?: string; loading?: boolean; hidden?: boolean }> = (props) => {
  createEffect(() => {
    const url = props.url;
    const title = props.title;
    const on = devmcpEnabled();
    if (props.loading) return;
    const timer = setTimeout(() => void detectOpenApi(props.tabId, on ? url : null, title), SETTLE_MS);
    onCleanup(() => clearTimeout(timer));
  });

  onCleanup(() => forgetOpenApiTab(props.tabId));

  const offer = () => (devmcpEnabled() && !props.hidden ? openApiOfferOf(props.tabId) : null);
  const btn = {
    padding: '3px 9px', 'border-radius': '6px', border: '1px solid var(--border-default)', background: 'var(--surface-1)',
    color: 'var(--text-primary)', cursor: 'pointer', font: 'inherit',
  } as const;

  return (
    <div role="status" aria-live="polite" data-openapi-offer-region={props.tabId}>
      <Show when={offer()}>
        {(o) => (
          <div
            data-openapi-offer={props.tabId}
            style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap', padding: '6px 10px', 'font-size': 'var(--font-caption)', color: 'var(--text-primary)', background: 'var(--surface-2)', 'border-bottom': '1px solid var(--border-subtle)', 'line-height': '1.4' }}
          >
            <span style={{ flex: '1', 'min-width': '160px', 'overflow-wrap': 'anywhere' }}>
              {o().count !== null
                ? t('openapi.offer', { n: String(o().count) })
                : o().self
                  ? t('openapi.offer_self')
                  : o().guess
                    ? t('openapi.offer_docs')
                    : t('openapi.offer_unknown')}
            </span>
            <button
              type="button"
              data-openapi-offer-import
              onClick={() => {
                const { url } = o();
                consumeOpenApiOffer(props.tabId);
                // Same as a typed URL: the spec's own origin (Rust refuses a private one except
                // through the loopback confirmation).
                void startOpenApiImport({ url, fallbackOrigin: new URL(url).origin });
              }}
              style={btn}
            >
              {t('openapi.offer_import')}
            </button>
            <button type="button" data-openapi-offer-dismiss onClick={() => dismissOpenApiOffer(props.tabId)} style={btn}>
              {t('common.dismiss')}
            </button>
          </div>
        )}
      </Show>
    </div>
  );
};

export default OpenApiOffer;
