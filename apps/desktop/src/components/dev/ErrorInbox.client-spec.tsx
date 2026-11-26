// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Error Inbox (#25), rendered for real against a mocked backend.
 *
 * Pins: the badge is hidden at zero and while Developer mode is off, shows
 * the unseen count, and follows `devtools:errors`; opening it lists every
 * kind, calls `devtools_errors_list` then `devtools_errors_mark_seen` with
 * `{ tabId }`, and fetches incrementally with `sinceSeq` afterwards; a row
 * expands to its request / headers / body / snippet; the filter chips count
 * and filter; "Copy for AI" carries action, status and stack and never a
 * cookie or authorization value; "Ask AI" sends the prompt through
 * `astral:submit-query`; Clear calls Rust; a backend without these commands
 * leaves the panel exactly as it was.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    handlers.set(event, handler);
    return () => handlers.delete(event);
  }),
}));

const { ErrorBadge } = await import('./ErrorInbox');
const errors = await import('../../store/devtools-errors');
const dev = await import('../../store/devmcp');
const { setLanguage } = await import('../../store/language');
const fx = await import('../../lib/error-inbox.fixtures');
import type { DevMcpStatus, ErrorGroup, ErrorList } from '../../lib/commands';

const TAB = 'browser-1';
const RECT = { x: 100, y: 120, left: 100, top: 120, right: 900, bottom: 720, width: 800, height: 600 };

const status = (enabled = true): DevMcpStatus => ({
  settings: {
    enabled,
    scope: 'shared',
    groups: { read: true, navigate: true, interact: true, network: true, console: true, screenshot: true, evaluate: false, fetch: false, passwordFields: false },
  },
  listening: true,
  platformSupported: true,
  connectCommand: 'x',
  clients: [],
  sharedTabs: [],
});

let list: ErrorList;
let incremental: ErrorList | null;
let dispose: (() => void) | undefined;
let stopBridge: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;
const writeText = vi.fn(async (_text: string) => {});

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const qa = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const badge = () => q<HTMLButtonElement>(`[data-error-badge="${TAB}"]`);
const row = (id: string) => q(`[data-error-group="${id}"]`)!;
const emit = (payload: unknown) => handlers.get('devtools:errors')!({ payload });

function mount(): void {
  dispose = render(() => <ErrorBadge tabId={TAB} />, host);
}

async function openInbox(): Promise<void> {
  badge()!.click();
  await settle();
}

beforeEach(() => {
  setLanguage('en');
  handlers.clear();
  list = { tabId: TAB, groups: fx.ALL_GROUPS, nextSeq: 9 };
  incremental = null;
  invoke.mockReset();
  invoke.mockImplementation((cmd: string, args?: { tabId?: string; sinceSeq?: number }) => {
    if (cmd === 'devtools_errors_summary') return Promise.resolve({ tabs: [{ tabId: TAB, total: 8, unseen: 3 }] });
    if (cmd === 'devtools_errors_list') {
      if (args?.sinceSeq != null) return Promise.resolve(incremental ?? { tabId: TAB, groups: [], nextSeq: args.sinceSeq });
      return Promise.resolve(list);
    }
    return Promise.resolve(null);
  });
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  dev.resetDevMcpForTests();
  errors.resetDevtoolsErrorsForTests();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...RECT, toJSON: () => RECT } as unknown as DOMRect;
  };
  originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  stopBridge?.();
  stopBridge = undefined;
  dispose?.();
  dispose = undefined;
  host.remove();
  document.querySelectorAll('[data-error-inbox]').forEach((n) => n.remove());
  globalThis.requestAnimationFrame = originalRaf;
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

async function boot(enabled = true): Promise<void> {
  dev.applyDevMcpStatus(status(enabled));
  stopBridge = errors.installDevtoolsErrorsBridge();
  mount();
  await settle();
}

