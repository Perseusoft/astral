// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The mounted streaming surface, rendered for real, with every `invoke` watched.
 *
 * ## Why this file exists
 *
 * `streaming_app_mount` had never mounted anything when this was written —
 * compiled, unit-tested in Rust, zero callers. Its sibling
 * `streaming_app_open` reached exactly that state once and then worked on the
 * first press, which is the argument for pinning the IPC rather than trusting
 * it: everything *around* a never-executed command can be green while the
 * command is reached with the wrong argument name, the wrong frame, or — the
 * dangerous one — the wrong tab id.
 *
 * The wrong tab id is the reason this is a rendered test and not a store test
 * alone. `browser_tab_set_bounds`, `browser_tab_hide`, `browser_tab_close` and
 * `browser_tab_toggle_devtools` each `get_webview` a label derived from the id
 * and return `Ok(())` when the lookup finds nothing. So an id the frontend
 * built itself does not reject, does not log, and does not fail — it leaves a
 * native player painted over the canvas that ignores every command for the rest
 * of the session. The only assertion that catches it is the one on the object
 * that actually crossed the boundary, from the component the user is looking
 * at.
 *
 * ## What it does not prove
 *
 * That a player appears. There is no WebKit here, no window system, and no
 * account to sign in with. It proves the component asks Rust to mount the right
 * service at the frame it measured, and that every later command carries the
 * string Rust answered with.
 *
 * ## Why it is a `client-spec`
 *
 * It needs Solid's client build and Solid's JSX transform, which only
 * `apps/desktop/vitest.solid.config.ts` provides:
 *
 * ```
 * npx vitest run --config apps/desktop/vitest.solid.config.ts
 * ```
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { StreamingPanelBody } = await import('./StreamingPanelBody');
const { streamingStore } = await import('../../store/streaming');
const { dataStore } = await import('../../store/data');
const { setLanguage } = await import('../../store/language');

/**
 * The frame every element reports.
 *
 * jsdom has no layout, so `getBoundingClientRect` is all zeros and the
 * surface's own "fully outside the canvas" rule would hide it before it ever
 * mounted. One rect for everything also makes the placeholder exactly
 * coincident with the canvas, which is the un-clipped case — the clipping
 * arithmetic itself is `BrowserPanelBody`'s and is not what this file is about.
 */
const RECT = { x: 0, y: 48, left: 0, top: 48, right: 1280, bottom: 800, width: 1280, height: 752 };

/** Rust's answer, deliberately not the guessable `streaming-app-netflix`. */
const RUST_TAB_ID = 'streaming-app-netflix';
const SURPRISING_TAB_ID = 'streaming-app-netflix-spelled-by-rust';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let originalRaf: typeof requestAnimationFrame;

function mockMount(tabId: string): void {
  invoke.mockImplementation((command: string) => {
    if (command === 'streaming_app_mount') return Promise.resolve(tabId);
    return Promise.resolve(null);
  });
}

const callsTo = (command: string): unknown[][] =>
  invoke.mock.calls.filter((call) => String(call[0]) === command);

beforeEach(() => {
  invoke.mockReset();
  streamingStore.resetForTests();
  dataStore.clear();

  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return { ...RECT, toJSON: () => RECT } as unknown as DOMRect;
  };
  // jsdom has no ResizeObserver. The surface observes the placeholder and also
  // syncs on a rAF after mount, so a no-op observer is enough to let it run.
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  // Synchronous rAF, so one `await settle()` covers the whole chain the surface
  // schedules instead of racing a 16ms timer.
  originalRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  }) as typeof requestAnimationFrame;

  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  globalThis.requestAnimationFrame = originalRaf;
  setLanguage('en');
});

