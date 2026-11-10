/**
 * The browser toolbar's DevTools button and the shortcut rules. Kept apart
 * from `DevtoolsDrawer.tsx` so the toolbar does not pull the drawer (Network,
 * Console, Performance, Error Inbox cards) into the startup bundle: the
 * drawer is loaded when it is first opened.
 */

import { type Component, Show, createMemo, createSignal } from 'solid-js';

import { t } from '../../i18n';
import { consoleErrorCount, isErrorRequest } from '../../lib/devtools';
import { isMac } from '../../lib/platform';
import { activityOf, isDrawerOpen, toggleDrawer } from '../../store/devtools-activity';

/** `⌥⌘I` on a Mac, `Ctrl+Alt+I` elsewhere. */
export const devtoolsShortcutLabel = (): string => (isMac() ? '⌥⌘I' : 'Ctrl+Alt+I');

/** Does this key event mean "toggle the DevTools drawer"? */
export function isDevtoolsShortcut(e: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>): boolean {
  // `code`, not `key`: Option turns `i` into `ˆ` on a Mac keyboard.
  const isI = e.code === 'KeyI' || e.key.toLowerCase() === 'i';
  return isI && e.altKey && !e.shiftKey && (isMac() ? e.metaKey : e.ctrlKey || e.metaKey);
}

/* ── The toolbar button ───────────────────────────────────────────────────── */

/**
 * The browser toolbar's `<>` button: same look as its Back / Reload
 * neighbours, pressed while the drawer is open, with a red dot while the tab
 * has errors the drawer is not showing.
 */
export const DevtoolsButton: Component<{ tabId: string; disabled?: boolean }> = (props) => {
  const open = () => isDrawerOpen(props.tabId);
  const errors = createMemo(() => {
    const s = activityOf(props.tabId);
    return s.requests.filter(isErrorRequest).length + consoleErrorCount(s.entries);
  });
  const tip = () => t('devtools.button_tip', { shortcut: devtoolsShortcutLabel() });
  const [hover, setHover] = createSignal(false);
  return (
    <button
      type="button"
      data-devtools-button={props.tabId}
      aria-pressed={open() ? 'true' : 'false'}
      aria-label={tip()}
      title={tip()}
      disabled={props.disabled}
      onClick={() => toggleDrawer(props.tabId)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'relative',
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'center',
        width: '26px',
        height: '26px',
        'border-radius': '5px',
        border: `1px solid ${open() ? 'var(--accent)' : 'var(--border-subtle)'}`,
        background: open() ? 'var(--accent-bg)' : hover() && !props.disabled ? 'var(--surface-2)' : 'transparent',
        color: open() ? 'var(--accent-text)' : props.disabled ? 'var(--text-ghost)' : hover() ? 'var(--text-primary)' : 'var(--text-secondary)',
        cursor: props.disabled ? 'not-allowed' : 'pointer',
        opacity: props.disabled ? '0.4' : '1',
        'flex-shrink': '0',
        transition: 'background 100ms, color 100ms',
      }}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="16 18 22 12 16 6" />
        <polyline points="8 6 2 12 8 18" />
      </svg>
      <Show when={!open() && errors() > 0}>
        <span
          aria-hidden="true"
          data-devtools-button-dot
          style={{ position: 'absolute', top: '3px', right: '3px', width: '6px', height: '6px', 'border-radius': '50%', background: 'var(--red)', 'box-shadow': '0 0 0 1.5px var(--surface-1)' }}
        />
      </Show>
    </button>
  );
};