describe('badge', () => {
  it('is hidden at zero', async () => {
    invoke.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'devtools_errors_summary' ? { tabs: [{ tabId: TAB, total: 0, unseen: 0 }] } : null),
    );
    await boot();
    expect(calls('devtools_errors_summary')).toHaveLength(1);
    expect(badge()).toBeNull();
  });

  it('is hidden while Developer mode is off, and asks nothing', async () => {
    await boot(false);
    expect(calls('devtools_errors_summary')).toHaveLength(0);
    errors.applyErrorSummary({ tabs: [{ tabId: TAB, total: 4, unseen: 4 }] });
    expect(badge()).toBeNull();
  });

  it('shows the unseen count, with the total in its tooltip', async () => {
    await boot();
    expect(badge()!.textContent).toBe('3');
    expect(badge()!.title).toMatch(/3 new errors \(8 in total\)/);
  });

  it('asks for the summary when Developer mode is turned on later', async () => {
    await boot(false);
    dev.applyDevMcpStatus(status(true));
    await settle();
    expect(calls('devtools_errors_summary')).toHaveLength(1);
    expect(badge()!.textContent).toBe('3');
  });

  it('follows devtools:errors and pulses', async () => {
    await boot();
    emit({ tabId: TAB, total: 9, unseen: 4, latest: fx.CONSOLE });
    expect(badge()!.textContent).toBe('4');
    expect(badge()!.dataset.total).toBe('9');
    expect(badge()!.dataset.pulsing).toBe('true');
  });

  it('appears on the first event of a tab that had none', async () => {
    invoke.mockImplementation(() => Promise.resolve({ tabs: [] }));
    await boot();
    expect(badge()).toBeNull();
    emit({ tabId: TAB, total: 1, unseen: 1, latest: fx.CHECKOUT_500 });
    expect(badge()!.textContent).toBe('1');
  });
});

