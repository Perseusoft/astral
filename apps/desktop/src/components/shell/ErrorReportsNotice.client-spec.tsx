// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The error report notice (#94, #110), rendered for real with the IPC mocked.
 *
 * #110: in 0.2.8 the notice was drawn but no button responded. The input row
 * (`.astral-input-row`, z-index 1002, 80px tall, full width, transparent) sat
 * above the notice (z-index 1000, 16px from the bottom) in the root stacking
 * context, so every click on the buttons landed on the row. jsdom does no
 * layout or hit-testing, so the stacking is asserted on the notice's own style
 * against the shared layer table; the handlers are asserted by clicking.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  }),
}));

const { default: ErrorReportsNotice } = await import('./ErrorReportsNotice');
const store = await import('../../store/error-reports');
const { nativeOcclusion, watchNativeOccluders } = await import('../../store/native-occlusion');
const { setLanguage } = await import('../../store/language');
const { LAYER, NOTICE_CORNER_BOTTOM_PX } = await import('../../lib/layers');

const REPORT = { id: 'aaaa-1111', kind: 'abnormal_exit', occurredAt: '2026-11-22T10:00:00Z', summary: 'the previous session ended without a clean exit' };

let pending: (typeof REPORT)[] = [];
let dispose: (() => void) | undefined;
let unwatch: (() => void) | undefined;

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const notice = () => document.querySelector<HTMLElement>('[data-testid="error-reports-notice"]');
const button = (label: string) => [...(notice()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

beforeEach(async () => {
  setLanguage('en');
  pending = [REPORT];
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string, args?: { ids?: string[] }) => {
    switch (cmd) {
      case 'error_reports_list':
        return pending;
      case 'error_reports_get_consent':
        return 'ask';
      case 'error_reports_dismiss':
        pending = pending.filter((r) => !args?.ids?.includes(r.id));
        return args?.ids?.length ?? 0;
      case 'error_reports_send':
        pending = pending.filter((r) => !args?.ids?.includes(r.id));
        return { sent: args?.ids?.length ?? 0, failed: 0, remaining: pending.length, error: null };
      case 'error_reports_set_consent':
        return null;
      case 'error_reports_view':
        return '{\n  "kind": "abnormal_exit"\n}';
      default:
        return null;
    }
  });
  handlers.clear();
  store.showNoticeAgain();
  store.closeReportView();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  unwatch = store.startErrorReportsWatch();
  await settle();
  dispose = render(() => <ErrorReportsNotice />, document.body.appendChild(document.createElement('div')));
  await settle();
});

afterEach(() => {
  dispose?.();
  unwatch?.();
  dispose = undefined;
  unwatch = undefined;
  document.body.innerHTML = '';
});

describe('ErrorReportsNotice', () => {
  it('shows one waiting report with its four buttons', () => {
    expect(notice()).not.toBeNull();
    expect(notice()?.textContent).toContain('Something went wrong earlier (1)');
    for (const label of ['Send', 'Always send', "Don't send", 'View']) expect(button(label), label).toBeDefined();
  });

  it('stacks above the input row and sits clear of it, so its buttons receive clicks (#110)', () => {
    const host = notice()!.closest<HTMLElement>('[data-notice-corner]')!;
    expect(Number(host.style.zIndex)).toBeGreaterThan(LAYER.inputRow);
    expect(Number(host.style.zIndex)).toBeLessThan(LAYER.modal);
    expect(host.style.position).toBe('fixed');
    expect(host.style.left).toBe('16px');
    expect(host.style.right).toBe('');
    expect(host.style.bottom).toBe(`${NOTICE_CORNER_BOTTOM_PX}px`);
  });

  it("Don't send deletes the report on screen and hides the notice", async () => {
    button("Don't send")!.click();
    await settle();
    expect(calls('error_reports_dismiss')).toEqual([['error_reports_dismiss', { ids: ['aaaa-1111'] }]]);
    expect(notice()).toBeNull();
  });

  it("Don't send keeps the notice and shows the failure inline when the command fails", async () => {
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'error_reports_dismiss') throw new Error('disk full');
      return base(cmd, args);
    });
    button("Don't send")!.click();
    await settle();
    expect(notice()).not.toBeNull();
    expect(notice()?.textContent).toContain('Could not delete the report: Error: disk full');
  });

  it('Send posts exactly the report on screen and hides the notice', async () => {
    button('Send')!.click();
    await settle();
    expect(calls('error_reports_send')).toEqual([['error_reports_send', { ids: ['aaaa-1111'], note: null }]]);
    expect(calls('error_reports_set_consent')).toHaveLength(0);
    expect(notice()).toBeNull();
  });

  it('Always send switches the choice to auto, then sends', async () => {
    button('Always send')!.click();
    await settle();
    expect(calls('error_reports_set_consent')).toEqual([['error_reports_set_consent', { consent: 'auto' }]]);
    expect(calls('error_reports_send')).toHaveLength(1);
    expect(notice()).toBeNull();
  });

  it('View opens the exact JSON in a viewer stacked above the input row', async () => {
    button('View')!.click();
    await settle();
    expect(calls('error_reports_view')).toEqual([['error_reports_view', { id: 'aaaa-1111' }]]);
    const viewer = document.querySelector<HTMLElement>('[aria-label="Exactly what would be sent"]');
    expect(viewer?.textContent).toContain('"kind": "abnormal_exit"');
    expect(Number(viewer!.style.zIndex)).toBeGreaterThan(LAYER.inputRow);
    expect(viewer!.style.left).toBe('16px');
    expect(viewer!.style.bottom).toBe(`${NOTICE_CORNER_BOTTOM_PX}px`);
  });

  it('Copy writes the exact JSON of the report on screen and flashes Copied', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    button('View')!.click();
    await settle();
    const viewer = document.querySelector<HTMLElement>('[data-testid="error-report-viewer"]')!;
    const copy = viewer.querySelector<HTMLButtonElement>('[data-testid="error-report-copy"]')!;
    expect(copy.getAttribute('aria-label')).toBe('Copy this report as JSON');
    expect(copy.textContent?.trim()).toBe('Copy');
    copy.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith('{\n  "kind": "abnormal_exit"\n}');
    expect(copy.textContent?.trim()).toBe('Copied');
  });

  it('marks the viewer data-native-shell so live pages are masked off it, with no blocker', async () => {
    button('View')!.click();
    await settle();
    const viewer = document.querySelector<HTMLElement>('[data-testid="error-report-viewer"]')!;
    expect(viewer.hasAttribute('data-native-shell')).toBe(true);
  });

  it('is tracked as a native-webview occluder although the card itself is not position: fixed', async () => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.getAttribute('role') === 'dialog') {
        const r = { x: 16, y: 300, left: 16, top: 300, width: 360, height: 120, right: 376, bottom: 420 };
        return { ...r, toJSON: () => r } as DOMRect;
      }
      return original.call(this);
    };
    nativeOcclusion.resetForTests();
    const stop = watchNativeOccluders(document.body);
    try {
      await settle();
      expect(nativeOcclusion.popupRects()).toEqual([{ x: 16, y: 300, w: 360, h: 120 }]);
    } finally {
      stop();
      Element.prototype.getBoundingClientRect = original;
    }
  });

  it('comes back when Rust announces a new report after a dismissal', async () => {
    button("Don't send")!.click();
    await settle();
    expect(notice()).toBeNull();
    pending = [{ ...REPORT, id: 'bbbb-2222' }];
    handlers.get(store.EVENT_PENDING)?.({ payload: { count: 1 } });
    await settle();
    expect(notice()).not.toBeNull();
  });
});
