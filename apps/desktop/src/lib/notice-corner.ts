import { LAYER, NOTICE_CORNER_BOTTOM_PX } from './layers';

/**
 * The one fixed container the non-modal corner notices (error report, update)
 * are mounted into, so they stack in a column instead of on top of each other.
 *
 * Bottom-left, 16px from the left edge and `NOTICE_CORNER_BOTTOM_PX` from the
 * bottom (clear of the input row, `lib/layers.ts`). The bottom-right corner is
 * taken: the chat bubble (`.astral-chat-fab`) and the Mini TV's default corner.
 * The container ignores the pointer; each notice turns it back on for itself,
 * so the gaps around the cards never swallow a click.
 */
export function noticeCornerHost(): HTMLElement {
  const existing = document.querySelector<HTMLElement>('[data-notice-corner]');
  if (existing?.isConnected) return existing;
  const host = document.createElement('div');
  host.setAttribute('data-notice-corner', '');
  Object.assign(host.style, {
    position: 'fixed',
    left: '16px',
    bottom: `${NOTICE_CORNER_BOTTOM_PX}px`,
    zIndex: String(LAYER.cornerNotices),
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    alignItems: 'flex-start',
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: `calc(100vh - ${NOTICE_CORNER_BOTTOM_PX + 56}px)`,
    overflowY: 'auto',
    pointerEvents: 'none',
  });
  document.body.appendChild(host);
  return host;
}

/** Shared card look of a corner notice. `order` fixes its place in the stack. */
export function noticeCardStyle(order: number) {
  return {
    order: String(order),
    'pointer-events': 'auto',
    width: '360px',
    'max-width': '100%',
    'box-sizing': 'border-box',
    padding: '14px 16px',
    'border-radius': '12px',
    // --surface-* are translucent tints; over a panel the text behind showed through.
    background: 'linear-gradient(var(--surface-2), var(--surface-2)), var(--bg)',
    border: '1px solid var(--border-subtle)',
    'box-shadow': '0 8px 28px rgba(0,0,0,0.35)',
    display: 'flex',
    'flex-direction': 'column',
    gap: '8px',
  } as const;
}

export const NOTICE_BUTTON = {
  padding: '6px 10px',
  'border-radius': '7px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': 'var(--font-caption)',
  'font-weight': 'var(--font-weight-bold)',
  'font-family': 'inherit',
} as const;

export const NOTICE_PRIMARY_BUTTON = {
  ...NOTICE_BUTTON,
  background: 'var(--accent)',
  color: '#fff',
  'border-color': 'transparent',
} as const;

/**
 * `ref` for the `<Portal mount={noticeCornerHost()}>` of a notice. Solid wraps
 * portalled content in a `<div>`; without this the wrapper, not the card, is the
 * host's flex item and the card's `order` does nothing.
 */
export const asFlexItems = (container: HTMLElement): void => {
  container.style.display = 'contents';
};