function mount(serviceId = 'netflix', serviceName = 'Netflix', panelId = 'panel-1'): void {
  dispose = render(
    () => (
      <StreamingPanelBody
        panelId={panelId}
        serviceId={serviceId}
        serviceName={serviceName}
        minimized={false}
        onResizeStart={() => {}}
      />
    ),
    host,
  );
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('mounting the service', () => {
  /**
   * The argument names, measured through the real component.
   *
   * `#[tauri::command]` renames `service_id` to `serviceId`, and the wrong
   * spelling is a runtime missing-argument error that neither `tsc` nor a
   * static grep of a helper can catch.
   */
  it('sends streaming_app_mount with serviceId and the frame it measured', async () => {
    mockMount(RUST_TAB_ID);
    mount();
    await settle();

    const call = callsTo('streaming_app_mount')[0];
    expect(call, 'the surface invoked nothing at all').toBeDefined();
    expect(call![1]).toEqual({ serviceId: 'netflix', x: 0, y: 48, w: 1280, h: 752 });
    expect(Object.keys(call![1] as object).sort()).toEqual(['h', 'serviceId', 'w', 'x', 'y']);
    expect(call![1]).not.toHaveProperty('service_id');
    // An id, never a URL. Rust owns the table of eight for that reason.
    expect(JSON.stringify(call![1])).not.toContain('http');
  });

  it('keeps the surface hidden when the panel is minimized while the mount is in flight', async () => {
    const { createSignal } = await import('solid-js');
    let resolveMount: (id: string) => void = () => {};
    invoke.mockImplementation((command: string) => {
      if (command === 'streaming_app_mount') return new Promise((r) => { resolveMount = r; });
      return Promise.resolve(null);
    });
    const [minimized, setMinimized] = createSignal(false);
    dispose = render(
      () => (
        <StreamingPanelBody
          panelId="panel-1"
          serviceId="netflix"
          serviceName="Netflix"
          minimized={minimized()}
          onResizeStart={() => {}}
        />
      ),
      host,
    );
    await settle();
    expect(callsTo('streaming_app_mount')).toHaveLength(1);

    setMinimized(true);
    await settle();
    resolveMount(RUST_TAB_ID);
    await settle();

    // The last thing sent for the surface is a hide, not a placement.
    const surface = invoke.mock.calls.map((c) => String(c[0])).filter((c) => c === 'browser_tab_hide' || c === 'browser_tab_set_bounds');
    expect(surface.at(-1)).toBe('browser_tab_hide');
    expect(callsTo('browser_tab_hide').at(-1)?.[1]).toEqual({ tabId: RUST_TAB_ID });
  });

  it('mounts once, not once per effect that fires', async () => {
    mockMount(RUST_TAB_ID);
    mount();
    await settle();
    expect(callsTo('streaming_app_mount')).toHaveLength(1);
  });

  /**
   * **The load-bearing assertion of this file.**
   *
   * Every later command must carry the string Rust answered with. A derived id
   * would pass a test that used the guessable spelling, so the id Rust returns
   * here is deliberately *not* guessable — if the component rebuilt it, the
   * bounds call below would carry the other string.
   */
  it('drives the surface with the tab id Rust returned, not one it built', async () => {
    mockMount(SURPRISING_TAB_ID);
    mount();
    await settle();

    expect(streamingStore.tabId('panel-1')).toBe(SURPRISING_TAB_ID);

    await streamingStore.setBounds('panel-1', { x: 5, y: 6, w: 7, h: 8 });
    const bounds = callsTo('browser_tab_set_bounds').at(-1);
    expect(bounds, 'no bounds command was ever sent').toBeDefined();
    expect(bounds![1]).toEqual({ tabId: SURPRISING_TAB_ID, x: 5, y: 6, w: 7, h: 8 });
    expect(JSON.stringify(bounds![1])).not.toContain('panel-1');
  });

  /**
   * The two commands Rust refuses on a mounted id both take a URL from
   * TypeScript, and routing around the refusal is exactly what must not happen.
   */
  it('never sends browser_tab_open or browser_tab_navigate', async () => {
    mockMount(RUST_TAB_ID);
    mount();
    await settle();

    const commands = invoke.mock.calls.map((call) => String(call[0]));
    expect(commands).not.toContain('browser_tab_open');
    expect(commands).not.toContain('browser_tab_navigate');
  });

  /**
   * And it waits for no event and reads nothing, because Rust emits nothing
   * for this surface and there is no catalog, session or registry behind it.
   *
   * `browser_tab_set_bounds` is allowed: the effects that watch every panel's
   * geometry re-sync once the mount has landed, which is the repositioning path
   * and is the whole reason the command is idempotent.
   */
  it('asks Rust for nothing but the mount and the frame', async () => {
    mockMount(RUST_TAB_ID);
    mount();
    await settle();
    expect(new Set(invoke.mock.calls.map((c) => String(c[0])))).toEqual(
      new Set(['streaming_app_mount', 'browser_tab_set_bounds']),
    );
  });
});

describe('the chrome, and what it refuses to be', () => {
  it('shows the service name and no address bar', async () => {
    mockMount(RUST_TAB_ID);
    mount('crunchyroll', 'Crunchyroll');
    await settle();

    expect(host.textContent ?? '').toContain('Crunchyroll');
    expect(host.querySelectorAll('input')).toHaveLength(0);
    const labels = [...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
    for (const furniture of ['Back', 'Forward', 'Reload']) {
      expect(labels, `the surface grew a ${furniture} button`).not.toContain(furniture);
    }
  });

  /**
   * The gesture that answers "it has to feel like an app": one labelled button,
   * not an icon, and a way back from it.
   */
  it('offers filling Astral in English, in words', async () => {
    mockMount(RUST_TAB_ID);
    mount();
    await settle();

    const labels = [...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
    expect(labels).toContain('Fill Astral');
  });

  it('offers it in Spanish too, which is the language the user reads', async () => {
    setLanguage('es');
    mockMount(RUST_TAB_ID);
    mount();
    await settle();

    const labels = [...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
    expect(labels).toContain('Llenar Astral');
  });

  /**
   * Pressing it gives the service the whole content area, and the same button
   * becomes the way back — labelled, so the user is never trapped in a surface
   * with no visible exit.
   */
  it('fills the canvas on press and offers the way back', async () => {
    mockMount(RUST_TAB_ID);
    const panelId = dataStore.spawnStreamingPanel('netflix', 'Netflix');
    // Spawned filling the canvas already, so shrink first to have something to
    // fill from — which also exercises the way back.
    mount('netflix', 'Netflix', panelId);
    await settle();

    const press = (label: string): void => {
      const button = [...host.querySelectorAll('button')].find(
        (b) => (b.textContent ?? '').trim() === label,
      );
      expect(button, `no button labelled "${label}"`).toBeDefined();
      (button as HTMLButtonElement).click();
    };

    // It opened filled, so the offer is to shrink.
    press('Shrink to panel');
    await settle();
    const shrunk = dataStore.panels.find((p) => p.id === panelId)!;
    expect(shrunk.width).toBeLessThan(2000);
    expect([...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim())).toContain(
      'Fill Astral',
    );

    press('Fill Astral');
    await settle();
    const filled = dataStore.panels.find((p) => p.id === panelId)!;
    expect(filled.x).toBe(0);
    expect(filled.y).toBe(0);
    expect(filled.width).toBeGreaterThanOrEqual(shrunk.width);
    expect([...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim())).toContain(
      'Shrink to panel',
    );
  });
});

/**
 * The one `browser_tab_*` command this surface can use, and the only instrument
 * on this side for the failure it actually produced.
 *
 * `toggleDevtools` sat in `store/streaming.ts`, correctly wired to the
 * Rust-returned tab id, with **no caller anywhere in the UI** — the sixteenth
 * logged instance of this repository's "built, tested, unreachable" defect, in
 * code merged hours earlier. It was found while a service mounted clean (four
 * knobs true, no refusal) and painted a black video layer, which is exactly the
 * question only the embedded page's console can answer.
 */
describe('the header mark', () => {
  /**
   * The mounted surface and the ⌘J row draw the same tile, from `BrandMark`.
   * Here: the header's tile is there, for the service this surface mounted,
   * and carries that service's artwork.
   */
  it('draws the mounted service\'s brand tile, with its artwork', async () => {
    mockMount('streaming-app-youtube');
    mount('youtube', 'YouTube');
    await settle();
    const tile = host.querySelector('[data-brand-mark="youtube"]');
    expect(tile, 'the header has no brand tile for the mounted service').not.toBeNull();
    expect(tile!.querySelector('svg path')?.getAttribute('d')).toBeTruthy();
  });

  it('draws the letter for a service with no artwork', async () => {
    mockMount('streaming-app-disney-plus');
    mount('disney-plus', 'Disney+');
    await settle();
    const tile = host.querySelector('[data-brand-mark="disney-plus"]');
    expect(tile).not.toBeNull();
    expect(tile!.querySelector('svg')).toBeNull();
    expect(tile!.textContent).toBe('D');
  });
});

describe("reaching the webview's own console", () => {
  const devtoolsButton = (): HTMLButtonElement | undefined =>
    [...host.querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? '') === 'DevTools',
    ) as HTMLButtonElement | undefined;

  it('offers a labelled devtools control in the header', async () => {
    mockMount(RUST_TAB_ID);
    mount();
    await settle();

    const button = devtoolsButton();
    expect(button, 'the surface has no devtools control at all').toBeDefined();
    expect(button!.disabled, 'mounted, and still disabled').toBe(false);
    // Icon-only: the header keeps exactly one control that speaks in words.
    expect((button!.textContent ?? '').trim()).toBe('');
    expect(button!.getAttribute('title') ?? '').toContain('developer tools');
  });

  it('labels it in Spanish too, which is the language the user reads', async () => {
    setLanguage('es');
    mockMount(RUST_TAB_ID);
    mount();
    await settle();

    const button = devtoolsButton();
    expect(button, 'no devtools control in Spanish').toBeDefined();
    expect(button!.getAttribute('title') ?? '').toContain('herramientas de desarrollo');
  });

  /**
   * **The load-bearing assertion.**
   *
   * Rust answers with a deliberately unguessable id, so a press that derived
   * `streaming-app-netflix` — or passed the panel id, which is the mistake
   * `browser_tab_toggle_devtools` accepts with `Ok(())` and no log line — fails
   * here instead of opening nothing in silence.
   */
  it('toggles devtools with the tab id Rust returned, not one it built', async () => {
    mockMount(SURPRISING_TAB_ID);
    mount();
    await settle();

    devtoolsButton()!.click();
    await settle();

    const call = callsTo('browser_tab_toggle_devtools').at(-1);
    expect(call, 'the press reached no command').toBeDefined();
    expect(call![1]).toEqual({ tabId: SURPRISING_TAB_ID });
    expect(JSON.stringify(call![1])).not.toContain('panel-1');
    expect(call![1]).not.toHaveProperty('tab_id');
  });

  /**
   * Before Rust has answered there is no id, and the store's toggle is a no-op
   * while that is true. A control that is pressable and silently does nothing is
   * the defect this button was added to stop repeating, so it is disabled until
   * there is something to address.
   */
  it('is disabled, and sends nothing, while no mount has landed', async () => {
    invoke.mockImplementation((command: string) => {
      // Never resolves: the mount is in flight for the whole test.
      if (command === 'streaming_app_mount') return new Promise(() => {});
      return Promise.resolve(null);
    });
    mount();
    await settle();

    const button = devtoolsButton();
    expect(button, 'no devtools control before the mount landed').toBeDefined();
    expect(button!.disabled, 'pressable with no tab id to address').toBe(true);

    button!.click();
    await settle();
    expect(callsTo('browser_tab_toggle_devtools')).toHaveLength(0);
  });
});

describe('when Rust says no', () => {
  /**
   * The refusal is a bare string — Tauri rejects an `Err(String)` as one — and
   * it is already written for a human. Shown where the player would have been,
   * because a blank rectangle is the same defect as never wiring the button.
   */
  it('renders the refusal and holds no tab id', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'streaming_app_mount') {
        return Promise.reject('could not mount the Netflix surface: no webview');
      }
      return Promise.resolve(null);
    });
    mount();
    await settle();

    expect(host.textContent ?? '').toContain('could not mount the Netflix surface: no webview');
    expect(host.textContent ?? '').toContain('Netflix');
    expect(streamingStore.tabId('panel-1')).toBeNull();
  });

  /** And nothing is then addressed, because there is nothing to address. */
  it('sends no follow-up command after a failed mount', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'streaming_app_mount') return Promise.reject('no');
      return Promise.resolve(null);
    });
    mount();
    await settle();
    invoke.mockClear();

    await streamingStore.setBounds('panel-1', { x: 1, y: 1, w: 1, h: 1 });
    await streamingStore.hide('panel-1');
    expect(invoke.mock.calls).toHaveLength(0);
  });
});
