// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Every button in the browser panel toolbar carries a tooltip, and the toolbar
 * asks for it above the buttons: the page's native webview starts right under
 * the bar and paints over the DOM, so a bubble below would be hidden.
 * Run with: npx vitest run --config apps/desktop/vitest.solid.config.ts
 * Not proven here: that a real WKWebView/WebView2 hides a bubble below the bar.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }));

const { BrowserPanelBody } = await import('./BrowserPanelBody');
const { dataStore } = await import('../../store/data');
const { TooltipLayer } = await import('@astral/astral-ui');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === 'adblock_status') return { enabled: true, supported: true, lists: [], ready: true };
    if (cmd === 'adblock_site_state') return { host: 'example.test', enabled: true, setBy: 'global', exempt: false };
    return null;
  });
  dataStore.clear();
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

async function mount(): Promise<HTMLElement> {
  const id = dataStore.spawnBrowserPanel('https://example.test/');
  dispose = render(
    () => (
      <>
        <TooltipLayer delayMs={0} />
        <BrowserPanelBody panelId={id} initialUrl="https://example.test/" minimized={false} onResizeStart={() => {}} />
      </>
    ),
    host,
  );
  const bar = document.querySelector<HTMLElement>('[data-browser-toolbar]');
  await new Promise((r) => setTimeout(r, 20)); // the shield waits for adblock_site_state
  if (!bar) throw new Error('toolbar not rendered');
  return bar;
}

describe('BrowserPanelBody toolbar tooltips', () => {
  it('asks for tooltips above the buttons', async () => {
    expect((await mount()).getAttribute('data-tip-side')).toBe('above');
  });

  it('gives every toolbar button a tooltip and an accessible name', async () => {
    const bar = await mount();
    const buttons = [...bar.querySelectorAll('button')];
    // back, forward, reload, shield, star, key or devtools: at least the nav trio plus the shield and star.
    expect(buttons.length).toBeGreaterThanOrEqual(5);
    for (const b of buttons) {
      const tip = b.getAttribute('title') ?? b.getAttribute('data-astral-tip') ?? '';
      expect(tip.trim(), b.outerHTML.slice(0, 120)).not.toBe('');
      expect((b.getAttribute('aria-label') ?? '').trim(), b.outerHTML.slice(0, 120)).not.toBe('');
    }
  });

  it('draws the shield, star and DevTools tooltips on hover, above the button', async () => {
    const bar = await mount();
    const names = ['[data-adblock-shield]', '[data-bookmark-star]', '[data-devtools-button]'];
    for (const sel of names) {
      const btn = bar.querySelector<HTMLElement>(sel);
      expect(btn, sel).not.toBeNull();
      btn!.getBoundingClientRect = () =>
        ({ x: 300, y: 400, left: 300, top: 400, width: 26, height: 26, right: 326, bottom: 426, toJSON: () => ({}) }) as DOMRect;
      const expected = btn!.getAttribute('title') ?? btn!.getAttribute('data-astral-tip');
      // jsdom has no PointerEvent: a plain event carrying the one field the layer reads.
      const over = new Event('pointerover', { bubbles: true });
      Object.defineProperty(over, 'pointerType', { value: 'mouse' });
      btn!.dispatchEvent(over);
      await new Promise((r) => setTimeout(r, 60));
      const bubble = document.querySelector<HTMLElement>('[data-astral-tooltip]');
      expect(bubble?.textContent, sel).toBe(expected);
      // Above the button: the 26px button is at y=400, so a bubble below would start at 434.
      expect(Number.parseFloat(bubble!.style.top), sel).toBeLessThan(400);
      btn!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    }
  });
});
