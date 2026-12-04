/**
 * Saved-login suggestions of one browser tab (#116).
 *
 * Rust raises `passwords:suggest` `show` when the user focused a login field
 * of a page whose exact origin has saved logins (it decides; the page only
 * reports a focus and never gets an answer). This draws the logins inline in
 * the panel's address bar row, beside the address field (which stays visible
 * and clickable), never over the page: a popup over the native webview would
 * hide that webview, which the page can observe, and the user would lose the
 * form while choosing.
 *
 * Nothing is filled until the user picks a login (click, or Enter/Space on a
 * focused entry). A pick quotes the list's one-time `suggestionId`; Rust fills
 * the field the user focused through the key icon's path and gives the page
 * the keyboard back, also when the pick fails. A pointer pick counts only once
 * the pointer has moved inside the list after it appeared and `PICK_GUARD_MS`
 * have passed, so a page that moves the focus just as the user clicks cannot
 * turn that click into a fill.
 *
 * Closes on Escape (in the field or in the list), on typing in the field, when
 * the field loses focus to the page, on navigation, on a click elsewhere in
 * Astral's window, with the close button, and when the panel unmounts
 * (minimised or closed). ArrowDown in the field moves the keyboard into the
 * list (Rust focuses Astral's window first; the page sees its field lose
 * focus, see `docs/Astral_Passwords.md` §6.1).
 */

