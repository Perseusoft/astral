// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  installContextMenuGuard,
  isEditableTarget,
  shouldAllowNativeContextMenu,
  type SelectionLike,
} from './context-menu';

const PROD = { dev: false, shiftKey: false } as const;

function el(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild as HTMLElement;
}

function fakeSelection(text: string, contains: (n: Node) => boolean): SelectionLike {
  return {
    isCollapsed: text === '',
    rangeCount: text === '' ? 0 : 1,
    toString: () => text,
    getRangeAt: () => ({ intersectsNode: (n: Node) => contains(n) }),
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  window.getSelection()?.removeAllRanges();
});

describe('shouldAllowNativeContextMenu — default', () => {
  it('blocks on plain UI', () => {
    expect(shouldAllowNativeContextMenu(el('<div>hi</div>'), PROD)).toBe(false);
    expect(shouldAllowNativeContextMenu(el('<button>b</button>'), PROD)).toBe(false);
  });
  it('blocks on null / non-node targets', () => {
    expect(shouldAllowNativeContextMenu(null, PROD)).toBe(false);
    expect(shouldAllowNativeContextMenu(window, PROD)).toBe(false);
  });
});

describe('editable targets', () => {
  it.each(['text', 'search', 'email', 'url', 'password', 'number', 'tel'])('allows input[type=%s]', (type) => {
    expect(shouldAllowNativeContextMenu(el(`<input type="${type}">`), PROD)).toBe(true);
  });
  it('allows input without a type and textarea', () => {
    expect(shouldAllowNativeContextMenu(el('<input>'), PROD)).toBe(true);
    expect(shouldAllowNativeContextMenu(el('<textarea></textarea>'), PROD)).toBe(true);
  });
  it.each(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden'])(
    'blocks input[type=%s]',
    (type) => {
      expect(shouldAllowNativeContextMenu(el(`<input type="${type}">`), PROD)).toBe(false);
    },
  );
  it('allows inside contenteditable, including a text node target', () => {
    const root = el('<div contenteditable="true"><p><span>abc</span></p></div>');
    const span = root.querySelector('span')!;
    expect(shouldAllowNativeContextMenu(span, PROD)).toBe(true);
    expect(shouldAllowNativeContextMenu(span.firstChild, PROD)).toBe(true);
    expect(shouldAllowNativeContextMenu(el('<div contenteditable>x</div>'), PROD)).toBe(true);
    expect(shouldAllowNativeContextMenu(el('<div contenteditable="plaintext-only">x</div>'), PROD)).toBe(true);
  });
  it('honours a contenteditable="false" island', () => {
    const root = el('<div contenteditable="true"><div contenteditable="false"><b>x</b></div></div>');
    expect(shouldAllowNativeContextMenu(root.querySelector('b'), PROD)).toBe(false);
    expect(isEditableTarget(root)).toBe(true);
  });
});

describe('selection', () => {
  it('allows when the click is on a non-empty selection', () => {
    const p = el('<p>hello world</p>');
    const sel = fakeSelection('hello', (n) => n === p);
    expect(shouldAllowNativeContextMenu(p, { ...PROD, selection: sel })).toBe(true);
  });
  it('blocks when the click is off the selection', () => {
    const p = el('<p>hello</p>');
    const other = el('<div>other</div>');
    const sel = fakeSelection('hello', (n) => n === p);
    expect(shouldAllowNativeContextMenu(other, { ...PROD, selection: sel })).toBe(false);
  });
  it('blocks on collapsed or whitespace-only selections', () => {
    const p = el('<p>x</p>');
    expect(shouldAllowNativeContextMenu(p, { ...PROD, selection: fakeSelection('', () => true) })).toBe(false);
    expect(shouldAllowNativeContextMenu(p, { ...PROD, selection: fakeSelection('  \n', () => true) })).toBe(false);
  });
  it('works with a real jsdom Selection', () => {
    const p = el('<p>hello world</p>');
    const other = el('<div>other</div>');
    const range = document.createRange();
    range.setStart(p.firstChild!, 0);
    range.setEnd(p.firstChild!, 5);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    expect(shouldAllowNativeContextMenu(p, { ...PROD, selection: sel })).toBe(true);
    expect(shouldAllowNativeContextMenu(other, { ...PROD, selection: sel })).toBe(false);
  });
});

describe('dev Shift escape hatch', () => {
  const div = (): HTMLElement => el('<div>x</div>');
  it('allows with Shift in dev', () => {
    expect(shouldAllowNativeContextMenu(div(), { dev: true, shiftKey: true })).toBe(true);
  });
  it('ignores Shift in production', () => {
    expect(shouldAllowNativeContextMenu(div(), { dev: false, shiftKey: true })).toBe(false);
  });
  it('blocks in dev without Shift', () => {
    expect(shouldAllowNativeContextMenu(div(), { dev: true, shiftKey: false })).toBe(false);
  });
});

describe('installContextMenuGuard', () => {
  let uninstall: (() => void) | null = null;
  afterEach(() => {
    uninstall?.();
    uninstall = null;
  });

  function fire(target: Element, init: MouseEventInit = {}): MouseEvent {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(ev);
    return ev;
  }

  it('prevents the default on plain UI and allows it on inputs', () => {
    uninstall = installContextMenuGuard(window, { dev: false });
    expect(fire(el('<div>x</div>')).defaultPrevented).toBe(true);
    expect(fire(el('<input>')).defaultPrevented).toBe(false);
  });

  it('honours Shift only when installed as dev', () => {
    uninstall = installContextMenuGuard(window, { dev: true });
    expect(fire(el('<div>x</div>'), { shiftKey: true }).defaultPrevented).toBe(false);
    uninstall();
    uninstall = installContextMenuGuard(window, { dev: false });
    expect(fire(el('<div>x</div>'), { shiftKey: true }).defaultPrevented).toBe(true);
  });

  it('does not stop propagation: document listeners and later window listeners still run', () => {
    uninstall = installContextMenuGuard(window, { dev: false });
    const seen: string[] = [];
    const onDoc = (): void => void seen.push('document');
    const onWin = (): void => void seen.push('window-after');
    document.addEventListener('contextmenu', onDoc);
    window.addEventListener('contextmenu', onWin);
    const ev = fire(el('<div>x</div>'));
    document.removeEventListener('contextmenu', onDoc);
    window.removeEventListener('contextmenu', onWin);
    expect(seen).toEqual(['document', 'window-after']);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('leaves a custom menu that already called preventDefault alone', () => {
    uninstall = installContextMenuGuard(window, { dev: false });
    const custom = (e: Event): void => e.preventDefault();
    document.addEventListener('contextmenu', custom);
    const ev = fire(el('<input>'));
    document.removeEventListener('contextmenu', custom);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('is idempotent and removable', () => {
    const a = installContextMenuGuard(window, { dev: false });
    const b = installContextMenuGuard(window, { dev: false });
    expect(b).toBe(a);
    a();
    expect(fire(el('<div>x</div>')).defaultPrevented).toBe(false);
  });
});
