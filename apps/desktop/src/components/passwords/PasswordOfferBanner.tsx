/**
 * "Save password?" banner of one browser tab (#103).
 *
 * Rust raises `passwords:offer-save` after the user submits a login form; this
 * shows it above that tab's page (in flow, so the native webview is resized
 * rather than covered). Save / Never for this site / Not now resolve the
 * pending value in Rust. It goes away on navigation to another origin and when
 * the tab closes (the component unmounts with the panel). It is a polite live
 * region and carries no password.
 */

import { type Component, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import {
  displayOrigin,
  onOfferSave,
  originOf,
  passwordsErrorMessage,
  passwordsPendingResolve,
  type OfferSavePayload,
  type PendingAction,
} from '../../lib/passwords';

const BTN = {
  height: '26px',
  padding: '0 10px',
  'border-radius': '7px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  'font-family': 'inherit',
  'font-size': 'var(--font-caption)',
  cursor: 'pointer',
} as const;

export const PasswordOfferBanner: Component<{ tabId: string; url: string | null }> = (props) => {
  const [offer, setOffer] = createSignal<OfferSavePayload | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  let unlisten: (() => void) | undefined;
  let disposed = false;

  onMount(() => {
    void onOfferSave((p) => {
      if (p.tabId !== props.tabId) return;
      setError(null);
      setOffer(p);
    }).then((u) => (disposed ? u() : (unlisten = u)));
  });
  onCleanup(() => {
    disposed = true;
    unlisten?.();
  });

  // Navigating to another origin drops the offer: the pending value belongs to
  // the page it was typed on. Rust also forgets it; this only hides the banner.
  createEffect(() => {
    const current = offer();
    const origin = originOf(props.url);
    if (current && origin && origin !== current.origin) {
      void passwordsPendingResolve(current.tabId, 'dismiss').catch(() => {});
      setOffer(null);
    }
  });

  async function resolve(action: PendingAction) {
    const current = offer();
    if (!current || busy()) return;
    setBusy(true);
    try {
      await passwordsPendingResolve(current.tabId, action);
      setOffer(null);
    } catch (e) {
      setError(passwordsErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status" aria-live="polite" data-passwords-offer-region={props.tabId}>
      <Show when={offer()}>
        {(o) => (
          <div
            data-passwords-offer={props.tabId}
            style={{
              display: 'flex',
              'align-items': 'center',
              gap: '8px',
              'flex-wrap': 'wrap',
              padding: '6px 10px',
              'font-size': 'var(--font-caption)',
              color: 'var(--text-primary)',
              background: 'var(--surface-2)',
              'border-bottom': '1px solid var(--border-subtle)',
              'line-height': '1.4',
            }}
          >
            <span style={{ flex: '1', 'min-width': '160px', 'overflow-wrap': 'anywhere' }}>
              {t(o().isUpdate ? 'passwords.offer.update' : 'passwords.offer.save', {
                username: o().username,
                site: displayOrigin(o().origin),
              })}
              <Show when={error()}>
                <span style={{ color: '#ef4444' }}> {t('passwords.error', { error: error()! })}</span>
              </Show>
            </span>
            <button type="button" data-passwords-offer-save disabled={busy()} onClick={() => void resolve('save')}
              style={{ ...BTN, background: 'var(--accent)', color: '#0a0a14', border: 'none', 'font-weight': '700' }}>
              {t(o().isUpdate ? 'passwords.offer.yes_update' : 'passwords.offer.yes_save')}
            </button>
            <button type="button" data-passwords-offer-never disabled={busy()} onClick={() => void resolve('never')} style={BTN}>
              {t('passwords.offer.never')}
            </button>
            <button type="button" data-passwords-offer-dismiss disabled={busy()} onClick={() => void resolve('dismiss')} style={BTN}>
              {t('passwords.offer.dismiss')}
            </button>
          </div>
        )}
      </Show>
    </div>
  );
};