describe('the list', () => {
  it('opens as a dialog, loads the tab, and marks it seen', async () => {
    await boot();
    await openInbox();
    expect(q('[data-error-inbox][role="dialog"]')).not.toBeNull();
    expect(calls('devtools_errors_list')[0][1]).toEqual({ tabId: TAB });
    expect(calls('devtools_errors_mark_seen')[0][1]).toEqual({ tabId: TAB });
    // Seen: the badge stays (to reopen the list) but quiet, with the total.
    expect(badge()!.dataset.unseen).toBe('0');
    expect(badge()!.textContent).toBe('8');
  });

  it('renders each kind with its headline', async () => {
    await boot();
    await openInbox();
    expect(qa('[data-error-group]').map((r) => r.dataset.kind).sort()).toEqual(
      ['console', 'exception', 'http', 'http', 'network', 'rejection', 'resource', 'slow'].sort(),
    );
    expect(row('g-checkout').querySelector('[data-error-title]')!.textContent).toBe('POST /api/checkout → 500');
    expect(row('g-search').querySelector('[data-error-title]')!.textContent).toMatch(/^GET \/api\/search\?q=zapatillas&page=1 · 2\.5 s$/);
    expect(row('g-checkout').querySelector('[data-error-action]')!.textContent).toContain('after a click on «Pagar»');
    expect(row('g-checkout').querySelector('[data-error-count]')!.textContent).toBe('×3');
    expect(row('g-profile').querySelector('[data-error-count]')).toBeNull();
  });

  it('shows the action in Spanish as «tras click en»', async () => {
    setLanguage('es');
    await boot();
    await openInbox();
    expect(row('g-checkout').querySelector('[data-error-action]')!.textContent).toContain('tras click en «Pagar»');
  });

  it('expands a request: method, URL, status, duration, timing, headers, pretty body', async () => {
    await boot();
    await openInbox();
    const toggle = row('g-checkout').querySelector<HTMLButtonElement>('[data-error-toggle]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const r = row('g-checkout');
    expect(r.querySelector('[data-error-request-url]')!.textContent).toBe('https://shop.example.com/api/checkout');
    expect(r.querySelector('[data-error-request-status]')!.textContent).toBe('500');
    expect(r.querySelector('[data-error-request-duration]')!.textContent).toBe('812 ms');
    expect(r.querySelectorAll('[data-error-server-timing] > div:not(:first-child)')).toHaveLength(2);
    const reqHeaders = r.querySelector('[data-error-headers="request"]')!.textContent!;
    expect(reqHeaders).toContain('x-request-id');
    expect(reqHeaders).not.toContain('SECRET');
    expect(reqHeaders).toContain('redacted');
    expect(r.querySelector('[data-error-headers="response"]')!.textContent).not.toContain('SECRET');
    expect(r.querySelector('[data-error-response-body]')!.textContent).toContain('"message": "cart.items[0].sku is null"');
  });

  it('expands a JS error: resolved file:line, snippet with the line marked, collapsible stack', async () => {
    await boot();
    await openInbox();
    row('g-typeerror').querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
    const r = row('g-typeerror');
    expect(r.querySelector('[data-error-source-resolved]')!.textContent).toBe('src/checkout/submitOrder.ts:42:27');
    const hit = r.querySelector<HTMLElement>('[data-snippet-line][data-hit="true"]')!;
    expect(hit.dataset.snippetLine).toBe('42');
    expect(hit.textContent).toContain('const orderId = body.order.id;');
    expect(r.querySelectorAll('[data-snippet-line]')).toHaveLength(5);
    const stack = r.querySelector<HTMLDetailsElement>('details[data-error-stack]')!;
    expect(stack.open).toBe(false);
    expect(stack.textContent).toContain('at submitOrder');
  });

  it('falls back to the raw url:line without a source map', async () => {
    await boot();
    await openInbox();
    row('g-rejection').querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
    expect(row('g-rejection').querySelector('[data-error-source-raw]')!.textContent).toBe(
      'https://shop.example.com/assets/vendor-91ab.js:3:1022',
    );
  });

  it('filters by chip, with a count on each', async () => {
    await boot();
    await openInbox();
    const chip = (f: string) => q<HTMLButtonElement>(`[data-error-filter="${f}"]`)!;
    const count = (f: string) => chip(f).querySelector('[data-error-filter-count]')!.textContent;
    expect(['all', 'console', 'api', 'network', 'slow'].map(count)).toEqual(['8', '3', '2', '2', '1']);
    chip('api').click();
    expect(chip('api').getAttribute('aria-pressed')).toBe('true');
    expect(qa('[data-error-group]').map((r) => r.dataset.group ?? r.getAttribute('data-error-group')).sort()).toEqual(['g-checkout', 'g-profile']);
    chip('slow').click();
    expect(qa('[data-error-group]').map((r) => r.getAttribute('data-error-group'))).toEqual(['g-search']);
    chip('all').click();
    expect(qa('[data-error-group]')).toHaveLength(8);
  });

  it('fetches only what changed with sinceSeq, and merges by id', async () => {
    await boot();
    await openInbox();
    const bumped: ErrorGroup = { ...fx.CHECKOUT_500, seq: 10, count: 4, lastTs: fx.CHECKOUT_500.lastTs + 1000 };
    incremental = { tabId: TAB, groups: [bumped], nextSeq: 11 };
    emit({ tabId: TAB, total: 8, unseen: 1, latest: bumped });
    await settle();
    const lists = calls('devtools_errors_list');
    expect(lists.at(-1)![1]).toEqual({ tabId: TAB, sinceSeq: 9 });
    expect(qa('[data-error-group="g-checkout"]')).toHaveLength(1);
    expect(row('g-checkout').querySelector('[data-error-count]')!.textContent).toBe('×4');
    // The list is open: the new error is marked seen as it comes.
    expect(calls('devtools_errors_mark_seen').length).toBeGreaterThanOrEqual(2);
  });

  it('re-sorts merged groups by seq, most recently changed first', async () => {
    await boot();
    await openInbox();
    expect(qa('[data-error-group]')[0].dataset.errorGroup).toBe('g-typeerror');
    const bumped: ErrorGroup = { ...fx.PROFILE_401, seq: 10, count: 2 };
    incremental = { tabId: TAB, groups: [bumped], nextSeq: 10 };
    emit({ tabId: TAB, total: 8, unseen: 1, latest: bumped });
    await settle();
    expect(errors.errorList(TAB)!.groups.map((g) => g.seq)).toEqual([10, 8, 7, 6, 5, 3, 2, 1]);
    expect(qa('[data-error-group]')[0].dataset.errorGroup).toBe('g-profile');
  });

  it('shows what the backend message adds, and the host of a cross-origin request', async () => {
    await boot();
    await openInbox();
    const sub = (id: string) => row(id).querySelector('[data-error-subtitle]')?.textContent ?? null;
    expect(sub('g-checkout')).toBe('Internal Server Error');
    expect(sub('g-search')).toBeNull();
    expect(sub('g-cors')).toMatch(/^cdn\.payments\.example\.net · CORS/);
    expect(sub('g-resource')).toBeNull();
  });

  it('numbers and marks the snippet from snippetStart', async () => {
    const top: ErrorGroup = {
      ...fx.TYPE_ERROR,
      source: { ...fx.TYPE_ERROR.source!, resolved: { file: 'src/a.ts', line: 3, col: 1, snippet: ['hit()', 'b()', 'c()'], snippetStart: 3 } },
    };
    list = { tabId: TAB, groups: [top], nextSeq: 9 };
    await boot();
    await openInbox();
    row('g-typeerror').querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
    await settle();
    const lines = [...row('g-typeerror').querySelectorAll<HTMLElement>('[data-snippet-line]')];
    expect(lines.map((l) => l.dataset.snippetLine)).toEqual(['3', '4', '5']);
    expect(lines[0].dataset.hit).toBe('true');
    expect(lines[0].textContent).toContain('hit()');
  });

  it('Escape closes and gives focus back to the badge', async () => {
    await boot();
    await openInbox();
    q('[data-error-inbox]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(q('[data-error-inbox]')).toBeNull();
    expect(document.activeElement).toBe(badge());
  });
});

describe('copy and ask', () => {
  it('Copy for AI: action, status and stack, and no cookie or authorization value', async () => {
    await boot();
    await openInbox();
    row('g-checkout').querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
    row('g-checkout').querySelector<HTMLButtonElement>('[data-error-copy]')!.click();
    await settle();
    const text = writeText.mock.calls[0][0];
    expect(text).toContain('after a click on «Pagar»');
    expect(text).toContain('→ 500');
    expect(text).toContain('x-request-id: req_9f2c');
    expect(text).not.toMatch(/SECRET|sk_live|authorization|cookie/i);
    expect(q('[data-error-note="ok"]')!.textContent).toMatch(/Copied/);

    row('g-typeerror').querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
    row('g-typeerror').querySelector<HTMLButtonElement>('[data-error-copy]')!.click();
    await settle();
    expect(writeText.mock.calls[1][0]).toContain('at submitOrder (src/checkout/submitOrder.ts:42:27)');
  });

  it('Copy all copies what the filter shows', async () => {
    await boot();
    await openInbox();
    q<HTMLButtonElement>('[data-error-filter="api"]')!.click();
    q<HTMLButtonElement>('[data-error-copy-all]')!.click();
    await settle();
    const text = writeText.mock.calls[0][0];
    expect(text).toContain('POST /api/checkout → 500');
    expect(text).toContain('GET /api/profile → 401');
    expect(text).not.toContain('TypeError');
    expect(text).not.toMatch(/SECRET/);
  });

  it('Ask AI sends a Spanish prompt with the report to the chat, and closes', async () => {
    setLanguage('es');
    const asked = vi.fn();
    const onAsk = (e: Event) => asked((e as CustomEvent<{ text: string }>).detail.text);
    window.addEventListener('astral:submit-query', onAsk);
    try {
      await boot();
      await openInbox();
      row('g-checkout').querySelector<HTMLButtonElement>('[data-error-toggle]')!.click();
      row('g-checkout').querySelector<HTMLButtonElement>('[data-error-ask]')!.click();
      await settle();
      expect(asked).toHaveBeenCalledTimes(1);
      const text = asked.mock.calls[0][0] as string;
      expect(text.startsWith('¿Por qué falla POST /api/checkout → 500? Aquí está el error:')).toBe(true);
      expect(text).toContain('tras click en «Pagar»');
      expect(text).not.toMatch(/SECRET/);
      expect(q('[data-error-inbox]')).toBeNull();
    } finally {
      window.removeEventListener('astral:submit-query', onAsk);
    }
  });
});

describe('clear', () => {
  it('calls devtools_errors_clear and empties the list', async () => {
    await boot();
    await openInbox();
    q<HTMLButtonElement>('[data-error-clear]')!.click();
    await settle();
    expect(calls('devtools_errors_clear')[0][1]).toEqual({ tabId: TAB });
    expect(qa('[data-error-group]')).toHaveLength(0);
    expect(q('[data-error-empty]')).not.toBeNull();
    // Closed with nothing left: the badge goes away.
    q<HTMLButtonElement>('[data-error-close]')!.click();
    await settle();
    expect(badge()).toBeNull();
  });
});

describe('counts without an event', () => {
  // Rust does not emit devtools:errors for clear or mark-seen: the store must
  // update its own counts.
  it('mark seen drops unseen to 0 and keeps the total', async () => {
    await boot();
    expect(errors.errorCounts(TAB)).toEqual({ total: 8, unseen: 3 });
    await errors.markErrorsSeen(TAB);
    expect(calls('devtools_errors_mark_seen')).toHaveLength(1);
    expect(errors.errorCounts(TAB)).toEqual({ total: 8, unseen: 0 });
    expect(badge()!.dataset.unseen).toBe('0');
    expect(badge()!.textContent).toBe('8');
  });

  it('clear zeroes both counts and empties a loaded list, keeping the cursor', async () => {
    await boot();
    await errors.loadErrors(TAB);
    await errors.clearErrors(TAB);
    expect(calls('devtools_errors_clear')).toHaveLength(1);
    expect(errors.errorCounts(TAB)).toEqual({ total: 0, unseen: 0 });
    expect(errors.errorList(TAB)).toEqual({ groups: [], nextSeq: 9 });
    expect(badge()).toBeNull();
    // The next fetch asks only for what came after the clear.
    await errors.loadErrors(TAB);
    expect(calls('devtools_errors_list').at(-1)![1]).toEqual({ tabId: TAB, sinceSeq: 9 });
    expect(errors.errorList(TAB)!.groups).toHaveLength(0);
  });

  it('a failed clear leaves the counts alone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await boot();
      invoke.mockImplementation(() => Promise.reject('boom'));
      await errors.clearErrors(TAB);
      expect(errors.errorCounts(TAB)).toEqual({ total: 8, unseen: 3 });
    } finally {
      warn.mockRestore();
    }
  });
});

describe('a backend without the Error Inbox', () => {
  it('does not crash, shows nothing, and stops asking', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    invoke.mockImplementation((cmd: string) =>
      cmd.startsWith('devtools_errors_') ? Promise.reject(`command ${cmd} not found`) : Promise.resolve(null),
    );
    try {
      await boot();
      expect(badge()).toBeNull();
      expect(errors.errorsActive()).toBe(false);
      await errors.loadErrors(TAB);
      await errors.markErrorsSeen(TAB);
      expect(calls('devtools_errors_list')).toHaveLength(0);
      expect(calls('devtools_errors_mark_seen')).toHaveLength(0);
    } finally {
      warn.mockRestore();
      info.mockRestore();
    }
  });

  it('is a no-op outside Tauri', async () => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    dev.applyDevMcpStatus(status(true));
    stopBridge = errors.installDevtoolsErrorsBridge();
    mount();
    await settle();
    expect(invoke).not.toHaveBeenCalled();
    expect(badge()).toBeNull();
  });
});
