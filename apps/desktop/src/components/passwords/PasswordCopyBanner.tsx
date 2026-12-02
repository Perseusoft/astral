/**
 * "Save for this site?" after a login saved for another origin was filled
 * (#170), shown above that tab's page like the "Save password?" banner.
 *
 * Rust raises `passwords:offer-copy` after a cross-origin fill (the loopback
 * group in the suggestion list, or the "another site" picker). Save copies the
 * login to this tab's origin inside Rust: the password goes keychain to
 * keychain and never reaches this file. The answer quotes the offer's one-time
 * `offerId`; Rust refuses a stale one. Only offered between loopback origins
 * (Rust decides), and it names both hosts; Save is deliberately not the
 * highlighted choice. The offer goes away on navigation to
 * another origin, like the save banner. Carries no password.
 */

import { type Component, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import {
  displayOrigin,
  onOfferCopy,
  originOf,
  passwordsCopyResolve,
  passwordsErrorMessage,
  type CopyAction,
  type CopyOfferPayload,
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

export const PasswordCopyBanner: Component<{ tabId: string; url: string | null; hidden?: boolean }> = (props) => {
  const [offer, setOffer] = createSignal<CopyOfferPayload | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  let unlisten: (() => void) | undefined;
  let disposed = false;

  onMount(() => {
    void onOfferCopy((p) => {
      if (p.tabId !== props.tabId) return;
      setError(null);
      setNotice(null);
      setOffer(p);
    }).then((u) => (disposed ? u() : (unlisten = u)))
      .catch(() => {}); // no event bridge (tests, a torn-down webview): nothing to listen to
  });
  onCleanup(() => {
    disposed = true;
    unlisten?.();
  });

  // Another origin: the offer was about the page it was made on.
  createEffect(() => {
    const current = offer();
    const origin = originOf(props.url);
    if (current && origin && origin !== current.origin) {
      void passwordsCopyResolve(current.tabId, 'dismiss', current.offerId).catch(() => {});
      setOffer(null);
    }
  });

  async function resolve(action: CopyAction) {
    const current = offer();
    if (!current || busy()) return;
    setBusy(true);
    try {
      await passwordsCopyResolve(current.tabId, action, current.offerId);
      setOffer(null);
      if (action === 'save') setNotice(t('passwords.copy.saved', { site: displayOrigin(current.origin) }));
    } catch (e) {
      setError(passwordsErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status" aria-live="polite" data-passwords-copy-region={props.tabId}>
      <span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', 'white-space': 'nowrap' }}>
        {notice() ?? ''}
      </span>
      <Show when={props.hidden ? null : offer()}>
        {(o) => (
          <div
            data-passwords-copy={props.tabId}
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
              {t('passwords.copy.ask', { username: o().username, from: displayOrigin(o().fromOrigin), site: displayOrigin(o().origin) })}
              <Show when={error()}>
                <span style={{ color: '#ef4444' }}> {t('passwords.error', { error: error()! })}</span>
              </Show>
            </span>
            <button type="button" data-passwords-copy-save disabled={busy()} onClick={() => void resolve('save')}
              style={BTN}>
              {t('passwords.copy.yes', { site: displayOrigin(o().origin) })}
            </button>
            <button type="button" data-passwords-copy-dismiss disabled={busy()} onClick={() => void resolve('dismiss')} style={BTN}>
              {t('passwords.copy.no')}
            </button>
          </div>
        )}
      </Show>
    </div>
  );
};
