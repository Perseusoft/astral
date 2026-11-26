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
function wouldDrag(target: HTMLElement): boolean {
  for (let el: HTMLElement | null = target; el; el = el.parentElement) {
    const attr = el.getAttribute('data-tauri-drag-region');
    const clickable = CLICKABLE.has(el.tagName) || ['button', 'tab', 'option', 'link'].includes(el.getAttribute('role') ?? '');
    if (clickable && attr === null) return false;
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
});
