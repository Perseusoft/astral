/**
 * The mounted streaming surfaces — and the one copy of every tab id Rust issued.
 *
 * ## Why this is not `store/browser.ts`
 *
 * A browser panel's tab id *is* its panel id: `browser_tab_open` takes the id
 * from TypeScript, so the frontend already knows it before the webview exists
 * and `browserStore` can pass `panelId` straight through to every command.
 *
 * A mounted streaming service is the other way round. `streaming_app_mount`
 * takes a **service id** and *answers* with the tab id
 * (`commands/streaming_app.rs`), because Rust owns the spelling of that id the
 * same way it owns the URL. So there is a value that only exists after a
 * successful mount, that must be kept, and that must never be re-derived — and
 * keeping it is this module's whole job.
 *
 * ## The failure mode that makes "never re-derive" a rule and not a preference
 *
 * `browser_tab_hide`, `browser_tab_set_bounds`, `browser_tab_close` and
 * `browser_tab_toggle_devtools` all derive a webview label from the tab id,
 * call `get_webview`, and return `Ok(())` when the lookup finds **nothing**
 * (`commands/browser.rs:558-651`). There is no error and no log line. So an id
 * this layer invented rather than received does not fail: it produces a native
 * player painted over the canvas that ignores every hide, every resize and
 * every close, forever, in silence. A webview nobody can address is not
 * recoverable from the frontend — only by quitting Astral.
 *
 * Hence the shape below: `tabId` is `null` until a mount resolves, and every
 * operation that needs one is a **no-op while it is null**. "I have no id yet"
 * and "the id is the panel id" are different facts, and the second one is a
 * guess. This is the same discipline `lib/site-sessions.ts` applies to a
 * session verdict: the absence of an answer is never rendered as an answer.
 *
 * ## The in-flight guard
 *
 * Rust's mount is idempotent — a second call repositions and returns the same
 * id — but idempotent is not the same as re-entrant across an `await`. It
 * checks `get_webview(&label)` and then builds; two calls that both pass the
 * check before either builds would both reach `add_child` on one label. The
 * frontend calls this from a `ResizeObserver`, which is exactly the thing that
 * fires twice in one frame, so the second call waits on the first's promise and
 * then takes the repositioning path. One promise per panel, cleared when it
 * settles.
 *
 * ## No event comes back, so nothing here listens
 *
 * `browser_tab_open` emits `browser:page-loaded` and `store/browser.ts` keeps a
 * history, a title and a loading flag from it. A mounted service emits nothing,
 * because it has no URL bar and no tab title to follow — so this store has no
 * history, no title and no `listen`. An event nobody sends is not a state
 * anybody can keep.
 */

import { createStore } from 'solid-js/store';

import {
  browserTabClose,
  browserTabHide,
  browserTabSetBounds,
  browserTabToggleDevtools,
  streamingAppMount,
} from '../lib/commands';

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StreamingSurface {
  /** Which of Rust's eight this panel is showing. */
  serviceId: string;
  /**
   * The tab id `streaming_app_mount` returned, and the only id that may ever be
   * handed to a `browser_tab_*` command for this surface.
   *
   * `null` means no mount has succeeded yet — not "use the panel id".
   */
  tabId: string | null;
  /**
   * Rust's own refusal sentence, verbatim and already written for a human.
   *
   * Rendered by the surface rather than swallowed: a mount that failed silently
   * is a blank rectangle where a service was promised, which is this project's
   * recurring "built, tested, unreachable" defect wearing a new hat.
   */
  error: string | null;
}

/**
 * `| undefined` in the value type, and it is not slack.
 *
 * A Solid store **merges** an object written at a path, so the
 * `{ ...prev }`-minus-a-key idiom does not delete anything: the key stays with
 * its old value and the surface appears to still be mounted after it was
 * closed — which, on this surface, means holding a tab id for a webview that no
 * longer exists. The one write that actually removes an entry is setting it to
 * `undefined`, so the type has to admit that.
 */
interface State {
  surfaces: Record<string, StreamingSurface | undefined>;
}

