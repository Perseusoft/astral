import { createStore, produce } from 'solid-js/store';
import { t } from '../i18n';
import { SERVICE_BY_ID } from '@astral/uadp-core';
import type { ContentLanguageReport } from '../lib/content-language';
import { readEnvelope } from '../lib/service-navigation';
import { readItemList } from '../lib/envelope-items';
import { canvasSize, measuredCanvasSize } from '../lib/canvas-bounds';
import { reclampPanels } from '../lib/panel-clamp';
import {
  fitCell,
  occupiedBoxes,
  overlaps,
  placeOne,
  clampToRegion,
  planArrival,
  type PanelRequest,
  type Rect,
  type Size,
} from '../lib/panel-layout';
import { forgetArrangement, freeArrangementSlots } from './arrangement';
import {
  clampRatio,
  layoutSnapped,
  parsePanelSnap,
  ratioForNewSnap,
  snapLayoutRect,
  withDivider,
  type Axis,
  type PanelSnap,
  type PreSnapSize,
  type SnapSlot,
} from '../lib/panel-snap';
import type { TabProfile } from '../lib/commands';
import { isDefaultProfile, parseTabProfile } from '../lib/browser-profile';
import { activeTabOf, findPanelOfTab, parseSavedTabs, type BrowserTabEntry, type TabbedPanelLike } from '../lib/browser-tabs';
import { searchHome } from './search-engine';

type StackedPanel = TabbedPanelLike & { hidden?: boolean; minimized: boolean; zIndex: number };

/** The visible browser panel on top of the stack, or `null`. */
export function frontmostBrowserPanelId(panels: readonly StackedPanel[]): string | null {
  let best: StackedPanel | null = null;
  for (const p of panels) {
    if (p.kind !== 'browser' || p.hidden || p.minimized) continue;
    if (!best || p.zIndex > best.zIndex) best = p;
  }
  return best?.id ?? null;
}

/**
 * The shown tab of the visible browser panel on top of the stack, or `null`.
 * What the shortcuts and the chat act on: a tab id, which is the panel id only
 * for a panel that never had a second tab (#214).
 */
export function frontmostBrowserTabId(panels: readonly StackedPanel[]): string | null {
  const id = frontmostBrowserPanelId(panels);
  const panel = id ? panels.find((p) => p.id === id) : undefined;
  return panel ? activeTabOf(panel) : null;
}

/**
 * The panels that may be written to (and read back from) the saved session.
 *
 * Ephemeral browser panels are left out. Decision: they are **not restored**
 * after a restart, neither as a fresh ephemeral tab nor any other way. An
 * ephemeral tab's promise is "nothing persisted; private to the tab, gone
 * when it closes" (`browser_profile.rs`); writing its URL into localStorage
 * would break the first half, and bringing it back on a new empty jar would
 * show a page signed out of whatever the user did there — a private window
 * that silently reappears is the surprise, not the one that stays closed.
 * Applied on save and again on restore, for sessions written before this.
 */
export function persistablePanels<P extends { kind?: string; browserProfile?: unknown }>(panels: readonly P[]): P[] {
  return panels.filter(
    (p) => !(p.kind === 'browser' && (p.browserProfile as { kind?: unknown } | undefined)?.kind === 'ephemeral'),
  );
}

/**
 * The manifest blocks a panel needs to draw a service's navigation (§18).
 *
 * One bag rather than three parameters because they travel together — they are
 * all read from the same manifest, by whichever transport read it — and because
 * `addRawData` already takes six positional arguments.
 */
export interface ServiceMapBlocks {
  /** The manifest's `navigation` block, verbatim. */
  navigation?: unknown;
  /** The manifest's `i18n` block, verbatim. */
  i18n?: unknown;
  /** The manifest's `languages.content`. */
  contentLanguages?: readonly string[];
  /**
   * Where the service's brand mark can be loaded from (§20.3) — a URL on
   * Astral's own gateway, pointing at bytes the gateway fetched when it read
   * the manifest.
   *
   * Never the publisher's URL. `brand.mark.path` stays unresolved by this
   * client forever: a per-render request to a service-controlled URL reports
   * the reader to the publisher on every paint, which is the reason
   * `provider.logo_url` is dropped on the way in and stays dropped.
   */
  markUrl?: string;
}

export interface DataItem {
  id: string;
  serviceId: string;
  uadpType: string;
  data: Record<string, unknown>;
  receivedAt: number;
}

export interface RenderHints {
  category?: string;
  default_view?: string;
  thumbnail_display?: string;
  video_card?: string;
  duration_format?: string;
  currency_format?: string;
  transaction_list?: string;
  product_grid?: string;
  track_card?: string;
  playlist_card?: string;
  date_format?: string;
  image_display?: string;
  price_highlight?: string;
  description?: string;
  [key: string]: unknown;
}

/**
 * The `ai_hints` block exactly as the service declared it in its manifest,
 * untouched by the client.
 *
 * `RenderHints` above is a *flattened* derivative (`category` + the contents of
 * `rendering`) built for the view-mode/content-type heuristics — it drops
 * `description` and `key_concepts` and loses the nesting. The inspector needs
 * to show what the service actually said, so we keep the original alongside it.
 */
