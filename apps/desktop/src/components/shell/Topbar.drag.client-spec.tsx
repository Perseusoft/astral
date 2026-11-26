// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Double-clicking an empty part of the topbar maximizes the window (#133).
 * Tauri's injected drag script (tauri 2.12 `window/scripts/drag.js`) does the
 * dragging and the maximize toggle, but only for a click whose direct target
 * carries `data-tauri-drag-region` (or "deep" for a subtree), and never over a
 * clickable element. `wouldDrag` mirrors that rule. Not proven here: the real
 * window manager on any OS.
 */
vi.mock('@tauri-apps/api/core', () => ({ invoke: async () => null }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { default: Topbar } = await import('./Topbar');

const CLICKABLE = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY']);
const INTERACTIVE_ROLES = new Set(['button', 'link', 'menuitem', 'tab', 'checkbox', 'radio', 'switch', 'option']);
/** `isClickableElement` of tauri 2.12 `window/scripts/drag.js`. */
function isClickable(el: HTMLElement): boolean {
  return (
    CLICKABLE.has(el.tagName) ||
    (el.hasAttribute('contenteditable') && el.getAttribute('contenteditable') !== 'false') ||
    (el.hasAttribute('tabindex') && el.getAttribute('tabindex') !== '-1') ||
    INTERACTIVE_ROLES.has(el.getAttribute('role') ?? '')
  );
}
function wouldDrag(target: HTMLElement): boolean {
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    const attr = el.getAttribute('data-tauri-drag-region');
    if (isClickable(el) && attr === null) return false;
    if (attr === null) continue;
    if (attr === 'false') return false;
    if (attr === 'deep') return true;
    return el === target;
  }
  return false;
}

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <Topbar chatHidden={false} onShowChat={() => {}} />, host);
});
afterEach(() => {
  dispose?.();
  document.body.innerHTML = '';
});

describe('Topbar drag region', () => {
  it('treats the bar and every direct non-interactive child as a drag region', () => {
    const bar = host.querySelector<HTMLElement>('.astral-topbar')!;
    expect(wouldDrag(bar)).toBe(true);
    const plain = [...bar.children].filter(
      (c) => !c.matches('button, a, input, select') && !c.hasAttribute('data-tour') && !c.querySelector('[data-tour="url"]'),
    );
    expect(plain.length).toBeGreaterThan(2);
    for (const c of plain) expect(wouldDrag(c as HTMLElement), c.outerHTML.slice(0, 80)).toBe(true);
  });

  it('treats the status text and its inner spans as a drag region', () => {
    const status = host.querySelector<HTMLElement>('.astral-topbar-status')!;
    expect(wouldDrag(status)).toBe(true);
    for (const s of status.querySelectorAll<HTMLElement>('span')) expect(wouldDrag(s)).toBe(true);
  });

  it('does not treat buttons or the URL pill as drag regions', () => {
    const buttons = host.querySelectorAll<HTMLElement>('.astral-topbar button');
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(wouldDrag(b)).toBe(false);
    const pill = host.querySelector<HTMLElement>('[data-tour="url"]')!;
    expect(wouldDrag(pill)).toBe(false);
  });

  it('mirrors the script: anything focusable or editable inside a deep region blocks the drag', () => {
    const region = document.createElement('div');
    region.setAttribute('data-tauri-drag-region', 'deep');
    host.appendChild(region);
    const plain = document.createElement('span');
    region.appendChild(plain);
    expect(wouldDrag(plain)).toBe(true);
    const make = (attrs: Record<string, string>) => {
      const el = document.createElement('span');
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      region.appendChild(el);
      return el;
    };
    expect(wouldDrag(make({ tabindex: '0' }))).toBe(false);
    expect(wouldDrag(make({ tabindex: '-1' }))).toBe(true);
    expect(wouldDrag(make({ contenteditable: '' }))).toBe(false);
    expect(wouldDrag(make({ contenteditable: 'true' }))).toBe(false);
    expect(wouldDrag(make({ contenteditable: 'false' }))).toBe(true);
    for (const role of ['button', 'link', 'menuitem', 'tab', 'checkbox', 'radio', 'switch', 'option']) {
      expect(wouldDrag(make({ role })), role).toBe(false);
    }
    expect(wouldDrag(make({ role: 'presentation' }))).toBe(true);
  });
});