const [state, setState] = createStore<State>({ surfaces: {} });

/** One in-flight mount per panel. See the module note on re-entrancy. */
const mounting = new Map<string, Promise<string | null>>();

function message(e: unknown): string {
  // Tauri rejects a `Result<_, String>` as a bare string, so the common case is
  // not an `Error` at all.
  if (typeof e === 'string') return e;
  return e instanceof Error ? e.message : String(e);
}

export const streamingStore = {
  get(panelId: string): StreamingSurface | undefined {
    return state.surfaces[panelId];
  },

  /** The id Rust issued, or `null` when it has not issued one yet. */
  tabId(panelId: string): string | null {
    return state.surfaces[panelId]?.tabId ?? null;
  },

  error(panelId: string): string | null {
    return state.surfaces[panelId]?.error ?? null;
  },

  /**
   * Mount the service, or reposition the surface that is already mounted.
   *
   * Called on first layout and then on every bounds change, which is what
   * Rust's idempotence is for: the repositioning path never re-navigates, so
   * a resize cannot throw the user out of what they are watching.
   */
  async mount(panelId: string, serviceId: string, bounds: Bounds): Promise<void> {
    const existing = state.surfaces[panelId];
    if (existing?.tabId) {
      await streamingStore.setBounds(panelId, bounds);
      return;
    }
    const inFlight = mounting.get(panelId);
    if (inFlight) {
      // The first call owns the mount. When it lands, the bounds this call was
      // asked for are the newer ones, so apply them.
      const tabId = await inFlight;
      if (tabId) await streamingStore.setBounds(panelId, bounds);
      return;
    }

    if (!existing) {
      setState('surfaces', panelId, { serviceId, tabId: null, error: null });
    }

    const attempt = streamingAppMount(serviceId, bounds).then(
      (tabId) => {
        // Rust's answer, kept exactly as it arrived. Nothing in this file
        // constructs a tab id.
        setState('surfaces', panelId, { serviceId, tabId, error: null });
        return tabId;
      },
      (e: unknown) => {
        setState('surfaces', panelId, { serviceId, tabId: null, error: message(e) });
        return null;
      },
    );
    mounting.set(panelId, attempt);
    try {
      await attempt;
    } finally {
      mounting.delete(panelId);
    }
  },

  /** Move and resize the surface. A no-op while there is no id to address. */
  async setBounds(panelId: string, bounds: Bounds): Promise<void> {
    const tabId = streamingStore.tabId(panelId);
    if (!tabId) return;
    await browserTabSetBounds({ tabId, ...bounds }).catch(() => {});
  },

  /** Park the surface off-screen. A no-op while there is no id to address. */
  async hide(panelId: string): Promise<void> {
    const tabId = streamingStore.tabId(panelId);
    if (!tabId) return;
    await browserTabHide(tabId).catch(() => {});
  },

  async toggleDevtools(panelId: string): Promise<void> {
    const tabId = streamingStore.tabId(panelId);
    if (!tabId) return;
    await browserTabToggleDevtools(tabId).catch(() => {});
  },

  /**
   * Destroy the surface.
   *
   * `browser_tab_close` is the one that does it — a mounted service is a tab
   * webview and is torn down by the command that tears tabs down, which is the
   * reason the whole feature needed no second lifecycle. It also drops Rust's
   * retreat target for the label, so a later mount of the same service starts
   * at the service's home page rather than wherever the last session ended.
   *
   * The panel's entry goes with it: a `tabId` for a webview that no longer
   * exists is the stale id this module exists to never hold.
   */
  async close(panelId: string): Promise<void> {
    const tabId = streamingStore.tabId(panelId);
    if (tabId) await browserTabClose(tabId).catch(() => {});
    // `undefined`, not a spread-minus-a-key: see the note on `State`.
    setState('surfaces', panelId, undefined);
    mounting.delete(panelId);
  },

  /** Test seam: forget every surface without talking to Rust. */
  resetForTests(): void {
    for (const panelId of Object.keys(state.surfaces)) {
      setState('surfaces', panelId, undefined);
    }
    mounting.clear();
  },
};