export interface DeclaredHints {
  category?: string;
  description?: string;
  key_concepts?: unknown;
  rendering?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface FloatingPanel {
  id: string;
  serviceId: string;
  title: string;
  items: DataItem[];
  viewMode: 'list' | 'cards' | 'carousel' | 'table';
  hints: RenderHints;
  /** Untouched `ai_hints` from the manifest — shown by the UADP inspector. */
  declaredHints?: DeclaredHints;
  /**
   * What language this service was asked for and what it answered in (§19).
   *
   * Stored per panel because it is a per-service fact: one panel can be showing
   * English content from a service with no Spanish while the panel next to it is
   * in Spanish. The panel header renders it (`ContentLanguageBadge`), and each
   * object's own `lang` / `translation` still wins over it for that object.
   */
  language?: ContentLanguageReport;
  /**
   * The manifest's `provider` block, exactly as the service published it.
   *
   * Typed `unknown` on purpose: this is service-controlled data and the only
   * thing allowed to interpret it is `providerIdentity()`, which refuses
   * anything that is not a name plus a checkable domain. Kept per panel because
   * attribution is a per-service fact, like the language report above it.
   */
  provider?: unknown;
  /* ── Navigation (§18) ──────────────────────────────────────────────────
     A service says "there is more of me" in two places, and the panel keeps
     both because they arrive from different halves of the protocol and at
     different times. All four are `unknown`/optional and all four are
     service-controlled: `buildServiceMenu` is the only thing allowed to
     interpret them, and it validates before it reads. */
  /**
   * The manifest's `navigation` block, verbatim — the service's own map.
   *
   * Both transports forward it now, from the same manifest read that produces
   * `publisher`. When it is here the menu lists every page the service has,
   * grouped under the publisher's own headings; when it is not, the menu falls
   * back to whatever `links` the response happened to carry — a shorter, flatter
   * list, which is a lesser answer and not a broken one.
   */
  navigation?: unknown;
  /** The manifest's `i18n` block, verbatim — translated node labels. */
  manifestI18n?: unknown;
  /** `languages.content` from the manifest, when the client was told. */
  contentLanguages?: readonly string[];
  /**
   * A gateway URL for the service's brand mark, when a transport forwarded one.
   *
   * Always a URL on Astral's gateway, never the publisher's own: the bytes were
   * fetched once, by the gateway, alongside a manifest read, so loading it tells
   * the publisher nothing. The browser path gets it on the result; a transport
   * that reads manifests itself asks `POST /v1/mark/resolve` for the same key.
   * Absent when nothing was declared or the proxy refused what was — including
   * every SVG until a rasteriser lands — and the panel then draws the monogram,
   * which is a complete lockup rather than an error.
   */
  markUrl?: string;
  /**
   * The response envelope's `links` and `node`.
   *
   * These DO arrive today, on every fetch, and used to be discarded: the store
   * only ever kept `items`. `node` is which page of the service this is (so the
   * menu can say "you are here" and not offer it again) and `links` are the
   * response's own pointers at the rest of the service.
   */
  links?: unknown;
  node?: string;
  /* ── Reload ────────────────────────────────────────────────────────────
     A panel is a photograph of what a service said once. These two say when
     the photograph was taken and what happened the last time the user asked
     for a new one. Neither ever replaces the content: a reload that fails
     leaves every item exactly where it was and adds a line saying so, because
     losing readable content to a failed refresh is worse than not offering
     one. */
  /** ms epoch of the last time this service's answer landed in this panel. */
  refreshedAt?: number;
  /** An in-flight or failed reload. Absent = nothing to say. */
  refresh?: {
    status: 'pending' | 'failed';
    startedAt: number;
    /** Why it failed. `timeout` = the turn ended without this service answering. */
    reason?: 'timeout' | 'agent';
    /** The agent's own error text, when there was one. */
    detail?: string;
  };
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
  /**
   * The snap slot this panel sits in (halves, quarters, full canvas) and where
   * the dividers are (#164). Persisted with the panel so the layout comes back
   * and is recomputed from the ratio when the window size differs.
   */
  snap?: PanelSnap;
  /** Size before the first snap, given back when the panel leaves its slot. */
  preSnap?: PreSnapSize;
  /**
   * The rect the user chose, kept while the canvas is too small for it and the drawn rect is a clamped one.
   * Persisted with the panel so a restart in a small window does not lose the intent. Cleared when the user
   * moves, resizes or snaps the panel.
   */
  preClamp?: { x: number; y: number; width: number; height: number };
  /** Hidden = removed from canvas but alive in workspace sidebar for reopening. */
  hidden?: boolean;
  zIndex: number;
  /**
   * Panel kind — drives rendering:
   *  - 'data': normal UADP data panel (default)
   *  - 'detail': single-item drill-down (opened from another panel)
   *  - 'synthesis': agent-generated output (summary, comparison, etc.)
   */
  /**
   * `'webview'` is read-only history: nothing creates one, and the iframe that
   * rendered it is gone. It stays in the union because a session saved by an
   * older build can still restore one, and `FloatingPanel` shows it a notice
   * rather than an empty frame.
   */
  /**
   * `'streaming'` is a streaming service mounted **inside** Astral — a child
   * webview positioned over a placeholder, like `'browser'`, but with no URL
   * bar and no URL at all on this side: the service is named by `id` and Rust
   * owns where it points (`commands/streaming_app.rs`). That is the whole
   * difference between the two kinds, and it is a security boundary rather than
   * a styling choice.
   */
  /**
   * `'plugin'` is a local app plugin's panel (docs/Astral_Plugins.md §7): the
   * type's default views, drawn by `PluginPanelBody` from the plugin's state
   * and actions. Named by `pluginId` only; Rust owns the connection.
   */
  /**
   * `'tests'` is the saved-tests panel (issue #32): one per window, drawn by
   * `TestsPanelBody` from `store/saved-tests.ts`. It carries no items.
   */
  kind?: 'data' | 'detail' | 'synthesis' | 'note-editor' | 'webview' | 'browser' | 'streaming' | 'plugin' | 'tests' | 'services' | 'requests';
  /** For `'plugin'` panels: the plugin id (`plugins_list` row). */
  pluginId?: string;
  /** For a restored legacy 'webview' panel: the URL it was showing. */
  webviewUrl?: string;
  /** For 'browser' panels: the initial URL to load. */
  browserUrl?: string;
  /**
   * For 'browser' panels: the cookie/storage jar its webview is built on
   * (`commands/browser_profile.rs`). Absent = the shared default jar, which is
   * what every panel saved before profiles had.
   *
   * Persisted with the panel, so a restored project panel reopens on the same
   * project jar. Ephemeral panels are never persisted at all — see
   * `persistablePanels`.
   */
  browserProfile?: TabProfile;
  /**
   * For 'browser' panels with tabs (#214): the tabs in strip order, each its own
   * webview keyed by its id. Absent = one tab whose id is the panel id, at
   * `browserUrl` (every panel saved before tabs, and every panel that never
   * had a second one). Read it through `lib/browser-tabs.ts` `panelTabs`.
   */
  browserTabs?: BrowserTabEntry[];
  /** For 'browser' panels with tabs: the tab shown. Read it through `activeTabOf`. */
  activeTabId?: string;
  /**
   * For `'streaming'` panels: which of Rust's eight this is, and **never a
   * URL**.
   *
   * One of the ids in `lib/streaming-services.ts`, which a Rust test
   * (`the_table_matches_the_frontends`) keeps identical to `STREAMING_APPS`.
   * A persisted session can therefore carry one of these across a restart and
   * the surface re-mounts from the id alone.
   */
  streamingServiceId?: string;
  /** For 'synthesis' panels: the AI-generated markdown body. */
  synthesis?: {
    action: 'summarize' | 'compare' | 'join' | 'speech' | 'chart' | 'translate' | 'ask';
    markdown: string;
    sourceIds: string[];
    status: 'streaming' | 'done' | 'error';
    error?: string;
  };
}

export interface DataState {
  panels: FloatingPanel[];
  nextZ: number;
}

/**
 * What `addRawData` did with a fetch — and, crucially, whether it did nothing.
 *
 * This used to return `void`, so the only way a caller could describe the turn
 * was to re-derive the item count from the raw body with its own, shorter idea of
 * where the list lives. The two disagreed (see `envelope-items.ts`) and the chat
 * line therefore promised results no panel ever showed. The store now reports
 * what it actually rendered, and the chat says that.
 */
export interface AddRawDataResult {
  /** The panel the objects landed in. `null` when nothing was rendered. */
  panelId: string | null;
  /** How many objects this fetch put on screen. `0` is a real answer. */
  itemCount: number;
  /**
   * A panel the user had closed to the sidebar (or minimised) was brought back
   * because this fetch landed in it. See the reuse branch for why.
   */
  surfaced: boolean;
  /**
   * `'empty'`     — the service answered with no objects; no panel exists for it.
   * `'created'`   — a new panel was opened.
   * `'reused'`    — the service's existing panel took the objects.
   * `'charted'`   — every object was a chart; chart panels were spawned instead.
   */
  outcome: 'empty' | 'created' | 'reused' | 'charted';
}

function createDataStore() {
  const [state, setState] = createStore<DataState>({
    panels: [],
    nextZ: 10,
  });

  /* ── This turn's layout, if the turn said how many panels it has ─────────
     Deliberately not part of the reactive store: nothing renders it, it lives
     for the few hundred milliseconds between a transport reading its results
     and the last panel being created, and a reactive write per panel would make
     every spawn re-run effects that care about `panels`. */
  let arrival: { cells: Rect[]; taken: number; clearOfExisting: boolean; plannedAt: number } | null = null;

  /**
   * A plan is only good for the turn that asked for it.
   *
   * If a transport announces four answers and then throws before creating the
   * fourth panel, the leftover cell must not be handed to an unrelated panel the
   * user opens two minutes later. Both call sites clear the plan when their loop
   * ends; this is the belt to that braces, and the number is generous because
   * `agent:action_result` can arrive in more than one event for one turn.
   */
  const ARRIVAL_TTL_MS = 30_000;

  /**
   * One turn is about to deliver `count` answers — lay them out together.
   *
   * This is the whole fix for the demo bug. Panels used to be placed one at a
   * time by a search that had no idea a second one was coming three lines later,
   * so two panels that would have fitted side by side at 560px wide were each
   * given 587 and the second had nowhere to go. Told the count up front, the
   * layout can split the canvas instead of hunting through it.
   *
   * A count of one is not a plan: a lone panel should still look for free space
   * beside whatever is already on the canvas, which is what `placePanel` does
   * without one.
   */
  function beginArrival(count: number) {
    if (count < 2) { arrival = null; return; }
    const canvas = canvasSize();

    /* An arrangement the user chose by hand outranks one this would infer —
       but only while it still has room, and only for whole turns.

       `arrivalRegions` chooses between the free band to the right of
       everything, the band below it, and the whole canvas. That is the right
       set of choices for a canvas nobody has spoken about. On one the user has
       arranged, it is the wrong set: with two panels in a quadrants layout the
       two empty quadrants are not "a free band", they are where he said the
       next thing goes — and the band test would measure a 595px-wide strip,
       find it readable, and tile BOTH new panels into it side by side at 290px
       each, or reject it and cover his arrangement entirely. Neither is what he
       asked for.

       The condition is `>= count`, not `> 0`, deliberately. A turn is laid out
       as a unit; half of it in his slots and half cascading beside them is
       worse than all of it tiled, because the arrangement would then be
       neither honoured nor replaced. When the slots cannot take the whole turn
       the arrangement stops having a say, which is the same trade `planArrival`
       documents for the bands: preserving an earlier decision at the cost of
       cramping the question just asked is the wrong way round. */
    const slots = freeArrangementSlots(canvas, state.panels);
    if (slots.length >= count) {
      arrival = { cells: slots.slice(0, count), taken: 0, clearOfExisting: true, plannedAt: Date.now() };
      return;
    }

    const plan = planArrival(state.panels, count, arrivalRequest(canvas), canvas);
    arrival = { cells: plan.cells, taken: 0, clearOfExisting: plan.clearOfExisting, plannedAt: Date.now() };
  }

  /** The turn is over; later panels are on their own again. */
  function endArrival() {
    arrival = null;
  }

  /**
   * The next cell of this turn's plan, sized for the panel that is taking it.
   *
   * Cells can be skipped. A turn's count is how many answers it has, not how
   * many panels it will create: a service whose panel already exists reuses it,
   * and `addRawData` may un-hide that panel onto the canvas between the plan
   * being made and this cell being taken. Handing out a cell that is now
   * underneath a panel would recreate exactly the overlap this exists to
   * prevent, so an occupied cell is passed over — but only when the plan was
   * made over empty space. A plan that deliberately covers older panels (the
   * canvas had no free band big enough) has to be taken in order, or the arrival
   * has nowhere left to go.
   */
  function takeArrivalCell(req: PanelRequest): Rect | null {
    if (!arrival) return null;
    if (Date.now() - arrival.plannedAt > ARRIVAL_TTL_MS) { arrival = null; return null; }
    const onCanvas = occupiedBoxes(state.panels);
    while (arrival.taken < arrival.cells.length) {
      const cell = arrival.cells[arrival.taken++]!;
      const box = fitCell(cell, req);
      if (!arrival.clearOfExisting) return box;
      if (!onCanvas.some(o => overlaps(box, o))) return box;
    }
    arrival = null;
    return null;
  }

  /**
   * Where a new panel goes, and how big it is.
   *
   * The size comes back out because it can change: a cell can be narrower than
   * the caller hoped for, and a canvas can be shorter than the height the caller
   * derived from the viewport. Callers must use the returned box rather than
   * their own numbers — placing a predetermined size was half of the original
   * bug.
   */
  function placePanel(req: PanelRequest): Rect {
    const fromPlan = takeArrivalCell(req);
    if (fromPlan) return fromPlan;
    // A lone answer arriving onto an arrangement with room in it. Same rule as
    // `beginArrival`, and the common case: the user picks quadrants, two panels
    // are in it, and the next question returns one thing.
    const canvas = canvasSize();
    const slot = freeArrangementSlots(canvas, state.panels)[0];
    if (slot) return fitCell(slot, req);
    return placeOne(state.panels, req, canvas);
  }

  /**
   * @param hints         flattened rendering hints used by the layout heuristics
   * @param declaredHints the raw `ai_hints` block from the manifest, kept verbatim
   *                      so the inspector can show what the service declared
   * @param language      the content-language report for this fetch (§19). Optional
   *                      so every existing caller is unaffected; a caller that has
   *                      one and drops it leaves the panel unable to say what
   *                      language its content is in, which is the failure §19
   *                      exists to prevent — pass `result.language` through.
   *                      `null` is accepted (and means the same as absent) so a
   *                      call site can hand the result of `asContentLanguageReport`
   *                      over directly instead of laundering it first.
   * @param provider      the manifest's `provider` block, verbatim. It is what
   *                      lets the panel name the publisher in Astral's own chrome,
   *                      which in turn is what allows that service to paint its
   *                      declared surface (§17.8).
   *                      Both transports spell the wire key `publisher`, never
   *                      `provider`: the same gateway body already carries
   *                      `provider` for the LLM that served the turn, and one word
   *                      for both senses ends with a model's name printed where a
   *                      bank's belongs. Read `publisher` and pass it here — a key
   *                      that does not arrive reads as "no publisher", which
   *                      refuses the service's surface with nothing on screen to
   *                      say why.
   * @param map           the manifest's navigation-related blocks (§18/§19), verbatim.
   *                      Optional, and absent from every call site until a transport
   *                      forwards them; the response envelope's own `links` are read
   *                      from `data` below and need no caller at all.
   * @returns             what was rendered, so the caller can tell the user. A
   *                      turn that fetched and drew nothing is reported, never
   *                      swallowed: the old `void` return let an empty answer
   *                      disappear with no panel and no sentence about it.
   */
  function addRawData(
    serviceId: string,
    data: unknown,
    hints?: RenderHints,
    declaredHints?: DeclaredHints,
    language?: ContentLanguageReport | null,
    provider?: unknown,
    map?: ServiceMapBlocks,
  ): AddRawDataResult {
    const items = extractItems(serviceId, data);
    if (items.length === 0) {
      return { panelId: null, itemCount: 0, surfaced: false, outcome: 'empty' };
    }

    // The envelope, before it is thrown away. `extractItems` reaches past it for
    // `items`, which is how "here is everything else I have" has been arriving
    // on every single fetch and reaching nothing.
    const envelope = readEnvelope(data);

    // Special case: chart items from the agent's visualize tool — spawn a
    // synthesis chart panel directly so the ChartView renders them with
    // full interactive chat/type-switch/export support.
    for (const item of items) {
      if ((item.data as any)?.uadp_type === 'uadp:chart' && (item.data as any)?.markdown) {
        spawnChartPanelFromAgent(item);
      }
    }
    // If ALL items are charts, nothing more to do — don't create a data panel.
    if (items.every(i => (i.data as any)?.uadp_type === 'uadp:chart')) {
      return { panelId: null, itemCount: items.length, surfaced: false, outcome: 'charted' };
    }

    const renderHints: RenderHints = hints || {};

    // Find existing DATA panel for this service — replace items (don't accumulate duplicates).
    // Only data panels are reusable: synthesis, note-editor, webview and browser
    // panels all carry serviceId 'astral', which is now also the registry id of
    // Astral's own landing service. Without the kind check, fetching from that
    // service would dump its items into whatever note or summary happened to be open.
    const existing = state.panels.find(
      p => p.serviceId === serviceId && (!p.kind || p.kind === 'data'),
    );
    let surfaced = false;
    if (existing) {
      const newDataIds = new Set(items.map(i => (i.data as any).id || i.id));
      const kept = existing.items.filter(old => !newDataIds.has((old.data as any).id || old.id));
      setState('panels', p => p.id === existing.id, 'items', [...items, ...kept]);
      // Update hints if new ones provided
      if (hints) setState('panels', p => p.id === existing.id, 'hints', renderHints);
      if (declaredHints) setState('panels', p => p.id === existing.id, 'declaredHints', declaredHints);
      // A refetch can change the answer (the service added Spanish, or the
      // translation landed this time), so the newest report replaces the old one.
      if (language) setState('panels', p => p.id === existing.id, 'language', language);
      if (provider !== undefined) setState('panels', p => p.id === existing.id, 'provider', provider);
      // The map and the envelope belong to the fetch that just landed, not to
      // the one before it: a reload that moved the panel to another node must
      // not keep the old node's `links`, or the menu would offer the page the
      // user is currently reading and hide the one they came from.
      setState('panels', p => p.id === existing.id, 'links', envelope.links);
      setState('panels', p => p.id === existing.id, 'node', envelope.node);
      if (map?.navigation !== undefined) setState('panels', p => p.id === existing.id, 'navigation', map.navigation);
      if (map?.i18n !== undefined) setState('panels', p => p.id === existing.id, 'manifestI18n', map.i18n);
      if (map?.contentLanguages !== undefined) setState('panels', p => p.id === existing.id, 'contentLanguages', map.contentLanguages);
      if (map?.markUrl !== undefined) setState('panels', p => p.id === existing.id, 'markUrl', map.markUrl);
      // The service answered, so whatever the user was told about a pending or
      // failed reload is now history. Note what this does NOT do: it never
      // removes an item. The merge above keeps everything the new answer did
      // not mention, so a reload that comes back short adds rather than
      // subtracts — the panel cannot be emptied by a bad refresh.
      setState('panels', p => p.id === existing.id, 'refresh', undefined);
      setState('panels', p => p.id === existing.id, 'refreshedAt', Date.now());

      /* Data that lands in a panel the user cannot see has not been delivered.
         This is the bug a v0.1.4 user hit: a first-run panel for `astral`,
         closed to the sidebar on day one, was still the panel this branch found
         a day later. Three turns of real items merged into it — the store had
         them, `refreshedAt` moved, the status line counted them — behind
         `hidden: true`. The canvas stayed on "Hello" and the product looked
         broken while working perfectly.

         So a reuse that lands items surfaces the panel. The alternative was to
         open a fresh panel beside the hidden one, and it is worse: it leaves two
         panels for one service, the sidebar entry the user recognises keeps the
         stale copy, and panel ids are referenced by sessions and synthesis
         sources, so identity is worth preserving. The cost is real — a user who
         deliberately closed this panel sees it return — but they only see it
         return on a turn they asked for, carrying what they just asked for, and
         closing it again is one click. An invisible answer costs them the
         feature.

         Restraint on the z-order: the bump only happens when something actually
         had to be surfaced, so an ordinary refresh of a visible panel never
         steals the front from a layout the user arranged. */
      if (existing.hidden || existing.minimized) {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
        setState('panels', p => p.id === existing.id, produce(p => {
          p.hidden = false;
          // Minimised is also "the new items are not readable" — the title bar
          // is on the canvas but nothing that arrived is. The panel was opened
          // by this answer, so it opens for it.
          p.minimized = false;
          // A panel keeps the coordinates it had when it was put away, and the
          // window may have shrunk since. Un-hiding it onto empty space past the
          // right or bottom edge satisfies the flag and not the user, so the
          // position is clamped far enough in for the header — the thing you
          // grab, close or reload with — to be reachable. A panel already inside
          // the window is not moved.
          p.x = Math.min(Math.max(0, p.x), Math.max(0, vw - 120));
          p.y = Math.min(Math.max(0, p.y), Math.max(0, vh - 80));
        }));
        bringToFront(existing.id);
        surfaced = true;
      }

      return { panelId: existing.id, itemCount: items.length, surfaced, outcome: 'reused' };
    } else {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      // Never wider than the window it has to live in. The old floor of 360px
      // put a panel's right edge off-screen on a 320px viewport, taking the
      // resize grip and the right end of every chrome strip with it.
      const defaultW = Math.min(vw - 20, Math.max(360, Math.min(480, Math.round(vw * 0.32))));
      const defaultH = Math.max(320, Math.min(720, Math.round(vh * 0.72)));
      // The box, not just the corner: when this panel is one of several from the
      // same turn it is sized to its share of the canvas, which is how two
      // answers fit side by side at a width where one generous one does not.
      const box = placePanel({ width: defaultW, height: defaultH, minWidth: 360, minHeight: 320 });
      const panel: FloatingPanel = {
        id: `panel-${serviceId}-${Date.now()}`,
        serviceId,
        title: SERVICE_BY_ID[serviceId]?.label || serviceId.charAt(0).toUpperCase() + serviceId.slice(1),
        items,
        viewMode: hintsToViewMode(renderHints, items),
        hints: renderHints,
        declaredHints,
        language: language ?? undefined,
        provider,
        navigation: map?.navigation,
        manifestI18n: map?.i18n,
        contentLanguages: map?.contentLanguages,
        markUrl: map?.markUrl,
        links: envelope.links,
        node: envelope.node,
        refreshedAt: Date.now(),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        minimized: false,
        zIndex: state.nextZ,
      };
      setState('panels', prev => [...prev, panel]);
      setState('nextZ', z => z + 1);
      return { panelId: panel.id, itemCount: items.length, surfaced, outcome: 'created' };
    }
  }

  /**
   * The user asked this panel for a fresh answer.
   *
   * Nothing is cleared here. The panel keeps every item, its language report
   * and its layout while the request is out, because the request may never come
   * back and what is on screen is still the last true thing the service said.
   */
  function beginRefresh(panelId: string) {
    setState('panels', p => p.id === panelId, 'refresh', { status: 'pending', startedAt: Date.now() });
  }

  /**
   * The reload did not produce an answer for this panel.
   *
   * Still nothing cleared — `refresh` is a note in the margin, and the margin
   * is the only place a failed refresh is allowed to write.
   */
  function failRefresh(panelId: string, reason: 'timeout' | 'agent', detail?: string) {
    setState('panels', p => p.id === panelId && p.refresh?.status === 'pending', 'refresh', prev => ({
      status: 'failed' as const,
      startedAt: prev?.startedAt ?? Date.now(),
      reason,
      ...(detail ? { detail } : {}),
    }));
  }

  /** The user read the failure notice and dismissed it. */
  function clearRefresh(panelId: string) {
    setState('panels', p => p.id === panelId, 'refresh', undefined);
  }

  /** Update a panel's language report — e.g. after an on-demand translation. */
  function setPanelLanguage(panelId: string, language: ContentLanguageReport) {
    setState('panels', p => p.id === panelId, 'language', language);
  }

  /**
   * Write translated objects back onto a panel, matched by UADP `id`.
   *
   * Matching on `id` and not on position is deliberate: ids are stable across
   * languages (§19.3), which is exactly what makes a translation replaceable in
   * place. Anything that does not match is left alone rather than guessed at.
   */
  function applyTranslatedItems(panelId: string, objects: readonly unknown[]) {
    const byId = new Map<string, unknown>();
    for (const obj of objects) {
      const id = (obj as { id?: unknown } | null)?.id;
      if (typeof id === 'string' || typeof id === 'number') byId.set(String(id), obj);
    }
    if (byId.size === 0) return;
    setState('panels', p => p.id === panelId, 'items', items =>
      items.map(item => {
        const replacement = byId.get(String((item.data as { id?: unknown }).id ?? item.id));
        return replacement ? { ...item, data: replacement as Record<string, unknown> } : item;
      }),
    );
  }

  function bringToFront(panelId: string) {
    setState('panels', p => p.id === panelId, 'zIndex', state.nextZ);
    setState('nextZ', z => z + 1);
  }

  /* Any hand-move or hand-resize revokes the active arrangement. The shape on
     screen is no longer the shape the user picked, and continuing to place new
     answers into its slots would be Astral asserting an arrangement that no
     longer exists. `arrange-actions.ts` therefore records the arrangement
     *after* it has finished moving — see the ordering note there. */

  function movePanel(panelId: string, x: number, y: number) {
    forgetArrangement();
    setState('panels', p => p.id === panelId, produce(p => { p.x = x; p.y = y; delete p.preClamp; }));
  }

  function resizePanel(panelId: string, w: number, h: number) {
    forgetArrangement();
    setState('panels', p => p.id === panelId, produce(p => { p.width = Math.max(280, w); p.height = Math.max(200, h); delete p.preClamp; }));
  }

  /**
   * Put a panel in a snap slot (#164). It joins the divider positions the
   * panels already snapped on that axis agree on, and remembers the size it had
   * so leaving the slot can give it back.
   */
  function snapPanel(panelId: string, slot: SnapSlot, canvas: Size): boolean {
    const panel = state.panels.find((p) => p.id === panelId);
    if (!panel) return false;
    const ratio = ratioForNewSnap(slot, state.panels.filter((p) => p.id !== panelId));
    ratio.x = clampRatio('x', ratio.x, canvas);
    ratio.y = clampRatio('y', ratio.y, canvas);
    const snap = parsePanelSnap({ slot, ratio });
    if (!snap) return false;
    const rect = snapLayoutRect(snap, canvas);
    forgetArrangement();
    setState('panels', (p) => p.id === panelId, produce((p) => {
      if (!p.snap) p.preSnap = { width: p.width, height: p.height };
      delete p.preClamp;
      p.snap = snap;
      p.x = rect.x;
      p.y = rect.y;
      p.width = rect.width;
      p.height = rect.height;
    }));
    return true;
  }

  /** Leave the slot without touching the geometry: the panel is no longer linked. */
  function clearSnap(panelId: string) {
    const panel = state.panels.find((p) => p.id === panelId);
    if (!panel?.snap && !panel?.preSnap) return;
    setState('panels', (p) => p.id === panelId, produce((p) => { delete p.snap; delete p.preSnap; }));
  }

  /** What `clearSnap` would discard: the size to give back. */
  function preSnapSize(panelId: string): PreSnapSize | undefined {
    return state.panels.find((p) => p.id === panelId)?.preSnap;
  }

  /**
   * Move a divider. Every snapped panel on that axis takes the new ratio and
   * its rectangle in the same update, so neighbours move together.
   */
  function setSnapDivider(axis: Axis, ratio: number, canvas: Size) {
    const next = clampRatio(axis, ratio, canvas);
    const changes = withDivider(state.panels, axis, next);
    if (!changes.length) return;
    forgetArrangement();
    setState('panels', produce((panels) => {
      for (const { id, snap } of changes) {
        const p = panels.find((q) => q.id === id);
        if (!p) continue;
        const rect = snapLayoutRect(snap, canvas);
        p.snap = snap;
        p.x = rect.x;
        p.y = rect.y;
        p.width = rect.width;
        p.height = rect.height;
      }
    }));
  }

  /** Recompute every snapped panel from its ratio, after the canvas changed size. */
  function relayoutSnapped(canvas: Size) {
    const moves = layoutSnapped(state.panels, canvas);
    if (!moves.length) return;
    setState('panels', produce((panels) => {
      for (const { id, rect } of moves) {
        const p = panels.find((q) => q.id === id);
        if (!p) continue;
        p.x = rect.x;
        p.y = rect.y;
        p.width = rect.width;
        p.height = rect.height;
      }
    }));
  }

  /**
   * Keep every free panel inside the canvas after it changed size, and let a
   * panel that fills the canvas (maximized) follow it. Snapped panels are
   * handled by `relayoutSnapped`.
   */
  function clampToCanvas(canvas: Size, prev: Size | null) {
    const moves = reclampPanels(state.panels, canvas, prev);
    if (!moves.length) return;
    setState('panels', produce((panels) => {
      for (const { id, rect, preClamp } of moves) {
        const p = panels.find((q) => q.id === id);
        if (!p) continue;
        p.x = rect.x;
        p.y = rect.y;
        p.width = rect.width;
        p.height = rect.height;
        if (preClamp) p.preClamp = preClamp;
        else delete p.preClamp;
      }
    }));
  }

  function toggleMinimize(panelId: string) {
    setState('panels', p => p.id === panelId, 'minimized', m => !m);
  }

  /**
   * Hide from canvas but keep in workspace sidebar for reopening.
   *
   * "Hidden" means *for now*, not *for good* — `closePanel` is for good. The
   * difference matters because this panel stays the one `addRawData` reuses for
   * its service, so the next answer from that service lands here and brings it
   * back (see the reuse branch). Hiding is therefore a statement about the
   * content currently in the panel, not a standing refusal of the service; a
   * standing refusal has no way to exist while every fetch has to be rendered
   * somewhere the user can see it.
   */
  function hidePanel(panelId: string) {
    setState('panels', p => p.id === panelId, produce(p => { p.hidden = true; p.minimized = false; }));
  }

  /** Restore a hidden panel back to the canvas. */
  function showPanel(panelId: string) {
    setState('panels', p => p.id === panelId, produce(p => { p.hidden = false; }));
    bringToFront(panelId);
  }

  /** Permanently destroy a panel (only from workspace sidebar). */
  function closePanel(panelId: string) {
    setState('panels', prev => prev.filter(p => p.id !== panelId));
  }

  function setViewMode(panelId: string, mode: FloatingPanel['viewMode']) {
    setState('panels', p => p.id === panelId, 'viewMode', mode);
  }

  function clear() {
    setState('panels', []);
  }

  /**
   * Spawn a new detail panel for a single item — the "blog opens in its
   * own component" flow. Positions next to the source panel if given.
   */
  function spawnDetailPanel(item: DataItem, sourcePanelId?: string): string {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(420, Math.min(560, Math.round(vw * 0.36)));
    const h = Math.max(420, Math.min(760, Math.round(vh * 0.78)));
    const source = sourcePanelId ? state.panels.find(p => p.id === sourcePanelId) : undefined;
    // A drill-down opens beside the thing it came from, which is worth more than
    // a tidier position elsewhere — you are reading one object out of a list and
    // the list should stay where your eye left it.
    const box = source
      ? clampToRegion({ x: source.x + source.width + 16, y: source.y, width: w, height: h }, canvasSize())
      : placePanel({ width: w, height: h, minWidth: 420, minHeight: 420 });
    const title = (item.data.title as string)
      ?? (item.data.label as string)
      ?? (item.data.headline as string)
      ?? (item.data.subject as string)
      ?? t('panel.detail');
    const panel: FloatingPanel = {
      id: `panel-detail-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      serviceId: item.serviceId,
      title: title.length > 48 ? title.slice(0, 45) + '…' : title,
      items: [item],
      viewMode: 'list',
      // `hints` stays empty on purpose: it feeds the content-type heuristics and
      // a detail panel has always picked its layout from the item alone.
      // `declaredHints` is inspector-only (no rendering effect), so we DO carry
      // it over — otherwise every drill-down would show an empty "declared by
      // the service" section for data that plainly came with hints.
      hints: {},
      declaredHints: source?.declaredHints,
      // Language travels with the drill-down: the same content in the same
      // language deserves the same mark, wherever it is being read. So does the
      // publisher — a drill-down that loses the attribution header would also
      // lose the service's right to paint itself, for no reason the reader can see.
      language: source?.language,
      provider: source?.provider,
      // The map travels too: a drill-down is still inside the same service, and
      // "there is more here" does not stop being true one click deeper. The
      // envelope does NOT travel — `links` and `node` describe the response the
      // source panel received, not this one object, and the object's own
      // `links` are rendered beside it by `ObjectLinks`.
      navigation: source?.navigation,
      manifestI18n: source?.manifestI18n,
      contentLanguages: source?.contentLanguages,
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'detail',
    };
    setState('panels', prev => [...prev, panel]);
    setState('nextZ', z => z + 1);
    return panel.id;
  }

  /**
   * Spawn an empty synthesis panel (summary/compare/etc.). The agent
   * streams markdown into panel.synthesis.markdown via updateSynthesis().
   */
  function spawnSynthesisPanel(action: 'summarize' | 'compare' | 'join' | 'speech' | 'chart' | 'translate' | 'ask', sources: DataItem[], title?: string): string {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(420, Math.min(620, Math.round(vw * 0.38)));
    const h = Math.max(420, Math.min(780, Math.round(vh * 0.82)));
    const box = placePanel({ width: w, height: h, minWidth: 420, minHeight: 420 });
    const label: Record<string, string> = {
      summarize: t('synthesis.summary'), compare: t('synthesis.comparison'),
      join: t('synthesis.combined'), speech: t('action.speech'),
      chart: t('chart.untitled'), translate: t('synthesis.translation'),
      ask: t('synthesis.answer'),
    };
    const panel: FloatingPanel = {
      id: `panel-synth-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      serviceId: 'astral',
      title: title ?? `${label[action]} · ${t(sources.length === 1 ? 'synthesis.sources_one' : 'synthesis.sources', { count: String(sources.length) })}`,
      items: sources,
      viewMode: 'list', hints: {},
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'synthesis',
      synthesis: { action, markdown: '', sourceIds: sources.map(s => s.id), status: 'streaming' },
    };
    setState('panels', prev => [...prev, panel]);
    setState('nextZ', z => z + 1);
    return panel.id;
  }

  function updateSynthesis(panelId: string, patch: Partial<NonNullable<FloatingPanel['synthesis']>>) {
    setState('panels', p => p.id === panelId, 'synthesis', prev => ({ ...(prev as any), ...patch }));
  }

  function appendSynthesisMarkdown(panelId: string, chunk: string) {
    setState('panels', p => p.id === panelId, 'synthesis', prev => ({
      ...(prev as any),
      markdown: ((prev as any)?.markdown ?? '') + chunk,
    }));
  }

  /** Open a note/todo in its own editable panel. */
  function spawnNotePanel(noteId: string, noteTitle: string, noteContent: string): string {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(380, Math.min(500, Math.round(vw * 0.3)));
    const h = Math.max(350, Math.min(600, Math.round(vh * 0.55)));
    const box = placePanel({ width: w, height: h, minWidth: 380, minHeight: 350 });
    const panel: FloatingPanel = {
      id: `panel-note-${noteId}`,
      serviceId: 'astral',
      title: noteTitle.length > 45 ? noteTitle.slice(0, 42) + '…' : noteTitle,
      items: [{
        id: noteId,
        serviceId: 'astral',
        uadpType: 'uadp:note',
        data: { title: noteTitle, body: noteContent, noteId },
        receivedAt: Date.now(),
      }],
      viewMode: 'list', hints: {},
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'note-editor',
    };
    setState('panels', prev => [...prev, panel]);
    setState('nextZ', z => z + 1);
    return panel.id;
  }

  /**
   * Create a synthesis panel from a uadp:chart item returned by the agent's
   * visualize tool. The item already has a markdown field in the exact format
   * that ChartView's parseChartBlock expects.
   */
  function spawnChartPanelFromAgent(item: DataItem): string {
    const d = item.data as any;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(460, Math.min(620, Math.round(vw * 0.38)));
    const h = Math.max(440, Math.min(780, Math.round(vh * 0.78)));
    const box = placePanel({ width: w, height: h, minWidth: 460, minHeight: 440 });
    const panel: FloatingPanel = {
      id: `panel-chart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      serviceId: 'astral',
      title: `${t('chart.untitled')} · ${d.title ?? t('common.untitled')}`,
      items: [],
      viewMode: 'list', hints: {},
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'synthesis',
      synthesis: {
        action: 'chart',
        markdown: d.markdown,
        sourceIds: [],
        status: 'done',
      },
    };
    setState('panels', prev => [...prev, panel]);
    setState('nextZ', z => z + 1);
    return panel.id;
  }

  /**
   * Spawn a new browser FloatingPanel. Each panel is its own browser tab —
   * the webview is positioned by Rust at the placeholder div bounds inside
   * BrowserPanelBody. No top-level BrowserView needed.
   *
   * `opts.id` names the panel, which is also its browser tab id. Developer
   * mode needs that: an agent's `open_tab` is answered by Rust with the id it
   * chose, and resolves only when a webview of exactly that id exists. A panel
   * that already has the id is returned as-is rather than duplicated.
   */
  function spawnBrowserPanel(
    url: string = searchHome(),
    opts: {
      id?: string;
      profile?: TabProfile;
      /** Where the new panel goes (canvas px) and its size, instead of the placement rules: a tab pulled out of a strip (#214). */
      rect?: { x: number; y: number; width: number; height: number };
    } = {},
  ): string {
    // A tab (of any panel) already has this id: it is that tab.
    if (opts.id && (state.panels.some((p) => p.id === opts.id) || findPanelOfTab(state.panels, opts.id))) return opts.id;
    // Same single placement path as every other spawner. It used to centre a
    // fixed 900x650 on the *window* (`innerWidth`), but panels live in
    // `.astral-canvas`, which is shorter (topbar, input bar) and narrower (chat
    // sidebar): on a ~1200px window the page ended up under the input bar.
    const box = opts.rect ?? placePanel({ width: 900, height: 650, minWidth: 480, minHeight: 360 });
    const { x, y, width: w, height: h } = box;
    const id = opts.id ?? newBrowserTabId();
    const panel: FloatingPanel = {
      id,
      serviceId: 'browser',
      title: t('panel.browser'),
      items: [],
      viewMode: 'list',
      hints: {},
      x,
      y,
      width: w,
      height: h,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'browser',
      browserUrl: url,
      ...(opts.profile && !isDefaultProfile(opts.profile) ? { browserProfile: opts.profile } : {}),
    };
    setState('panels', (prev) => [...prev, panel]);
    setState('nextZ', (z) => z + 1);
    return id;
  }

  /**
   * Replace a browser panel's tabs and the shown one (#214). The store-level
   * write only: `store/browser-tabs.ts` decides what the list becomes and hands
   * the webviews over. `browserUrl` follows the first tab, so an older build
   * reading the session opens the panel on a page it had.
   */
  function setBrowserTabs(panelId: string, tabs: BrowserTabEntry[], activeTabId: string) {
    setState('panels', (p) => p.id === panelId && p.kind === 'browser', produce((p) => {
      p.browserTabs = tabs.map((t) => ({ ...t }));
      p.activeTabId = activeTabId;
      if (tabs[0]) p.browserUrl = tabs[0].url;
    }));
  }

  /**
   * Spawn a streaming service as a panel **filling the canvas**, and say which
   * panel it is.
   *
   * ## Why it opens filled rather than centred at 900×650
   *
   * Because a postage-stamp Crunchyroll would fail the request this feature
   * answers. *"tiene que abrirse como componente de astral"* is about it
   * feeling like the app's own surface, and a DRM player in a small clipped
   * child webview is the plausible place for that to disappoint — so the
   * default is the whole content area and shrinking to a panel is the gesture
   * the user chooses, not the one they have to undo. `StreamingPanelBody` draws
   * the labelled way back.
   *
   * ## Why `canvasSize()` and not `innerWidth - <a guess>`
   *
   * `lib/canvas-bounds.ts` measures `.astral-canvas`, which is the element
   * panels are positioned inside, so `(0, 0)` plus that size is exactly the
   * content area with no arithmetic about sidebars that are user-resizable and
   * can be closed. For this surface the precision is load-bearing rather than
   * tidy: the mounted webview is hidden outright when its frame overhangs the
   * canvas horizontally (`StreamingPanelBody`'s `syncBounds`, which is
   * `BrowserPanelBody`'s rule and exists because narrowing a native webview
   * reflows the page into a squished layout). A 30px overshoot from a guessed
   * sidebar width would therefore not look slightly wrong — the player would
   * not be on screen at all.
   *
   * No URL is taken or stored. `serviceId` is one of Rust's eight and the only
   * thing the frontend may hand `streaming_app_mount`.
   */
  function spawnStreamingPanel(serviceId: string, name: string): string {
    const canvas = canvasSize();
    const id = `streaming-${serviceId}-${Date.now()}`;
    const panel: FloatingPanel = {
      id,
      serviceId: `streaming:${serviceId}`,
      title: name,
      items: [],
      viewMode: 'list',
      hints: {},
      x: 0,
      y: 0,
      width: canvas.width,
      height: canvas.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'streaming',
      streamingServiceId: serviceId,
    };
    setState('panels', (prev) => [...prev, panel]);
    setState('nextZ', (z) => z + 1);
    return id;
  }

  /**
   * Open a local app plugin's panel, or bring its existing one forward — one
   * panel per plugin, like one per streaming service.
   */
  function openPluginPanel(pluginId: string, name: string): string {
    const existing = state.panels.find((p) => p.kind === 'plugin' && p.pluginId === pluginId);
    if (existing) {
      if (existing.hidden) showPanel(existing.id);
      if (existing.minimized) toggleMinimize(existing.id);
      bringToFront(existing.id);
      return existing.id;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(380, Math.min(520, Math.round(vw * 0.32)));
    const h = Math.max(420, Math.min(680, Math.round(vh * 0.7)));
    const box = placePanel({ width: w, height: h, minWidth: 360, minHeight: 360 });
    const panel: FloatingPanel = {
      id: `plugin-${pluginId}-${Date.now()}`,
      serviceId: `plugin:${pluginId}`,
      title: name,
      items: [],
      viewMode: 'list',
      hints: {},
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'plugin',
      pluginId,
    };
    setState('panels', (prev) => [...prev, panel]);
    setState('nextZ', (z) => z + 1);
    return panel.id;
  }

  /**
   * Open the Tests panel, or bring the existing one forward — there is one.
   * Narrow and placed by `placePanel` like a plugin panel, so the run's
   * browser panel (centred, 900 wide) can sit beside it while the user
   * watches the clicks.
   */
  function openTestsPanel(title: string): string {
    const existing = state.panels.find((p) => p.kind === 'tests');
    if (existing) {
      if (existing.hidden) showPanel(existing.id);
      if (existing.minimized) toggleMinimize(existing.id);
      bringToFront(existing.id);
      return existing.id;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(400, Math.min(560, Math.round(vw * 0.34)));
    const h = Math.max(440, Math.min(760, Math.round(vh * 0.8)));
    const box = placePanel({ width: w, height: h, minWidth: 380, minHeight: 400 });
    const panel: FloatingPanel = {
      id: `tests-${Date.now()}`,
      serviceId: 'astral:tests',
      title,
      items: [],
      viewMode: 'list',
      hints: {},
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'tests',
    };
    setState('panels', (prev) => [...prev, panel]);
    setState('nextZ', (z) => z + 1);
    return panel.id;
  }

  /** Open the Local services panel (#172), or bring the existing one forward. */
  function openServicesPanel(title: string): string {
    const existing = state.panels.find((p) => p.kind === 'services');
    if (existing) {
      if (existing.hidden) showPanel(existing.id);
      if (existing.minimized) toggleMinimize(existing.id);
      bringToFront(existing.id);
      return existing.id;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(400, Math.min(560, Math.round(vw * 0.34)));
    const h = Math.max(440, Math.min(760, Math.round(vh * 0.8)));
    const box = placePanel({ width: w, height: h, minWidth: 380, minHeight: 400 });
    const panel: FloatingPanel = {
      id: `services-${Date.now()}`,
      serviceId: 'astral:services',
      title,
      items: [],
      viewMode: 'list',
      hints: {},
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'services',
    };
    setState('panels', (prev) => [...prev, panel]);
    setState('nextZ', (z) => z + 1);
    return panel.id;
  }

  /** Open the Requests panel (#173), or bring the existing one forward. */
  function openRequestsPanel(title: string): string {
    const existing = state.panels.find((p) => p.kind === 'requests');
    if (existing) {
      if (existing.hidden) showPanel(existing.id);
      if (existing.minimized) toggleMinimize(existing.id);
      bringToFront(existing.id);
      return existing.id;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const w = Math.max(560, Math.min(1000, Math.round(vw * 0.62)));
    const h = Math.max(440, Math.min(760, Math.round(vh * 0.8)));
    const box = placePanel({ width: w, height: h, minWidth: 520, minHeight: 400 });
    const panel: FloatingPanel = {
      id: `requests-${Date.now()}`,
      serviceId: 'astral:requests',
      title,
      items: [],
      viewMode: 'list',
      hints: {},
      x: box.x, y: box.y, width: box.width, height: box.height,
      minimized: false,
      zIndex: state.nextZ,
      kind: 'requests',
    };
    setState('panels', (prev) => [...prev, panel]);
    setState('nextZ', (z) => z + 1);
    return panel.id;
  }

  /**
   * Bring a saved session back, with every claim of "in progress" dropped.
   *
   * A panel is persisted verbatim, and two of its fields describe work that
   * only exists inside a running process: `refresh.status === 'pending'` is
   * waiting on a watchdog that died with the window, and
   * `synthesis.status === 'streaming'` is waiting on a token stream that will
   * never emit again. Restored as-is they are claims nothing can ever settle —
   * a reload control that spins forever and a synthesis panel that says it is
   * thinking for the rest of the session. That is the precise shape of "looks
   * like a hung app", and it is worse than an error, because an error ends.
   *
   * Both become their honest resting state instead. A pending refresh becomes
   * no refresh at all: the items are intact, `refreshedAt` already says when
   * they arrived, and a failure notice about a request the user abandoned by
   * closing the app is noise rather than news. A streaming synthesis becomes an
   * error, because unlike the refresh it *did* lose something — whatever was
   * still being written — and the panel's existing error face is already the
   * right way to say so.
   */
  function restorePanels(panels: FloatingPanel[], nextZ?: number) {
    const takenTabs = new Set<string>();
    setState(
      'panels',
      persistablePanels(panels).map((panel) => {
        const next = { ...panel };
        // A snap read back from disk is checked, not trusted.
        const snap = parsePanelSnap(next.snap);
        if (snap) next.snap = snap;
        else {
          delete next.snap;
          delete next.preSnap;
        }
        // A saved intended rect is checked, not trusted.
        const pc = next.preClamp as Record<string, unknown> | undefined;
        if (pc && !(['x', 'y', 'width', 'height'] as const).every((k) => typeof pc[k] === 'number' && Number.isFinite(pc[k]))) delete next.preClamp;
        if (next.kind === 'browser') {
          const profile = parseTabProfile(next.browserProfile);
          if (profile) next.browserProfile = profile;
          else delete next.browserProfile;
          // Tabs read back from disk are checked, not trusted (#214); a tab id
          // an earlier panel already holds is dropped, so one webview never
          // has two panels.
          const tabs = parseSavedTabs(next.browserTabs, takenTabs);
          if (tabs) {
            next.browserTabs = tabs;
            next.activeTabId = tabs.some((tab) => tab.id === next.activeTabId) ? next.activeTabId : tabs[0]!.id;
            next.browserUrl = tabs[0]!.url;
          } else {
            delete next.browserTabs;
            delete next.activeTabId;
          }
          for (const tab of tabs ?? [{ id: next.id }]) takenTabs.add(tab.id);
        }
        if (next.refresh?.status === 'pending') delete next.refresh;
        if (next.synthesis?.status === 'streaming') {
          next.synthesis = {
            ...next.synthesis,
            status: 'error',
            error: t('synthesis.interrupted'),
          };
        }
        return next;
      }),
    );
    if (nextZ) setState('nextZ', nextZ);
    // The window may not be the size the layout was saved at.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        relayoutSnapped(canvasSize());
        // Only against a measured canvas: a guessed size would shrink panels for nothing.
        const measured = measuredCanvasSize();
        if (measured) clampToCanvas(measured, null);
      });
    }
  }

  return {
    get panels() { return state.panels; },
    get nextZ() { return state.nextZ; },
    addRawData,
    beginArrival,
    endArrival,
    beginRefresh,
    failRefresh,
    clearRefresh,
    setPanelLanguage,
    applyTranslatedItems,
    spawnNotePanel,
    spawnBrowserPanel,
    setBrowserTabs,
    spawnStreamingPanel,
    openPluginPanel,
    openTestsPanel,
    openServicesPanel,
    openRequestsPanel,
    restorePanels,
    bringToFront,
    movePanel,
    resizePanel,
    snapPanel,
    clearSnap,
    preSnapSize,
    setSnapDivider,
    relayoutSnapped,
    clampToCanvas,
    toggleMinimize,
    hidePanel,
    showPanel,
    closePanel,
    setViewMode,
    clear,
    spawnDetailPanel,
    spawnSynthesisPanel,
    updateSynthesis,
    appendSynthesisMarkdown,
    // Legacy compat
    get items() { return state.panels.flatMap(p => p.items); },
    get filter() { return null; },
    get filteredItems() { return state.panels.flatMap(p => p.items); },
    setFilter(_id: string | null) {},
  };
}

/**
 * Turn a response body into the panel's items.
 *
 * Which part of the body holds them is not decided here any more: `readItemList`
 * owns that, and owns it jointly with the Rust agent, because a client that finds
 * fewer objects than the agent described is how a 20-item newspaper became one
 * row of envelope metadata under a line claiming twenty results.
 */
function extractItems(serviceId: string, data: unknown): DataItem[] {
  const { objects } = readItemList(data);
  return objects.map((r: any, i) => ({
    id: `${serviceId}-${Date.now()}-${i}`,
    serviceId,
    uadpType: r?.uadp_type || detectType(r),
    data: r as Record<string, unknown>,
    receivedAt: Date.now(),
  }));
}

function detectType(d: any): string {
  if (!d || typeof d !== 'object') return 'unknown';
  if (d.uadp_type) return d.uadp_type;
  if (d.video_url || d.stream_url) return 'video';
  if (d.amount !== undefined || d.balance !== undefined) return 'transaction';
  if (d.body && d.author) return 'post';
  if (d.title && d.artist) return 'track';
  if (d.price !== undefined) return 'product';
  if (d.subject && d.sender) return 'email';
  return 'generic';
}

/**
 * The size a turn's panels are planned around.
 *
 * Only the stacked fallback reads it — every tiled cell is sized from the canvas,
 * and each panel is then fitted into its cell with its *own* request, so a
 * synthesis panel and a service panel in the same row keep their own characters.
 * The numbers mirror `addRawData`'s own, because a multi-service turn is what
 * this plans for and service panels are what it creates: a comfortable half of
 * the canvas, and the 360×320 floor the spawner has always used.
 */
function arrivalRequest(canvas: Size): PanelRequest {
  return {
    width: Math.min(620, Math.round(canvas.width * 0.5)),
    height: Math.round(canvas.height * 0.86),
    minWidth: 360,
    minHeight: 320,
  };
}

/** Use service hints to pick the best view mode — driven by manifest, not hardcoded */
function hintsToViewMode(hints: RenderHints, _items: DataItem[]): FloatingPanel['viewMode'] {
  const dv = hints.default_view;
  if (dv === 'timeline' || dv === 'list') return 'list';
  if (dv === 'grid' || dv === 'cards') return 'cards';
  if (dv === 'carousel') return 'carousel';
  if (dv === 'table') return 'table';
  // Default to list — the FloatingPanel will auto-render based on content type anyway
  return 'list';
}

let tabSeq = 0;
/**
 * A fresh browser tab id, in the shape Rust's tab ids take (`browser-<ms>-<n>`).
 * The counter keeps two ids made in the same millisecond apart (⌘T pressed
 * twice, a group of tabs split at once).
 */
export function newBrowserTabId(): string {
  tabSeq = (tabSeq + 1) % 1000;
  return `browser-${Date.now()}-${Math.floor(Math.random() * 1000)}${tabSeq}`;
}

export const dataStore = createDataStore();
