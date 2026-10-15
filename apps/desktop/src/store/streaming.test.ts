/**
 * The mounted streaming surface's one dangerous mistake, asserted.
 *
 * ## Why these tests and not others
 *
 * Almost everything about `streaming_app_mount` fails loudly. An unknown
 * service id comes back as a named refusal; a webview the window system will
 * not attach comes back as a sentence. One thing does not: the tab id.
 *
 * `browser_tab_hide`, `browser_tab_set_bounds`, `browser_tab_close` and
 * `browser_tab_toggle_devtools` each derive a webview label from the tab id,
 * call `get_webview`, and return `Ok(())` when the lookup finds **nothing**
 * (`commands/browser.rs:558-651`). So an id the frontend invented rather than
 * received does not produce an error, a rejected promise or a log line. It
 * produces a native player painted over the canvas that ignores every hide,
 * resize and close aimed at it, for the rest of the session, in silence. The
 * only way out is quitting Astral.
 *
 * The id is also *guessable* — it is `streaming-app-<serviceId>` — which is
 * precisely what makes the mistake attractive and what makes a test necessary:
 * a derived id would work, right up until Rust changed the spelling, and then
 * it would fail in the one way nothing reports.
 *
 * So: every command must carry **the string Rust answered with**, and nothing
 * must be sent while there is no such string. Those are the assertions below.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { streamingStore } = await import('./streaming');

/** A frame, in the shape the surface measures one. */
const BOUNDS = { x: 0, y: 48, w: 1280, h: 752 };

/**
 * Rust's answer. Deliberately **not** `streaming-app-netflix`: a test that used
 * the guessable spelling would pass for an implementation that derived it, which
 * is the implementation these tests exist to forbid.
 */
const RUST_TAB_ID = 'streaming-app-netflix-as-rust-spelled-it';

function mockMount(tabId: string = RUST_TAB_ID): void {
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
});

describe('mounting a service', () => {
  it('sends streaming_app_mount with serviceId and the frame, and no URL', async () => {
    mockMount();
    await streamingStore.mount('panel-1', 'netflix', BOUNDS);

    const call = callsTo('streaming_app_mount')[0];
    expect(call, 'nothing was invoked').toBeDefined();
    // `#[tauri::command]` renames arguments to camelCase, so the snake_case
    // spelling arrives as a runtime missing-argument error that `tsc` cannot
    // see. Pinned as the exact object that crossed the boundary.
    expect(call![1]).toEqual({ serviceId: 'netflix', x: 0, y: 48, w: 1280, h: 752 });
    expect(Object.keys(call![1] as object).sort()).toEqual(['h', 'serviceId', 'w', 'x', 'y']);
    expect(call![1]).not.toHaveProperty('service_id');
    // An id, never a URL: Rust owns the table of eight for that reason.
    expect(JSON.stringify(call![1])).not.toContain('http');
  });

  it('keeps the tab id Rust answered with, and does not derive one', async () => {
    mockMount();
    await streamingStore.mount('panel-1', 'netflix', BOUNDS);

    expect(streamingStore.tabId('panel-1')).toBe(RUST_TAB_ID);
    // The guessable spelling, which a derived implementation would have
    // produced and which would address a webview that does not exist.
    expect(streamingStore.tabId('panel-1')).not.toBe('streaming-app-netflix');
    expect(streamingStore.tabId('panel-1')).not.toBe('panel-1');
  });

  /**
   * The command is idempotent and the frontend calls it from a
   * `ResizeObserver`, which is exactly the thing that fires twice in one frame.
   * Rust checks `get_webview` and *then* builds, so two calls that both pass the
   * check before either builds would both reach `add_child` on one label.
   */
  it('builds once when two mounts race, and repositions instead', async () => {
    mockMount();
    await Promise.all([
      streamingStore.mount('panel-1', 'netflix', BOUNDS),
      streamingStore.mount('panel-1', 'netflix', { ...BOUNDS, w: 900 }),
    ]);

    expect(callsTo('streaming_app_mount')).toHaveLength(1);
    // The second call's frame was not dropped — it arrived as a reposition on
    // the id the first call came back with.
    const bounds = callsTo('browser_tab_set_bounds');
    expect(bounds).toHaveLength(1);
    expect(bounds[0]![1]).toEqual({ tabId: RUST_TAB_ID, x: 0, y: 48, w: 900, h: 752 });
  });

  /** A later mount of an already-mounted panel never re-navigates it. */
  it('turns a second mount into a reposition, never a second mount', async () => {
    mockMount();
    await streamingStore.mount('panel-1', 'netflix', BOUNDS);
    invoke.mockClear();
    mockMount();

    await streamingStore.mount('panel-1', 'netflix', { ...BOUNDS, h: 400 });

    expect(callsTo('streaming_app_mount')).toHaveLength(0);
    expect(callsTo('browser_tab_set_bounds')[0]![1]).toEqual({
      tabId: RUST_TAB_ID,
      x: 0,
      y: 48,
      w: 1280,
      h: 400,
    });
  });
});