import { type Component, For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { listen } from '@tauri-apps/api/event';

import { t } from '../../i18n';
import {
  displayOrigin,
  onSuggest,
  passwordsErrorMessage,
  passwordsSuggestClose,
  passwordsSuggestPick,
  requestOpenPicker,
  type PasswordEntry,
} from '../../lib/passwords';

/** A pointer pick this soon after the list appeared is ignored. */
export const PICK_GUARD_MS = 500;
/** A `blur` this soon after a press inside the list is the user reaching for it. */
const BLUR_GRACE_MS = 1500;

interface Offer {
  suggestionId: string;
  origin: string;
  entries: PasswordEntry[];
  shownAt: number;
  /** The pointer moved inside the list after it appeared. */
  entered: boolean;
}

const CHIP = {
  height: '24px',
  padding: '0 10px',
  'border-radius': '12px',
  border: '1px solid var(--border-subtle)',
  background: 'var(--surface-2)',
  color: 'var(--text-primary)',
  'font-family': 'inherit',
  'font-size': 'var(--font-caption)',
  cursor: 'pointer',
  'white-space': 'nowrap',
  'flex-shrink': '0',
  'max-width': '220px',
  overflow: 'hidden',
  'text-overflow': 'ellipsis',
} as const;

export const PasswordSuggest: Component<{ tabId: string }> = (props) => {
  let boxRef: HTMLDivElement | undefined;
  const [offer, setOffer] = createSignal<Offer | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const unlisten: Array<() => void> = [];
  let disposed = false;
  let lastPressInside = 0;

  const options = (): HTMLButtonElement[] =>
    boxRef ? Array.from(boxRef.querySelectorAll<HTMLButtonElement>('button[data-passwords-suggest-pick], button[data-passwords-suggest-other]')) : [];

  /** Close the list; tell Rust so a late pick from it is refused. */
  function close(refocus: boolean) {
    const o = offer();
    setOffer(null);
    setError(null);
    if (o) void passwordsSuggestClose(props.tabId, o.suggestionId, refocus).catch(() => {});
  }

  onMount(() => {
    void onSuggest((p) => {
      if (p.tabId !== props.tabId) return;
      if (p.kind === 'show') {
        setError(null);
        setOffer({ suggestionId: p.suggestionId, origin: p.origin, entries: p.entries, shownAt: Date.now(), entered: false });
      } else if (p.kind === 'dismiss') {
        setOffer(null);
      } else if (p.kind === 'down') {
        // Rust gave Astral's window the keyboard; take it into the list.
        requestAnimationFrame(() => options()[0]?.focus());
      } else {
        // `blur`: the field lost focus. When the user pressed into this list
        // (the page's webview loses focus then) or is moving through it with
        // the keyboard, keep it.
        const at = offer()?.suggestionId;
        setTimeout(() => {
          // Only the list this blur was about: Tab to the next field raises
          // `blur` and then a new `show`, which must stay up.
          if (disposed || !offer() || offer()!.suggestionId !== at) return;
          if (boxRef?.contains(document.activeElement)) return;
          if (Date.now() - lastPressInside < BLUR_GRACE_MS) return;
          close(false);
        }, 150);
      }
    }).then((u) => (disposed ? u() : unlisten.push(u)))
      .catch(() => {}); // no event bridge (tests, a torn-down webview): nothing to listen to
    void listen<{ tab_id: string }>('browser:page-loaded', (e) => {
      if (e.payload.tab_id === props.tabId) setOffer(null);
    }).then((u) => (disposed ? u() : unlisten.push(u)))
      .catch(() => {});
  });

  // A click anywhere else in Astral's window closes the list.
  const onDocPointerDown = (e: PointerEvent) => {
    if (!offer()) return;
    const target = e.target as Node | null;
    if (target && boxRef?.contains(target)) {
      lastPressInside = Date.now();
      return;
    }
    close(false);
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  onCleanup(() => {
    // Minimised or closed: Rust forgets the list, so a late pick is refused.
    if (offer()) close(false);
    disposed = true;
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    unlisten.forEach((u) => u());
  });

  const onPointerMove = () => {
    const o = offer();
    if (o && !o.entered) setOffer({ ...o, entered: true });
  };

  async function pick(e: MouseEvent, id: string) {
    const o = offer();
    if (!o) return;
    // `detail > 0`: a pointer click (Enter and Space give 0).
    if (e.detail > 0 && (!o.entered || Date.now() - o.shownAt < PICK_GUARD_MS)) return;
    setOffer(null);
    try {
      await passwordsSuggestPick(props.tabId, o.suggestionId, id);
    } catch (err) {
      setError(passwordsErrorMessage(err));
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    const list = options();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (at + 1) % list.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = at <= 0 ? list.length - 1 : at - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    if (next >= 0 && list.length > 0) {
      e.preventDefault();
      list[next].focus();
    }
  }

  const site = () => displayOrigin(offer()?.origin ?? '');

  return (
    <>
      <span
        role="status"
        aria-live="polite"
        data-passwords-suggest-live={props.tabId}
        style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', 'white-space': 'nowrap' }}
      >
        {error() ? t('passwords.error', { error: error()! }) : offer() ? t('passwords.suggest.announce', { site: site() }) : ''}
      </span>
      <Show when={offer()}>
        {(o) => (
          <div
            ref={(el) => {
              boxRef = el;
              el.addEventListener('pointermove', onPointerMove);
            }}
            role="group"
            aria-label={t('passwords.suggest.group', { site: site() })}
            data-passwords-suggest={props.tabId}
            // Inline in the address bar row, never over the page: nothing to occlude.
            data-native-occluder="off"
            onKeyDown={onKeyDown}
            style={{
              display: 'flex',
              'align-items': 'center',
              gap: '6px',
              flex: '0 1 auto',
              'min-width': '0',
              'max-width': '60%',
              height: '26px',
              padding: '0 2px 0 8px',
              'border-radius': '13px',
              border: '1px solid var(--accent)',
              background: 'var(--surface-1)',
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ 'flex-shrink': '0' }}>
              <circle cx="7.5" cy="15.5" r="4.5" />
              <path d="M10.7 12.3 21 2m-4 4 3 3m-6-1 2 2" />
            </svg>
            <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', 'flex-shrink': '1', 'min-width': '0' }}>
              {t('passwords.suggest.label', { site: site() })}
            </span>
            {/* The logins scroll; the close button below stays in view. */}
            <div data-passwords-suggest-list style={{ display: 'flex', gap: '4px', 'min-width': '0', flex: '0 1 auto', 'overflow-x': 'auto' }}>
              <For each={o().entries}>
                {(entry) => (
                  <button
                    type="button"
                    data-passwords-suggest-pick={entry.id}
                    aria-label={
                      entry.origin === o().origin
                        ? t('passwords.suggest.pick', { username: entry.username })
                        : t('passwords.suggest.pick_from', { username: entry.username, site: displayOrigin(entry.origin) })
                    }
                    title={entry.origin === o().origin ? entry.username : `${entry.username} (${displayOrigin(entry.origin)})`}
                    style={CHIP}
                    onClick={(e) => void pick(e, entry.id)}
                  >
                    {entry.username}
                    {/* A login saved for another origin (the loopback group, #170) always shows where from. */}
                    <Show when={entry.origin !== o().origin}>
                      <span style={{ color: 'var(--text-muted)' }}> · {t('passwords.suggest.from', { site: displayOrigin(entry.origin) })}</span>
                    </Show>
                  </button>
                )}
              </For>
              {/* On demand only: opens the key menu's searchable list of every saved login. */}
              <button
                type="button"
                data-passwords-suggest-other
                aria-label={t('passwords.suggest.other_label')}
                style={{ ...CHIP, background: 'transparent' }}
                onClick={() => {
                  const tabId = props.tabId;
                  close(false);
                  requestOpenPicker(tabId);
                }}
              >
                {t('passwords.suggest.other')}
              </button>
            </div>
            <button
              type="button"
              data-passwords-suggest-close
              aria-label={t('passwords.suggest.close')}
              title={t('passwords.suggest.close')}
              onClick={() => close(true)}
              style={{ ...CHIP, padding: '0 8px', background: 'transparent', border: 'none', color: 'var(--text-muted)' }}
            >
              ×
            </button>
          </div>
        )}
      </Show>
    </>
  );
};
