/**
 * The key button in a browser panel's address bar and its menu (#103).
 *
 * Shown only when `passwords_tab_state` says the tab is supported and eligible
 * (otherwise nothing is rendered). The state is re-read on
 * `browser:page-loaded`, `passwords:available` and `passwords:changed` for this
 * tab, and when the key is clicked (a single-page app draws its login form
 * after the page loaded, so the click re-probes the page before the menu opens).
 * Fill and save results are announced in a polite live region.
 *
 * Filling happens only on a click here, never automatically, and no password
 * passes through this file: the menu lists usernames.
 *
 * The menu is a `position: fixed` Portal like the bookmark popover, so
 * `watchNativeOccluders` parks the native webview under it while it is open.
 */

import { type Component, For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';
import { listen } from '@tauri-apps/api/event';

import { t } from '../../i18n';
import { placePopup, toRect } from '../../lib/native-overlap';
import { openSettingsTab } from '../../lib/connector-intents';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import {
  displayOrigin,
  onAvailable,
  onChanged,
  passwordsErrorMessage,
  passwordsFillTab,
  passwordsSaveFromTab,
  passwordsTabState,
  shouldShowKey,
  type PasswordTabState,
} from '../../lib/passwords';
import { nativeOcclusion } from '../../store/native-occlusion';
import { popupBoxStyle } from '../bookmarks/shared';

const MENU_WIDTH = 280;

const ITEM = {
  display: 'block',
  width: '100%',
  'text-align': 'left',
  padding: '7px 10px',
  border: 'none',
  background: 'transparent',
  color: 'var(--text-primary)',
  'font-family': 'inherit',
  'font-size': '12px',
  cursor: 'pointer',
  'border-radius': '6px',
  'overflow-wrap': 'anywhere',
} as const;

export const PasswordsKey: Component<{ tabId: string; disabled?: boolean }> = (props) => {
  let buttonRef: HTMLButtonElement | undefined;
  const [state, setState] = createSignal<PasswordTabState | null>(null);
  const [open, setOpen] = createSignal(false);
  const [message, setMessage] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const unlisten: Array<() => void> = [];
  let disposed = false;
  // Only the newest refresh may write: a slow older answer must not undo it.
  let latest = 0;

  async function refresh() {
    const mine = ++latest;
    try {
      const next = await passwordsTabState(props.tabId);
      if (!disposed && mine === latest) setState(next);
    } catch {
      if (!disposed && mine === latest) setState(null);
    }
  }

  onMount(() => {
    void refresh();
    void listen<{ tab_id: string }>('browser:page-loaded', (e) => {
      if (e.payload.tab_id === props.tabId) {
        setOpen(false);
        void refresh();
      }
    }).then((u) => (disposed ? u() : unlisten.push(u)))
      .catch(() => {}); // no event bridge (tests, a torn-down webview): nothing to listen to
    void onAvailable((p) => {
      if (p.tabId === props.tabId) void refresh();
    }).then((u) => (disposed ? u() : unlisten.push(u)))
      .catch(() => {}); // no event bridge (tests, a torn-down webview): nothing to listen to
    void onChanged((p) => {
      if (p.tabId === props.tabId) void refresh();
    }).then((u) => (disposed ? u() : unlisten.push(u)))
      .catch(() => {}); // no event bridge (tests, a torn-down webview): nothing to listen to
  });
  onCleanup(() => {
    disposed = true;
    unlisten.forEach((u) => u());
  });

  const visible = () => shouldShowKey(state());

  async function toggle() {
    if (open()) {
      setOpen(false);
      return;
    }
    setMessage(null);
    setNotice(null);
    await refresh();
    // The refresh may have hidden the key (the tab stopped being eligible):
    // do not open a menu for a button that is gone.
    if (!shouldShowKey(state())) return;
    setOpen(true);
  }

  async function fill(id: string) {
    setOpen(false);
    setMessage(null);
    setNotice(null);
    try {
      await passwordsFillTab(props.tabId, id);
    } catch (e) {
      setMessage(passwordsErrorMessage(e));
    }
  }

  async function saveFromPage() {
    setOpen(false);
    setMessage(null);
    setNotice(null);
    try {
      await passwordsSaveFromTab(props.tabId);
      setNotice(t('passwords.menu.saved'));
      await refresh();
    } catch (e) {
      setMessage(passwordsErrorMessage(e));
    }
  }

  function manage() {
    setOpen(false);
    openSettingsTab(OPEN_SETTINGS_EVENT, 'passwords');
  }

  return (
    <Show when={visible()}>
      <button
        ref={buttonRef}
        type="button"
        data-passwords-key={props.tabId}
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        aria-label={t('passwords.key.label')}
        title={message() ? t('passwords.error', { error: message()! }) : t('passwords.key.tip')}
        disabled={props.disabled}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={() => void toggle()}
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          width: '26px',
          height: '26px',
          'border-radius': '5px',
          border: `1px solid ${open() ? 'var(--accent)' : 'var(--border-subtle)'}`,
          background: open() ? 'var(--accent-bg)' : 'transparent',
          color: message() ? '#ef4444' : 'var(--text-secondary)',
          cursor: 'pointer',
          'flex-shrink': '0',
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="7.5" cy="15.5" r="4.5" />
          <path d="M10.7 12.3 21 2m-4 4 3 3m-6-1 2 2" />
        </svg>
      </button>
      {/* Announces a fill or save result (error or "Login saved."). */}
      <span
        role="status"
        aria-live="polite"
        data-passwords-live={props.tabId}
        style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', 'white-space': 'nowrap' }}
      >
        {message() ? t('passwords.error', { error: message()! }) : (notice() ?? '')}
      </span>
      <Show when={open() ? state() : null} keyed>
        {(s) => (
          <KeyMenu
            tabId={props.tabId}
            state={s}
            anchor={() => buttonRef}
            onClose={() => {
              setOpen(false);
              if (buttonRef?.isConnected) buttonRef.focus();
            }}
            onFill={(id) => void fill(id)}
            onSave={() => void saveFromPage()}
            onManage={manage}
          />
        )}
      </Show>
    </Show>
  );
};

const KeyMenu: Component<{
  tabId: string;
  state: PasswordTabState;
  anchor: () => HTMLElement | undefined;
  onClose: () => void;
  onFill: (id: string) => void;
  onSave: () => void;
  onManage: () => void;
}> = (props) => {
  let boxRef: HTMLDivElement | undefined;
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);

  function items(): HTMLButtonElement[] {
    return boxRef ? Array.from(boxRef.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')) : [];
  }

  function place() {
    const anchor = props.anchor();
    if (!boxRef || !anchor) return;
    const frame = anchor.closest<HTMLElement>('.astral-floating-panel');
    const p = placePopup({
      anchor: toRect(anchor.getBoundingClientRect()),
      size: { width: MENU_WIDTH, height: boxRef.getBoundingClientRect().height || boxRef.offsetHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
      frame: frame ? toRect(frame.getBoundingClientRect()) : undefined,
    });
    setPlaced({ left: p.left, top: p.top });
  }

  const fallbackPos = () => {
    const r = props.anchor()?.getBoundingClientRect();
    if (!r) return { left: 8, top: 8 };
    return { left: Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)), top: r.bottom + 6 };
  };

  const onDocPointerDown = (e: PointerEvent) => {
    const target = e.target as Node | null;
    if (!target || boxRef?.contains(target) || props.anchor()?.contains(target)) return;
    props.onClose();
  };
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      props.onClose();
      return;
    }
    const list = items();
    if (!list.length || !boxRef?.contains(document.activeElement) && e.key !== 'ArrowDown') return;
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (at + 1) % list.length;
    else if (e.key === 'ArrowUp') next = at <= 0 ? list.length - 1 : at - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    if (next >= 0) {
      e.preventDefault();
      list[next].focus();
    }
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('keydown', onDocKey, true);
  onCleanup(() => {
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKey, true);
  });

  const site = () => (props.state.origin ? displayOrigin(props.state.origin) : '');

  return (
    <Portal>
      <div
        ref={(el) => {
          boxRef = el;
          requestAnimationFrame(() => {
            place();
            items()[0]?.focus();
          });
        }}
        role="menu"
        aria-label={t('passwords.menu.title', { site: site() })}
        data-passwords-menu={props.tabId}
        data-native-placing={placed() ? undefined : ''}
        style={{
          ...popupBoxStyle,
          left: `${(placed() ?? fallbackPos()).left}px`,
          top: `${(placed() ?? fallbackPos()).top}px`,
          visibility: placed() ? 'visible' : 'hidden',
          width: `${MENU_WIDTH}px`,
          padding: '6px',
        }}
      >
        <div style={{ padding: '4px 10px 6px', 'font-size': '10px', 'font-weight': '600', 'letter-spacing': '0.04em', 'text-transform': 'uppercase', color: 'var(--text-muted)', 'overflow-wrap': 'anywhere' }}>
          {t('passwords.menu.title', { site: site() })}
        </div>
        <Show
          when={props.state.entries.length > 0}
          fallback={<div style={{ padding: '4px 10px 8px', 'font-size': '12px', color: 'var(--text-muted)' }}>{t('passwords.menu.none')}</div>}
        >
          <For each={props.state.entries}>
            {(entry) => (
              <button type="button" role="menuitem" data-passwords-fill={entry.id} style={ITEM} onClick={() => props.onFill(entry.id)}>
                {t('passwords.menu.fill', { username: entry.username })}
              </button>
            )}
          </For>
        </Show>
        <div role="separator" style={{ height: '1px', background: 'var(--border-subtle)', margin: '4px 0' }} />
        <Show when={props.state.hasPasswordField}>
          <button type="button" role="menuitem" data-passwords-save-page style={ITEM} onClick={() => props.onSave()}>
            {t('passwords.menu.save')}
          </button>
        </Show>
        <button type="button" role="menuitem" data-passwords-manage style={ITEM} onClick={() => props.onManage()}>
          {t('passwords.menu.manage')}
        </button>
      </div>
    </Portal>
  );
};