describe('every later command carries the id Rust issued', () => {
  it('hides, resizes, closes and toggles devtools with that exact string', async () => {
    mockMount();
    await streamingStore.mount('panel-1', 'netflix', BOUNDS);
    invoke.mockClear();
    mockMount();

    await streamingStore.setBounds('panel-1', { x: 10, y: 20, w: 300, h: 200 });
    await streamingStore.hide('panel-1');
    await streamingStore.toggleDevtools('panel-1');
    await streamingStore.close('panel-1');

    expect(callsTo('browser_tab_set_bounds')[0]![1]).toMatchObject({ tabId: RUST_TAB_ID });
    expect(callsTo('browser_tab_hide')[0]![1]).toEqual({ tabId: RUST_TAB_ID });
    expect(callsTo('browser_tab_toggle_devtools')[0]![1]).toEqual({ tabId: RUST_TAB_ID });
    expect(callsTo('browser_tab_close')[0]![1]).toEqual({ tabId: RUST_TAB_ID });

    // And nothing anywhere used the panel id, which is what a copy of
    // `store/browser.ts` would have done.
    for (const call of invoke.mock.calls) {
      expect(JSON.stringify(call[1] ?? {}), `${String(call[0])} sent the panel id`).not.toContain(
        'panel-1',
      );
    }
  });

  /**
   * The two commands Rust refuses on a mounted id, and the reason not to call
   * them is not that they fail — it is that they take a **URL from
   * TypeScript**, which is the capability `serviceId`-only exists to remove.
   * `browser_tab_open` would additionally *create* a policy-less webview on the
   * surface's own label.
   */
  it('never reaches for browser_tab_open or browser_tab_navigate', async () => {
    mockMount();
    await streamingStore.mount('panel-1', 'netflix', BOUNDS);
    await streamingStore.setBounds('panel-1', BOUNDS);
    await streamingStore.hide('panel-1');
    await streamingStore.close('panel-1');

    const commands = invoke.mock.calls.map((call) => String(call[0]));
    expect(commands).not.toContain('browser_tab_open');
    expect(commands).not.toContain('browser_tab_navigate');
  });
});

describe('before there is an id, and when there never will be one', () => {
  /**
   * The whole point of `tabId: null`. "I have no id yet" and "the id is the
   * panel id" are different facts and the second one is a guess — so the
   * commands that need an id send nothing at all rather than send a guess.
   */
  it('sends nothing when asked to hide or resize an unmounted panel', async () => {
    await streamingStore.setBounds('panel-1', BOUNDS);
    await streamingStore.hide('panel-1');
    await streamingStore.toggleDevtools('panel-1');

    expect(invoke.mock.calls).toHaveLength(0);
    expect(streamingStore.tabId('panel-1')).toBeNull();
  });

  /** Closing something that never mounted is a no-op, not a command. */
  it('closes an unmounted panel without inventing an id', async () => {
    await streamingStore.close('panel-1');
    expect(invoke.mock.calls).toHaveLength(0);
  });

  /**
   * Rust's refusal is a bare string — Tauri rejects an `Err(String)` as one,
   * not as an `Error` — and it is already written for a human. It is kept so
   * the surface can show it where the player would have been.
   */
  it('keeps the refusal sentence verbatim and holds no id', async () => {
    invoke.mockImplementation((command: string) => {
      if (command === 'streaming_app_mount') {
        return Promise.reject('unknown streaming service: netflixx. The ids Rust knows are: …');
      }
      return Promise.resolve(null);
    });

    await streamingStore.mount('panel-1', 'netflixx', BOUNDS);

    expect(streamingStore.error('panel-1')).toBe(
      'unknown streaming service: netflixx. The ids Rust knows are: …',
    );
    expect(streamingStore.tabId('panel-1')).toBeNull();

    // And a later resize is still silent, because a failed mount leaves nothing
    // addressable. A panel id sent here is the silent-failure bug.
    invoke.mockClear();
    await streamingStore.setBounds('panel-1', BOUNDS);
    expect(invoke.mock.calls).toHaveLength(0);
  });

  /** A closed surface forgets its id rather than keeping a stale one. */
  it('forgets the id on close, so a re-mount asks Rust again', async () => {
    mockMount();
    await streamingStore.mount('panel-1', 'netflix', BOUNDS);
    await streamingStore.close('panel-1');
    expect(streamingStore.tabId('panel-1')).toBeNull();
    expect(streamingStore.get('panel-1')).toBeUndefined();

    invoke.mockClear();
    mockMount('a-different-id-the-second-time');
    await streamingStore.mount('panel-1', 'netflix', BOUNDS);
    expect(callsTo('streaming_app_mount')).toHaveLength(1);
    expect(streamingStore.tabId('panel-1')).toBe('a-different-id-the-second-time');
  });
});
