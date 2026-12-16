import { focusPanel, clearPanelFocus, isPanelFocused } from '../../store/panel-focus';
import '../../store/page-focus';
import { type Component, type JSX, Show, For, Suspense, lazy, createSignal, createMemo, createEffect, createUniqueId, onCleanup, onMount } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { FloatingPanel as PanelType, DataItem } from '../../store/data';
import { dataStore } from '../../store/data';
import { searchHome } from '../../store/search-engine';
import { cartStore } from '../../store/cart';
import { selectionStore, draggingPanelId, setDraggingPanelId, setResizingPanelId, beginPanelExit, endPanelExit, panelDropTargetId, setPanelDropTargetId } from '../../store/selection';
import { notesStore } from '../../store/notes';
import { runAgentAction } from '../../lib/agent-action';
import { setSnapPreview, snapArmed, snapPreview } from '../../store/arrangement';
import { snapPanelTo } from '../../lib/arrange-actions';
import { snapRect, snapTargetAt } from '../../lib/panel-arrangement';
import { unsnapGeometry } from '../../lib/panel-snap';
import { canvasOrigin, canvasSize } from '../../lib/canvas-bounds';
import { interceptEmbeddedLinks, routeLink } from '../../lib/link-router';
import { sanitizeArticleHtml } from '../../lib/article-html';
import ArrangeMenu from './ArrangeMenu';
import { workspaceOpen, setWorkspaceOpen } from '../../store/workspace';
import { t } from '../../i18n';
import { isTauri } from '../../lib/platform';
import { videoEmbedBase, youtubeEmbedUrl } from '../../lib/video-embed';
import { playableChannel } from '../../lib/minitv-source';
import { openMiniTv } from '../../store/minitv';
import { SERVICE_COLORS, inferDataSource, type UadpObject } from '@astral/uadp-core';
import {
  AstralComponent,
  AstralSectionsView,
  defaultConfigs,
  hasAstralSections,
  ObjectLinks,
  providerIdentity,
  resolveComponent,
  ServiceNavigation,
  ServiceThemedRegion,
  UnknownComponent,
  type NavDestination,
  type ObjectLink,
} from '@astral/uadp-renderer';
import {
  askForDestination,
  contentLanguagesFromReport,
  panelMenu,
  reloadPanelIntent,
  REFRESH_TIMEOUT_MS,
} from '../../lib/service-navigation';
import { ContentLanguageBadge } from '../../lib/ContentLanguageBadge';
import {
  objectNotice,
  reportNotice,
  requestTranslation,
  withOriginalText,
  type ContentLanguageReport,
} from '../../lib/content-language';
import { elevatedAuthorized } from '../../store/content-language';
import { motionReduced, serviceTheme, textSize } from '../../store/render-prefs';
import { agentStatus } from '../../store/agent-status';
import { createDeferredVisibility } from '../../lib/deferred-visibility';
import { AgenticRenderStrip } from './AgenticRender';
// Speech has exactly one owner. A panel that imports `lib/tts` directly is a
// panel `stopSpeaking()` cannot reach — which is how two languages ended up
// talking over each other.
import { speak as speakAloud, stopSpeaking } from '../../store/voice';
import { SourceBadge, sourceBadgeTitle } from './SourceBadge';
import { UadpInspector, InspectorDemoBar } from './UadpInspector';
import { demoMode } from '../../store/demoMode';
import { browserStore, useBrowserBlocker } from '../../store/browser';
import { isDetached } from '../../store/tabwin';
import { releasedOutside } from '../../lib/panel-detach';
import { ComparisonTableView } from './ComparisonTableView';
import { parseComparisonTable } from '../../lib/comparison-table';
import { BrowserPanelBody } from '../browser/BrowserPanelBody';
import { BrowserTabStrip } from '../browser/BrowserTabStrip';
import { activeTabOf, isTabGroupDrop, panelTabs } from '../../lib/browser-tabs';
import { AnchoredPopover } from '../dev/AnchoredPopover';
import { detachTab, groupPanels, groupRefusalFor, isGroupDrop, newTab, panelDisplayTitle, panelMeta, panelTooltip } from '../../store/browser-tabs';
import { Favicon } from '../browser/Favicon';
import { StreamingPanelBody } from '../streaming/StreamingPanelBody';
import { PluginPanelBody } from '../plugins/PluginPanelBody';
// Loaded when first shown, so they stay out of the startup bundle (as the dialogs in App.tsx).
/** How far (px) a snapped panel must be dragged before it leaves its slot and its group. */
const SNAP_UNLINK_DISTANCE = 8;

const TestsPanelBody = lazy(() => import('../tests/TestsPanelBody'));
const LocalServicesPanel = lazy(() => import('../dev/LocalServicesPanel'));
const RequestsPanel = lazy(() => import('../dev/RequestsPanel'));
import { DevActivityBanner, DevAgentDot, DevShareToggle, DevUploadNotice } from '../dev/DevMcpPanelChrome';
import { devmcpEnabled } from '../../store/devmcp';
import { errorCounts } from '../../store/devtools-errors';
import { openResourcesView } from '../../store/resources';
import { isDefaultProfile } from '../../lib/browser-profile';
import { isPrivateProfile } from '../../lib/private-browsing';
import { planHeader, type HeaderItem } from '../../lib/panel-header-layout';
import { ProfileBadge, ResourceChip, profileName, resourceChipLabel, resourceChipShown } from '../dev/PanelResourceChrome';
import BrowserDevMenu, { type OverflowEntry } from '../dev/BrowserDevMenu';
const ErrorInboxPopover = lazy(() => import('../dev/ErrorInbox').then((m) => ({ default: m.ErrorInboxPopover })));
const ErrorBadge = lazy(() => import('../dev/ErrorInbox').then((m) => ({ default: m.ErrorBadge })));
import { streamingStore } from '../../store/streaming';
import { language } from '../../store/language';
import { registerLocalPlayer, reportLocalPlayer } from '../../store/streaming-media';
import { gatewayFetch } from '../../lib/gateway-fetch';
import { gatewayRefusalMessage } from '../../lib/gateway-refusal';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format-locale';
import { AlertTriangleIcon, HeartIcon, MessageCircleIcon, BookmarkIcon, EyeIcon, PackageIcon, RepeatIcon, RepeatOneIcon, CheckIcon, SparkleIcon, StarFilledIcon } from '../../lib/icons';

/** Compute transition/transform/opacity for panel enter/exit animations. */
function panelTransitionStyles(
  exit: 'none' | 'minimize' | 'hide',
  entered: boolean,
  dragging: boolean,
  resizing: boolean,
  panelX: number,
): Record<string, string> {
  // Exit: close to sidebar — fly to top-left where sidebar lives
  if (exit === 'hide') {
    return {
      transition: 'transform 350ms cubic-bezier(0.32, 0, 0.67, 0), opacity 300ms ease',
      transform: `scale(0.05) translateX(${-panelX - 200}px) translateY(-100px)`,
      opacity: '0',
    };
  }
  // Exit: minimize — no transform, just let height transition handle it
  if (exit === 'minimize') {
    return {
      transition: 'height 300ms cubic-bezier(0.32, 0, 0.67, 0), opacity 250ms ease',
      transform: 'scale(1)',
      opacity: '1',
    };
  }
  // Entrance: scale up from slightly small
  if (!entered) {
    return { transition: 'none', transform: 'scale(0.88)', opacity: '0' };
  }
  // Normal state
  return {
    transition: dragging || resizing
      ? 'none'
      : 'left 300ms cubic-bezier(0.22, 1, 0.36, 1), top 300ms cubic-bezier(0.22, 1, 0.36, 1), width 300ms cubic-bezier(0.22, 1, 0.36, 1), height 300ms cubic-bezier(0.22, 1, 0.36, 1), transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease, border-radius 300ms ease',
    transform: 'scale(1)',
    opacity: '1',
  };
}

/**
 * Normalize a panel item into the UADP object shape the renderers expect.
 *
 * `DataItem` keeps the payload in `data` and the type alongside it; every
 * renderer wants one object with the guaranteed base fields present. Shared by
 * the per-item path and the grouped Astral service view so both see exactly the
 * same object — including `ext`, which the grouping reads.
 */
function toUadpObject(item: DataItem): UadpObject {
  const data = item.data;
  return {
    ...data,
    uadp_type: item.uadpType,
    uadp_version: (data.uadp_version as string) ?? '1.0',
    id: (data.id as string) ?? item.id,
    ts: (data.ts as number) ?? item.receivedAt,
    label: (data.label ?? data.title ?? data.name ?? data.subject ?? '') as string,
    ext: (data.ext as Record<string, unknown>) ?? {},
  };
}

/**
 * Two decimals on a money amount, as every money call site in this file already
 * asked for. Deliberately NOT `maximumFractionDigits`: rounding an amount is a
 * decision about the value, and this sweep only changes how it is written.
 */
const MONEY_DIGITS: Intl.NumberFormatOptions = { minimumFractionDigits: 2 };

interface Props { panel: PanelType }

const FloatingPanel: Component<Props> = (props) => {
  const [dragging, setDragging] = createSignal(false);
  const [resizing, setResizing] = createSignal(false);
  const [maximized, setMaximized] = createSignal(false);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal('');
  /** "How is this rendered?" — the UADP inspector overlay for this panel. */
  const [inspectorOpen, setInspectorOpen] = createSignal(false);
  const [exitAnim, setExitAnim] = createSignal<'none' | 'minimize' | 'hide'>('none');
  // A panel unmounted mid-exit must not leave its id marked as exiting.
  onCleanup(() => endPanelExit(props.panel.id));
  const focused = () => isPanelFocused(props.panel.id) && !props.panel.minimized;
  createEffect(() => { if (props.panel.minimized || props.panel.hidden) clearPanelFocus(props.panel.id); });
  onCleanup(() => clearPanelFocus(props.panel.id));
  const [entered, setEntered] = createSignal(false);
  /** Drop-target highlight: shown when another panel is dragged over this one. */
  const isDropTarget = () => panelDropTargetId() === props.panel.id;
  /**
   * Motion: hasMounted controls the new CSS entrance animation.
   * false → apply .panel-entering class (400ms slide-from-left).
   * true  → class removed, normal drag/resize transitions resume.
   */
  const [hasMounted, setHasMounted] = createSignal(false);
  /** Motion: error shake on this specific panel. */
  const [isShakingPanel, setIsShakingPanel] = createSignal(false);

  /* ── Content language (§19) ─────────────────────────────────────────
     A translation is in flight, and which items are currently showing the
     service's own words instead of the translation. Both are per panel and per
     session: neither is a fact about the data, only about what is on screen. */
  const [translating, setTranslating] = createSignal(false);
  const [showingOriginal, setShowingOriginal] = createSignal<readonly string[]>([]);

  const toggleOriginal = (itemId: string, show: boolean) =>
    setShowingOriginal((prev) =>
      show ? (prev.includes(itemId) ? prev : [...prev, itemId]) : prev.filter((id) => id !== itemId),
    );

  /**
   * The language the panel's content is in, per §19.5 — and null when nothing
   * said so. Null is a refusal, not a gap to fill: translating FROM a guessed
   * source is how a Portuguese feed gets labelled "translated from Spanish".
   */
  /**
   * The service's declared theme block, verbatim and unvalidated.
   *
   * `ai_hints.rendering.theme` as the manifest published it — the resolver is the
   * trust boundary and validates it itself, so nothing is checked on the way in.
   */
  const declaredTheme = createMemo<unknown>(
    () => (props.panel.declaredHints?.rendering as Record<string, unknown> | undefined)?.theme,
  );

  /**
   * Whether the attribution header belongs on screen.
   *
   * Shown when there is a publisher to name, and whenever the service declared a
   * theme — in that second case the header is what unlocks the surface, so it
   * must be present even if the manifest's `provider` is too vague to identify
   * (the reader then sees "Unidentified source" and the service gets no surface,
   * which is the incentive working as designed).
   *
   * Suppressed only when the region is a pure pass-through: no identity to state
   * and nothing declared that could be painted. A header saying nothing above
   * content styled by nobody is noise, and noise is what teaches people to skip
   * the header that matters.
   */
  const attributable = createMemo(
    () => providerIdentity(props.panel.provider) !== null || declaredTheme() !== undefined,
  );

  /** Is there anything to say about this panel's content language at all? */
  const hasLanguageNotice = createMemo(
    () => reportNotice(props.panel.language).kind !== 'none',
  );

  /* ── Navigation (§18) ───────────────────────────────────────────────── */

  /**
   * Who to name in the navigation tooltips.
   *
   * The identified publisher when the manifest says who it is, the panel's own
   * title otherwise. Never the raw `serviceId`: "ask orbit for this" is not a
   * sentence, and the identity shown in the attribution header is the one the
   * reader has already been given.
   */
  const serviceName = createMemo(
    () => providerIdentity(props.panel.provider)?.name ?? props.panel.title,
  );

  // A browser panel is named by its page: the <title>, else the host without `www.`.
  // With tabs (#214), the shown tab's.
  const headerTitle = () => panelDisplayTitle(props.panel);

  /**
   * The service's map of itself, as far as it published one.
   *
   * Built from the manifest's `navigation` when a transport forwards it, and
   * from the `links` every response already carries when none does.
   */
  const menu = createMemo(() => panelMenu(props.panel, language()));

  /** The menu is a panel-level statement, so it stays out of detail spawns. */
  const [navOpen, setNavOpen] = createSignal(false);

  /**
   * Press a destination the service published.
   *
   * This now marks the panel as being asked again, and that is the whole point
   * of the change: mechanically a destination press and a reload are the same
   * gesture — both compose a question about this service and submit it as the
   * user's own turn — and until now only one of them said so. Pressing a menu
   * entry put a question into the chat and left the canvas looking exactly as
   * it had a moment earlier, with no way to tell that anything had been set in
   * motion.
   *
   * Reusing `panel.refresh` rather than inventing a second kind of busy buys
   * three things that already work: the header control reads as active, the
   * watchdog admits after `REFRESH_TIMEOUT_MS` that nothing came back, and the
   * failure notice names the service and the time of the content still on
   * screen. The content itself is untouched throughout — a reader halfway down
   * a page does not lose it because they pressed something.
   */
  const activateDestination = (destination: NavDestination): void => {
    setNavOpen(false);
    armRefresh();
    askForDestination(serviceName(), destination);
  };

  /**
   * The way out of the page's own bar and into Astral's list of everything.
   *
   * The themed bar is one scrolling row and a service can publish more places
   * than fit in one; this is what the button at the end of it does. It opens
   * the strip that is already here — the same `ServiceMenu`, drawn vertically
   * in Astral's tokens — rather than a second list that could drift from it.
   */
  const showAllDestinations = (): void => {
    setNavOpen(true);
  };

  /**
   * A single object's own links, shown only when the panel IS one object.
   *
   * In a feed the same `related` pair repeats under every card; the
   * destinations that matter service-wide are in the menu instead.
   */
  const soleItem = createMemo(() => (props.panel.items.length === 1 ? props.panel.items[0] : null));

  const activateObjectLink = (link: ObjectLink): void => {
    askForDestination(serviceName(), link);
  };

  /* ── Reload ─────────────────────────────────────────────────────────── */

  /**
   * Whether asking again is a meaningful thing to do for this panel.
   *
   * Only where a service answered: a note, a synthesis, a browser tab and a
   * webview are not things a publisher can be asked for again.
   */
  const reloadable = createMemo(() => {
    const kind = props.panel.kind;
    if (kind && kind !== 'data' && kind !== 'detail') return false;
    return props.panel.items.length > 0;
  });

  const refreshing = createMemo(() => props.panel.refresh?.status === 'pending');

  /**
   * The same fact as `refreshing()`, held back so it cannot flash.
   *
   * The header's spinning control follows `refreshing()` directly — it is a
   * control that was just pressed and it should react on the press. The strip
   * is a band of chrome that pushes the body down, and one frame of that on a
   * turn that resolves instantly is a jolt, not information.
   */
  const loadingStrip = createDeferredVisibility(refreshing);

  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Mark this panel as waiting on the service, and start the watchdog.
   *
   * The three gestures that ask a service for this panel again — reload, "ask
   * the publisher in {language}", and pressing a destination in its menu —
   * were three copies of these five lines, which is how the third one ended up
   * without them. A function declaration rather than a `const` so the
   * destination handler defined above can call it.
   *
   * It drops `showingOriginal`. That flag points at a translation stamp on
   * objects that are about to be replaced; carrying it across would leave the
   * panel claiming to show "the service's own words instead of the
   * translation" over text that was never translated. A false provenance claim
   * is exactly what §19.7 exists to prevent, so the honest move is to forget it
   * and let the fresh objects speak for themselves.
   */
  function armRefresh(): void {
    setShowingOriginal([]);
    dataStore.beginRefresh(props.panel.id);
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      // The client cannot see inside the turn: the agent may have answered in
      // chat without calling this service at all. Rather than spin forever, say
      // plainly that nothing came back — the content is untouched either way.
      dataStore.failRefresh(props.panel.id, 'timeout');
    }, REFRESH_TIMEOUT_MS);
  }

  /**
   * Ask the service for this panel again.
   *
   * What it does NOT do is as deliberate as what it does: it does not clear the
   * items, the language report or the publisher. Everything on screen stays
   * readable until a better answer arrives, and if none ever does the only
   * change is a line in the margin saying so.
   */
  function reloadPanel(): void {
    if (refreshing()) return;
    armRefresh();
    reloadPanelIntent(serviceName(), menu().current?.label ?? props.panel.title);
  }

  onCleanup(() => {
    if (refreshTimer) clearTimeout(refreshTimer);
  });

  /**
   * Ask the publisher for this in another language, instead of asking a model.
   *
   * Only ever offered for a language the service DECLARED it publishes, so this
   * is a request for the author's own words — no token spend, no translation
   * stamp, nothing approximated. Mechanically it is a reload carrying a
   * one-turn `Accept-Language`: the app's own language is untouched, because
   * wanting one panel in French is not a decision to read Astral in French.
   */
  function askServiceInLanguage(tag: string): void {
    if (refreshing()) return;
    armRefresh();
    reloadPanelIntent(serviceName(), menu().current?.label ?? props.panel.title, tag);
  }

  const contentLang = (): string | null => {
    const report = props.panel.language;
    return report?.served ?? report?.content_language ?? report?.body_lang ?? null;
  };

  /**
   * The user asked for a translation of what is on screen.
   *
   * One cheap call over the objects already fetched — not a replay of the turn —
   * and the panel keeps showing the untranslated content whatever happens. A
   * failure is written back into the report so the badge can say WHY rather than
   * leaving the click looking ignored.
   *
   * `to` is the user's choice of target, and absent means the language Astral
   * itself is in — which is what the single Translate button has always meant
   * and still does.
   */
  async function translatePanel(to?: string): Promise<void> {
    const from = contentLang();
    if (!from || translating()) return;
    const report: ContentLanguageReport = props.panel.language ?? { state: 'unknown' };
    setTranslating(true);
    try {
      const result = await requestTranslation({
        serviceId: props.panel.serviceId,
        objects: props.panel.items.map((i) => i.data),
        from,
        ...(to ? { to } : {}),
        ...(elevatedAuthorized(props.panel.serviceId) ? { authorizeElevated: true } : {}),
      });
      if (!result.error) {
        dataStore.applyTranslatedItems(props.panel.id, result.objects);
        // The objects now carry their own stamp, so the per-item badge takes
        // over; the panel report keeps the counters for the tooltip.
        dataStore.setPanelLanguage(props.panel.id, { ...report, translation: result.translation });
        return;
      }
      // An elevated service is a consent problem, not a failure: §19.8 puts
      // privacy before cost, and the user has to authorise that service by name.
      // Astral does not authorise it on their behalf from a generic click.
      dataStore.setPanelLanguage(props.panel.id, {
        ...report,
        translation:
          result.error === 'elevated_service'
            ? { ...result.translation, skipped: 'elevated_service' }
            : {
                ...result.translation,
                failed: result.error === 'quota_exhausted' ? 'quota' : 'error',
              },
      });
    } finally {
      setTranslating(false);
    }
  }
  // Entrance animation via signal instead of CSS class (avoids animation-fill-mode conflicts)
  setTimeout(() => setEntered(true), 20);
  let dragStart = { x: 0, y: 0, px: 0, py: 0 };
  let resizeStart = { x: 0, y: 0, w: 0, h: 0 };
  let savedPos = { x: 0, y: 0, w: 0, h: 0 };
  let searchRef: HTMLInputElement | undefined;
  let cleanupDrag: (() => void) | null = null;
  let cleanupResize: (() => void) | null = null;
  const panelUnlisteners: UnlistenFn[] = [];

  onMount(() => {
    // Remove entrance class after animation completes (keeps drag/resize unaffected)
    const mountTimer = setTimeout(() => setHasMounted(true), 500);

    // Motion: agent:error — shake this panel when the error references its panel/service id
    if (isTauri()) {
      listen<{ panel_id?: string; service_id?: string; message?: string }>('agent:error', (e) => {
        const payload = e.payload as any;
        const targetId = payload?.panel_id || payload?.service_id;
        // Shake this panel if the error targets it by panel_id or service_id
        if (targetId && (targetId === props.panel.id || targetId === props.panel.serviceId)) {
          setIsShakingPanel(true);
          setTimeout(() => setIsShakingPanel(false), 320);
          // A reload waiting on this service just got its answer, and the
          // answer is "no". Say so now instead of making the user wait out the
          // watchdog — with the agent's own words, which are more use than
          // anything this component could compose.
          dataStore.failRefresh(props.panel.id, 'agent', payload?.message);
        }
      }).then((u) => { panelUnlisteners.push(u); });
    }

    onCleanup(() => clearTimeout(mountTimer));
  });

  onCleanup(() => {
    if (cleanupDrag) cleanupDrag();
    if (cleanupResize) cleanupResize();
    panelUnlisteners.forEach((fn) => fn());
  });

  const color = () => SERVICE_COLORS[props.panel.serviceId] || '#FF7A3D';
  /**
   * This panel's tab id in Developer mode (`devmcp/mod.rs`), `null` when it
   * is not a tab: a browser panel's own id, a mounted streaming service's
   * `streaming-app-<svc>` once Rust has mounted it.
   */
  const devTabId = (): string | null =>
    props.panel.kind === 'browser'
      ? activeTabOf(props.panel)
      : props.panel.kind === 'streaming'
        ? streamingStore.tabId(props.panel.id)
        : null;

  /**
   * The UADP inspector only makes sense where there is a UADP object behind the
   * pixels: data panels and single-item drill-downs. Synthesis, notes, browser
   * and webview panels render something Astral (or the web) produced, not
   * something a service sent.
   */
  const inspectable = createMemo(() => {
    const kind = props.panel.kind;
    if (kind && kind !== 'data' && kind !== 'detail') return false;
    return props.panel.items.length > 0;
  });

  const inspectorVisible = createMemo(() => inspectorOpen() && inspectable() && !props.panel.minimized);

  // Native browser webviews paint above all HTML — hide them while the
  // inspector is up, the same way every other overlay in the app does.
  // It lives inside this panel, whose own rect is already a hole for the browser
  // panels behind it where the platform masks (#185), so it need not block there.
  useBrowserBlocker(`inspector:${props.panel.id}`, inspectorVisible, { maskable: true });

  // Filter items by search query
  const filteredItems = createMemo(() => {
    const q = searchQuery().toLowerCase().trim();
    if (!q) return props.panel.items;
    return props.panel.items.filter(item => {
      const d = item.data;
      const text = [
        d.title, d.name, d.label, d.body, d.body_text, d.content, d.caption,
        d.description, d.subject, d.summary, d.headline,
        typeof d.artist === 'object' ? (d.artist as any)?.name : d.artist,
        typeof d.author === 'object' ? (d.author as any)?.name || (d.author as any)?.handle : d.author,
        typeof d.channel === 'object' ? (d.channel as any)?.name : d.channel,
        typeof d.album === 'object' ? (d.album as any)?.name : d.album,
        typeof d.from === 'object' ? `${(d.from as any)?.name} ${(d.from as any)?.address}` : d.from,
        typeof d.sender === 'object' ? (d.sender as any)?.name : d.sender,
        ...(Array.isArray(d.tags) ? d.tags as string[] : []),
        d.category, d.merchant_name, d.merchant, d.folder,
      ].filter(Boolean).join(' ').toLowerCase();
      return text.includes(q);
    });
  });

  // Auto-detect content type from data
  // Content type driven by UADP type + hints — zero hardcoded service IDs
  const contentType = createMemo(() => {
    const items = props.panel.items;
    if (items.length === 0) return 'empty';
    const hints = props.panel.hints;
    const category = (hints.category || '') as string;

    // 0. Detect from uadp_type directly (most reliable)
    const uType = items[0]?.uadpType;
    if (uType === 'uadp:video') return 'video';
    if (uType === 'uadp:title') return 'vod';
    if (uType === 'uadp:product') return 'product';
    if (uType === 'uadp:article' || uType === 'uadp:news' || uType === 'uadp:blog_post') return 'article';
    // Informational types — the five Astral's own service publishes, and any
    // other service that uses them. Each has a real renderer in
    // `uadp-renderer`, and none of them is an article.
    //
    // This line is the fix for eleven paragraphs of the manifesto rendering as
    // eleven rows reading "Read →". `uadp:content_section` carries `heading`
    // and `body_md`, never `title` or `summary`; it fell through to rule 3
    // below, where `d.body_md` means "article", and the article list then drew
    // the two fields it does not have. Naming the type here, before any
    // shape-sniffing, is the difference between dispatching on what a thing IS
    // and guessing from which keys it happens to carry.
    if (
      uType === 'uadp:content_section' ||
      uType === 'uadp:feature' ||
      uType === 'uadp:flow_step' ||
      uType === 'uadp:knowledge_panel' ||
      uType === 'uadp:download'
    ) {
      return 'generic';
    }
    if (uType === 'uadp:media_post' || uType === 'uadp:reel' || uType === 'uadp:story') return 'pulse';
    if (uType === 'uadp:conversation' || uType === 'uadp:message' || uType === 'uadp:inbox_summary') return 'chat';
    if (uType === 'uadp:email' || uType === 'uadp:email_thread') return 'email';
    if (uType === 'uadp:calendar_event') return 'calendar';
    if (uType === 'uadp:food_order' || uType === 'uadp:restaurant') return 'food';
    if (uType === 'uadp:ride' || uType === 'uadp:transport' || uType === 'uadp:route') return 'rides';

    // 1. Category from manifest (most reliable — the service tells us what it is)
    if (category.includes('messaging') || category.includes('chat')) return 'chat';
    if (category.includes('calendar') || category.includes('schedule') || category.includes('agenda')) return 'calendar';
    if (category.includes('food') || category.includes('delivery') || category.includes('restaurant')) return 'food';
    if (category.includes('transport') || category.includes('ride') || category.includes('taxi')) return 'rides';
    if (category.includes('banking') || category.includes('finance')) return 'finance';
    if (category.includes('music') || category.includes('audio')) return 'music';
    if (category.includes('vod') || category.includes('movie') || category.includes('series')) return 'vod';
    if (category.includes('visual_social') || category.includes('instagram') || category.includes('tiktok')) return 'pulse';
    if (category.includes('video') || category.includes('stream')) return 'video';
    if (category.includes('social') || category.includes('reading_social') || category.includes('twitter')) return 'social';
    if (category.includes('commerce') || category.includes('shop') || category.includes('market')) return 'product';
    if (category.includes('email')) return 'email';
    if (category.includes('news') || category.includes('blog') || category.includes('article')) return 'article';

    // 2. Rendering hints (secondary signal)
    if (hints.track_card || hints.playlist_card) return 'music';
    if (hints.video_card || hints.thumbnail_display === 'prominent') return 'video';
    if (hints.transaction_list || hints.currency_format) return 'finance';
    if (hints.product_grid || hints.price_highlight) return 'product';

    // 3. Last resort: detect from data shape (unknown services without hints)
    const d = items[0].data;
    if (d.balance !== undefined) return 'finance';
    if (d.artist || d.album) return 'music';
    if (d.saves !== undefined || d.media_type) return 'pulse';
    if (d.youtube_url || (d.channel && d.views !== undefined)) return 'video';
    if (d.body && d.author) return 'social';
    if (d.price !== undefined) return 'product';
    if (d.subject && d.sender) return 'email';
    if (d.body_md || d.body_markdown || d.headline) return 'article';
    return 'generic';
  });

  /* ── Header budget (#163) ──────────────────────────────────────────────
   *
   * The header measures itself with a ResizeObserver (one callback per size
   * change, never per frame) and `planHeader` decides, from that width alone,
   * which badges shrink to an icon and which move into the `⋯` menu. The
   * widths below are the badges' designed sizes; the planner is pure and
   * tested in `lib/panel-header-layout.test.ts`. */
  let headerRef: HTMLDivElement | undefined;
  const [headerWidth, setHeaderWidth] = createSignal(props.panel.width);
  const [inboxOpen, setInboxOpen] = createSignal(false);
  onMount(() => {
    if (!headerRef || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width;
      if (typeof w === 'number' && w > 0 && Math.round(w) !== headerWidth()) setHeaderWidth(Math.round(w));
    });
    observer.observe(headerRef);
    onCleanup(() => observer.disconnect());
  });

  const isBrowser = () => props.panel.kind === 'browser';
  const hasSourceBadge = () =>
    props.panel.kind !== 'streaming' &&
    props.panel.kind !== 'plugin' &&
    props.panel.kind !== 'tests' && props.panel.kind !== 'services' && props.panel.kind !== 'requests' &&
    inferDataSource(props.panel.serviceId) !== 'unknown';
  const headerItems = createMemo<HeaderItem[]>(() => {
    const items: HeaderItem[] = [];
    const tab = devTabId();
    const live = devmcpEnabled() && !props.panel.minimized;
    if (isBrowser() && live && tab) items.push({ id: 'ai', full: 98, compact: 30 });
    if (isBrowser() && live && errorCounts(tab).total > 0) items.push({ id: 'errors', full: 44, compact: 44 });
    if (isBrowser() && !isDefaultProfile(props.panel.browserProfile)) items.push({ id: 'profile', full: 104, compact: 26 });
    if (hasSourceBadge()) items.push({ id: 'source', full: 70, compact: 26 });
    if ((isBrowser() || props.panel.kind === 'streaming') && live && resourceChipShown(tab)) items.push({ id: 'memory', full: 78, compact: 30 });
    return items;
  });
  /** Everything in the header that is not a badge and never moves, in px. */
  const headerFixed = createMemo(() => {
    let buttons = 3; // service indicator, minimize, close
    if (menu().count > 0 && !props.panel.minimized) buttons += 1;
    if (reloadable()) buttons += 1;
    if (inspectable()) buttons += 1;
    if (props.panel.kind !== 'streaming' && props.panel.kind !== 'plugin' && props.panel.kind !== 'tests' && props.panel.kind !== 'services' && props.panel.kind !== 'requests') buttons += 1; // search
    if (!props.panel.minimized && !maximized()) buttons += 1; // arrange
    if (props.panel.kind !== 'streaming') buttons += 1; // maximize
    const count = props.panel.kind !== 'streaming' && props.panel.kind !== 'plugin' && props.panel.kind !== 'tests' && props.panel.kind !== 'services' && props.panel.kind !== 'requests' ? 30 : 0;
    return 20 + 16 + count + buttons * 24;
  });
  const menuAlways = () => isBrowser() && !props.panel.minimized;
  const headerPlan = createMemo(() => planHeader(headerWidth(), headerFixed(), headerItems(), menuAlways()));
  const compactItem = (id: HeaderItem['id']) => headerPlan().compact.has(id);
  const movedItem = (id: HeaderItem['id']) => headerPlan().overflow.has(id);
  const overflowEntries = createMemo<OverflowEntry[]>(() => {
    const out: OverflowEntry[] = [];
    const tab = devTabId();
    if (movedItem('errors')) {
      const c = errorCounts(tab);
      out.push({ id: 'errors', label: t('devmenu.errors_item', { total: String(c.total), unseen: String(c.unseen) }), onSelect: () => setInboxOpen(true) });
    }
    if (movedItem('profile')) out.push({ id: 'profile', label: t('devmenu.profile_current', { profile: profileName(props.panel.browserProfile) }) });
    if (movedItem('source')) {
      out.push({
        id: 'source',
        label: sourceBadgeTitle(inferDataSource(props.panel.serviceId), (props.panel.items[0]?.data as { derived?: unknown } | undefined)?.derived),
      });
    }
    if (movedItem('memory')) out.push({ id: 'memory', label: resourceChipLabel(tab), onSelect: () => openResourcesView(tab) });
    return out;
  });

  /**
   * Geometry drag — the one that carries a rectangle.
   *
   * Unchanged in its mechanics (raw mouse events, as before) and extended with
   * edge snapping. Three decisions worth stating:
   *
   *   • **The canvas box is measured once, at mousedown.** A drag that outlives
   *     a window resize is not a real scenario, and `canvasSize()` is a
   *     `getBoundingClientRect` — doing it on every mousemove would put a layout
   *     read in the frame loop of the one interaction that has to stay smooth.
   *   • **Snapping is proposed, never applied, until mouseup.** The panel keeps
   *     following the cursor the whole time; only the preview changes. A panel
   *     that jumps into position while you are still holding it takes away the
   *     ability to change your mind, which is the entire value of a preview.
   *   • **Alt suppresses it.** Someone will want a panel exactly where they put
   *     it, including two pixels from an edge, and a snap you cannot refuse is
   *     a snap people learn to dread. There is no modifier on touch, which is
   *     fine: `snapTargetAt` simply never sees `enabled: false` there.
   */
  function onDragStart(e: MouseEvent) {
    if (maximized()) return;
    e.preventDefault();
    dataStore.bringToFront(props.panel.id);
    setDragging(true);
    setDraggingPanelId(props.panel.id);
    dragStart = { x: e.clientX, y: e.clientY, px: props.panel.x, py: props.panel.y };
    // Where the drag began, for the drag-out gesture (#165): `dragStart` moves
    // when a snapped panel is pulled free.
    const grabbed = { x: e.clientX, y: e.clientY, px: props.panel.x, py: props.panel.y };
    const canvas = canvasSize();
    const origin = canvasOrigin();
    // A snapped panel stays in its slot (and linked) until the pointer has
    // clearly gone somewhere else; a click on the header must not unsnap it.
    let leftSlot = !props.panel.snap;
    let lastEv: MouseEvent | null = null;
    let frame = 0;
    // Zones are recomputed once per frame, not once per mousemove: the panel
    // follows the pointer every event, only the preview is throttled.
    const updatePreview = () => {
      frame = 0;
      const ev = lastEv;
      if (!ev || !leftSlot) return;
      const point = { x: ev.clientX - origin.x, y: ev.clientY - origin.y };
      const target = snapTargetAt(point, canvas, { enabled: !ev.altKey });
      const rect = target ? snapRect(target, canvas) : null;
      setSnapPreview(target && rect ? { target, rect, panelId: props.panel.id } : null);
      // A snap wins over a drop (see dropOnto): no drop target while one is armed.
      setPanelDropTargetId(target ? null : panelUnder(point, props.panel.id));
    };
    const onMove = (ev: MouseEvent) => {
      if (!leftSlot) {
        if (Math.hypot(ev.clientX - dragStart.x, ev.clientY - dragStart.y) < SNAP_UNLINK_DISTANCE) return;
        leftSlot = true;
        const pre = dataStore.preSnapSize(props.panel.id) ?? { width: props.panel.width, height: props.panel.height };
        const pointer = { x: ev.clientX - origin.x, y: ev.clientY - origin.y };
        const box = unsnapGeometry(pointer, props.panel, pre, canvas);
        dataStore.clearSnap(props.panel.id);
        dataStore.resizePanel(props.panel.id, box.width, box.height);
        dragStart = { x: ev.clientX, y: ev.clientY, px: box.x, py: box.y };
      }
      dataStore.movePanel(props.panel.id, dragStart.px + ev.clientX - dragStart.x, dragStart.py + ev.clientY - dragStart.y);
      lastEv = ev;
      if (!frame) frame = requestAnimationFrame(updatePreview);
    };
    const onUp = (ev: MouseEvent) => {
      // The last move may still be waiting for its frame: settle it so the drop
      // applies what the user last saw.
      if (frame) {
        cancelAnimationFrame(frame);
        updatePreview();
      }
      const armed = snapPreview();
      const dropOn = panelDropTargetId();
      setSnapPreview(null);
      setPanelDropTargetId(null);
      setDragging(false);
      setDraggingPanelId(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      cleanupDrag = null;
      // Released outside Astral's window: the page moves to a window of its own
      // (#165). The panel goes back to where it was grabbed, so "Return to
      // canvas" finds it there. Only a live browser panel, and only a real drag.
      if (
        isBrowser() && !props.panel.minimized && browserStore.isOpen(activeTabOf(props.panel)) &&
        releasedOutside({
          x: ev.clientX, y: ev.clientY,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          travelled: Math.hypot(ev.clientX - grabbed.x, ev.clientY - grabbed.y),
        })
      ) {
        dataStore.movePanel(props.panel.id, grabbed.px, grabbed.py);
        // With tabs (#214) only the shown one goes; it gets a panel of its own first.
        void detachTab(activeTabOf(props.panel)).catch((err) => console.warn('[tabwin] detach failed:', err));
        return;
      }
      // After the drag flags are cleared, so the move animates into place rather
      // than teleporting — `panelTransitionStyles` suppresses transitions while
      // `dragging` is true.
      if (armed && armed.panelId === props.panel.id) snapPanelTo(props.panel.id, armed.target);
      else if (dropOn && dropOn !== props.panel.id) dropOnto(props.panel.id, dropOn);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    cleanupDrag = () => {
      if (frame) cancelAnimationFrame(frame);
      setSnapPreview(null);
      setPanelDropTargetId(null);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }

  function onResizeStart(e: MouseEvent) {
    e.preventDefault(); e.stopPropagation(); setResizing(true);
    // Resizing by the corner grip is a hand-resize: the panel leaves its group.
    dataStore.clearSnap(props.panel.id);
    setResizingPanelId(props.panel.id);
    resizeStart = { x: e.clientX, y: e.clientY, w: props.panel.width, h: props.panel.height };
    const onMove = (ev: MouseEvent) => dataStore.resizePanel(props.panel.id, resizeStart.w + ev.clientX - resizeStart.x, resizeStart.h + ev.clientY - resizeStart.y);
    const onUp = () => { setResizing(false); setResizingPanelId(null); window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); cleanupResize = null; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    cleanupResize = () => { setResizingPanelId(null); window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }

  /**
   * Fill the canvas, or go back to where the panel was.
   *
   * ## Why the size is measured and not `innerWidth - 290`
   *
   * It used to be `window.innerWidth - 290, window.innerHeight - 140`, and every
   * term in that is a guess `lib/canvas-bounds.ts` already exists to remove: the
   * chat sidebar is user-resizable between 260 and 560, defaults to 320, and can
   * be closed entirely, and the Workspace sidebar opens on the *left* and was
   * never in the arithmetic at all. `canvasSize()` measures `.astral-canvas` —
   * the element panels are positioned inside — so `(0, 0)` plus that size is
   * exactly the content area, whatever the sidebars are doing.
   *
   * For the two kinds that hold a **native child webview** this stopped being a
   * tidiness argument. `BrowserPanelBody` and `StreamingPanelBody` hide their
   * webview outright when its frame overhangs the canvas horizontally by more
   * than 8px, because narrowing a native webview reflows the embedded page into
   * a squished layout. With the default 320px chat sidebar the old guess
   * overshot by 30px — so maximizing a panel with a webview in it did not look
   * slightly wrong, it made the page disappear and replaced it with the "paused"
   * card. Measuring makes that overshoot zero.
   */
  function toggleMaximize() {
    if (maximized()) {
      dataStore.movePanel(props.panel.id, savedPos.x, savedPos.y);
      dataStore.resizePanel(props.panel.id, savedPos.w, savedPos.h);
      setMaximized(false);
    } else {
      savedPos = { x: props.panel.x, y: props.panel.y, w: props.panel.width, h: props.panel.height };
      dataStore.clearSnap(props.panel.id);
      const canvas = canvasSize();
      dataStore.movePanel(props.panel.id, 0, 0);
      dataStore.resizePanel(props.panel.id, canvas.width, canvas.height);
      dataStore.bringToFront(props.panel.id);
      setMaximized(true);
    }
  }

  // Private browsing (#213): a browser panel on the ephemeral profile gets the violet frame.
  const isPrivate = () => props.panel.kind === 'browser' && isPrivateProfile(props.panel.browserProfile);

  /** The panel's page lives in its own window (#165). A browser panel is detached only with its one tab. */
  const detached = () => {
    if (props.panel.kind !== 'browser') return isDetached(props.panel.id);
    const tabs = panelTabs(props.panel);
    return tabs.length === 1 && isDetached(tabs[0]!.id);
  };

  /** A browser panel dropped on another one: the panel it may join as a tab, while the question is open. */
  const [groupAsk, setGroupAsk] = createSignal<string | null>(null);
  /** Two data panels dropped on each other: the panel the AI may combine this one with, while the question is open. */
  const [aiAsk, setAiAsk] = createSignal<string | null>(null);
  const groupAskTarget = () => {
    const id = groupAsk();
    return id ? dataStore.panels.find((p) => p.id === id) : undefined;
  };
  const aiAskTarget = () => {
    const id = aiAsk();
    return id ? dataStore.panels.find((p) => p.id === id) : undefined;
  };
  const answerGroupAsk = (join: boolean) => {
    const target = groupAsk();
    setGroupAsk(null);
    if (join && target && dataStore.panels.some((p) => p.id === target)) setTimeout(() => groupPanels(props.panel.id, target), 0);
  };
  const answerAiAsk = (combine: boolean) => {
    const target = aiAsk();
    setAiAsk(null);
    if (!combine || !target) return;
    const src = dataStore.panels.find((p) => p.id === props.panel.id);
    const dst = dataStore.panels.find((p) => p.id === target);
    if (!src || !dst) return;
    const sources = [...src.items, ...dst.items].slice(0, 20);
    if (sources.length >= 2) runAgentAction('join', sources).catch(() => {});
  };

  /**
   * The panel dropped on (#214, and the AI join before it): the topmost shown panel under the pointer, other
   * than the dragged one. Canvas coordinates.
   */
  function panelUnder(point: { x: number; y: number }, dragged: string): string | null {
    const src = dataStore.panels.find((p) => p.id === dragged);
    const hit = dataStore.panels
      // Only pairs a drop can act on: two browser panels (tabs) or two panels with items (AI join).
      // A browser panel next to any other kind is only a move: no target, no overlay.
      .filter((p) => (isTabGroupDrop(src, p) || (src?.kind !== 'browser' && p.kind !== 'browser' && (src?.items.length ?? 0) > 0 && p.items.length > 0)))
      .filter((p) => p.id !== dragged && !p.hidden && !(p.kind === 'browser' ? panelTabs(p).length === 1 && isDetached(panelTabs(p)[0]!.id) : isDetached(p.id)))
      .filter((p) => point.x >= p.x && point.x <= p.x + p.width && point.y >= p.y && point.y <= p.y + (p.minimized ? 36 : p.height))
      .sort((a, b) => b.zIndex - a.zIndex)[0];
    return hit?.id ?? null;
  }

  /**
   * Drop one panel on another. Two browser panels: the dragged one's tabs join the target (#214), unless their
   * profiles differ (the overlay said so). Two panels with items: ask, then the AI join. Not while a snap is armed: panels sit
   * 10px from the canvas edge, so a drag into an edge zone passes over whatever is parked there, and "merge
   * these two" and "put this panel in the left half" are far apart; the snap has a preview, so it wins.
   * After the dragged panel's own mouseup: grouping closes that panel, and its drag must have ended first.
   */
  function dropOnto(srcId: string, targetId: string): void {
    if (isGroupDrop(srcId, targetId)) {
      // The user may only be moving the panel: ask before it joins the other one's tabs.
      if (!groupRefusalFor(srcId, targetId)) setGroupAsk(targetId);
      return;
    }
    const srcPanel = dataStore.panels.find((p) => p.id === srcId);
    const dstPanel = dataStore.panels.find((p) => p.id === targetId);
    // A browser panel next to another kind, or an empty panel, is only a move. Otherwise ask first.
    if (!srcPanel || !dstPanel || srcPanel.kind === 'browser' || dstPanel.kind === 'browser') return;
    if (srcPanel.items.length === 0 || dstPanel.items.length === 0) return;
    setAiAsk(targetId);
  }

  /**
   * A browser panel dragged onto this browser panel joins it as tabs (#214);
   * any other pair keeps the AI join. `refused` when their profiles differ.
   */
  const dropKind = (): 'group' | 'refused' | 'join' => {
    const src = draggingPanelId();
    if (!src || !isGroupDrop(src, props.panel.id)) return 'join';
    return groupRefusalFor(src, props.panel.id) ? 'refused' : 'group';
  };

  return (
    <div data-private-panel={isPrivate() ? 'true' : undefined} style={{
      position: 'absolute',
      left: `${props.panel.x}px`, top: `${props.panel.y}px`,
      width: `${props.panel.width}px`,
      height: props.panel.minimized ? '36px' : `${props.panel.height}px`,
      "z-index": props.panel.zIndex,
      background: 'var(--panel-bg)',
      "backdrop-filter": 'var(--panel-blur)',
      "-webkit-backdrop-filter": 'var(--panel-blur)',
      border: `1px solid ${isPrivate() ? 'var(--private-border)' : focused() ? 'var(--panel-focus-ring)' : maximized() ? color() + '40' : 'var(--border-default)'}`,
      "border-radius": maximized() ? '0' : '10px',
      overflow: 'hidden', display: detached() ? 'none' : 'flex', "flex-direction": 'column',
      // The ring is border-colour plus a box-shadow glow: width never changes,
      // so the native webview bounds do not move.
      "box-shadow": maximized()
        ? (focused() ? 'inset 0 0 0 2px var(--panel-focus-glow)' : 'none')
        : `${focused() ? '0 0 0 3px var(--panel-focus-glow), ' : ''}0 8px 32px rgba(0,0,0,0.5)`,
      "transform-origin": exitAnim() === 'hide' ? 'top left' : 'center center',
      // During entrance animation (!hasMounted), suppress inline transform so CSS
      // .panel-entering animation runs unimpeded. Exit animations always override.
      ...(() => {
        const ts = panelTransitionStyles(exitAnim(), entered(), dragging(), resizing(), props.panel.x);
        if (!hasMounted() && exitAnim() === 'none') {
          // Let the CSS animation own transform+opacity during entrance window
          return { transition: 'none' };
        }
        return ts;
      })(),
    }}
      class={`astral-floating-panel${!hasMounted() ? ' panel-entering' : ''}${isShakingPanel() ? ' panel-error-shake' : ''}`}
      data-panel-id={props.panel.id}
      // Busy, not empty: everything inside is still readable and still true —
      // it is the previous answer, while a newer one is being asked for.
      aria-busy={refreshing() ? 'true' : undefined}
      ref={(el) => {
        // Capture phase: inner handlers that stop propagation must not skip it.
        el.addEventListener('pointerdown', () => focusPanel(props.panel.id), true);
      }}
      onFocusIn={() => focusPanel(props.panel.id)}
      onMouseDown={() => dataStore.bringToFront(props.panel.id)}
    >
      {/* Drop-to-merge overlay — suppressed while a snap is armed, for the reason
          given on the mouseup handler above. */}
      <Show when={isDropTarget() && !snapArmed()}>
        <div data-drop-overlay={dropKind()} style={{
          position: 'absolute',
          inset: '0',
          'border-radius': 'inherit',
          border: `2px solid ${dropKind() === 'refused' ? 'var(--text-muted)' : '#FF7A3D'}`,
          'box-shadow': dropKind() === 'refused' ? 'none' : '0 0 0 4px rgba(255,122,61,0.18), inset 0 0 32px rgba(255,122,61,0.10)',
          'z-index': '200',
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          'pointer-events': 'none',
          animation: 'actionbar-in 150ms ease',
        }}>
          <div style={{
            display: 'flex',
            'align-items': 'center',
            gap: '6px',
            padding: '8px 14px',
            background: 'rgba(14,10,24,0.90)',
            border: '1px solid rgba(255,122,61,0.45)',
            'border-radius': '10px',
            'backdrop-filter': 'blur(10px)',
          }}>
            <Show
              when={dropKind() === 'join'}
              fallback={
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={dropKind() === 'refused' ? 'currentColor' : '#FF7A3D'} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style={{ color: 'var(--text-muted)' }}>
                  {dropKind() === 'refused' ? <><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></> : <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M3 7l2-3h6l2 3" /></>}
                </svg>
              }
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FF7A3D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 3v12a4 4 0 004 4h8M18 3v6" />
                <path d="m14 7 4-4 4 4" />
              </svg>
            </Show>
            <span style={{ 'font-size': '12px', 'font-weight': '600', color: dropKind() === 'refused' ? 'var(--text-secondary)' : '#FF7A3D' }}>
              {t(dropKind() === 'group' ? 'panel.drop_to_group' : dropKind() === 'refused' ? 'panel.drop_refused_profile' : 'panel.drop_to_merge')}
            </span>
          </div>
        </div>
      </Show>
      <Show when={groupAsk() && headerRef && groupAskTarget()}>
        <AnchoredPopover
          anchor={headerRef!}
          role="alertdialog"
          label={t('panel.group_ask_title')}
          width={300}
          trapFocus
          onClose={() => answerGroupAsk(false)}
          attrs={{ 'data-group-ask': '' }}
        >
          <div style={{ padding: '12px', display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
            <div style={{ 'font-size': 'var(--font-ui)', 'font-weight': '600', color: 'var(--text-primary)' }}>{t('panel.group_ask_title')}</div>
            <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              {t('panel.group_ask_body', { target: panelDisplayTitle(groupAskTarget()!) })}
            </div>
            <div style={{ display: 'flex', gap: '6px', 'justify-content': 'flex-end' }}>
              <button type="button" data-group-ask-move onClick={() => answerGroupAsk(false)} style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)', color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', padding: '4px 10px' }}>
                {t('panel.group_ask_move')}
              </button>
              <button type="button" data-group-ask-join onClick={() => answerGroupAsk(true)} style={{ background: 'var(--accent)', border: '1px solid var(--accent)', 'border-radius': 'var(--radius-md)', color: 'var(--accent-contrast, #fff)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', 'font-weight': '600', padding: '4px 10px' }}>
                {t('panel.group_ask_join')}
              </button>
            </div>
          </div>
        </AnchoredPopover>
      </Show>
      <Show when={aiAsk() && headerRef && aiAskTarget()}>
        <AnchoredPopover
          anchor={headerRef!}
          role="alertdialog"
          label={t('panel.ai_ask_title')}
          width={300}
          trapFocus
          onClose={() => answerAiAsk(false)}
          attrs={{ 'data-ai-ask': '' }}
        >
          <div style={{ padding: '12px', display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
            <div style={{ 'font-size': 'var(--font-ui)', 'font-weight': '600', color: 'var(--text-primary)' }}>{t('panel.ai_ask_title')}</div>
            <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              {t('panel.ai_ask_body', { target: panelDisplayTitle(aiAskTarget()!) })}
            </div>
            <div style={{ display: 'flex', gap: '6px', 'justify-content': 'flex-end' }}>
              <button type="button" data-ai-ask-move onClick={() => answerAiAsk(false)} style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)', color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', padding: '4px 10px' }}>
                {t('panel.group_ask_move')}
              </button>
              <button type="button" data-ai-ask-combine onClick={() => answerAiAsk(true)} style={{ background: 'var(--accent)', border: '1px solid var(--accent)', 'border-radius': 'var(--radius-md)', color: 'var(--accent-contrast, #fff)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', 'font-weight': '600', padding: '4px 10px' }}>
                {t('panel.ai_ask_combine')}
              </button>
            </div>
          </div>
        </AnchoredPopover>
      </Show>

      {/* Header */}
      <div ref={headerRef} data-tour="panel-header" data-header-width={headerWidth()} data-tip-side={props.panel.kind === 'browser' || props.panel.kind === 'streaming' ? 'above' : undefined} onMouseDown={onDragStart} style={{
        height: '36px', "flex-shrink": '0', display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        padding: '0 10px', background: isPrivate() ? 'var(--private-bg)' : 'var(--surface-1)',
        "border-bottom": props.panel.minimized ? 'none' : `1px solid ${isPrivate() ? 'var(--private-border)' : 'var(--border-subtle)'}`,
        cursor: maximized() ? 'default' : 'grab', "user-select": 'none',
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '8px', "min-width": '0', flex: '1' }}>
          <Favicon
            src={panelMeta(props.panel)?.favicon}
            size={14}
            fallback={<div style={{ width: '8px', height: '8px', "border-radius": '50%', background: color(), "flex-shrink": '0' }} />}
          />
          <span style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-medium)', color: 'var(--text-secondary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }} data-panel-title title={props.panel.kind === 'browser' ? panelTooltip(props.panel) : headerTitle()}>{headerTitle()}</span>
          <DevAgentDot tabId={devTabId()} />
          <Show when={props.panel.kind === 'browser' && !movedItem('profile')}>
            <ProfileBadge profile={props.panel.browserProfile} compact={compactItem('profile')} />
          </Show>
          {/* An item count and a data-source badge are claims about objects a
              service sent. A mounted streaming surface has none — it is a
              native webview, not a UADP answer — so a `0` and a provenance
              chip would both be sentences about nothing. */}
          <Show when={props.panel.kind !== 'streaming' && props.panel.kind !== 'plugin' && props.panel.kind !== 'tests' && props.panel.kind !== 'services' && props.panel.kind !== 'requests'}>
            <span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)', "flex-shrink": '0' }}>
              {searchQuery() ? `${filteredItems().length}/${props.panel.items.length}` : props.panel.items.length}
            </span>
            <SourceBadge
              compact={compactItem('source')}
              source={movedItem('source') ? 'unknown' : inferDataSource(props.panel.serviceId)}
              derived={(props.panel.items[0]?.data as { derived?: unknown } | undefined)?.derived}
            />
          </Show>
        </div>
        <div style={{ display: 'flex', "align-items": 'center', gap: '2px', "flex-shrink": '0' }}>
          {/* Developer mode: share this browser panel with a connected AI.
              Browser panels only — see DevShareToggle. */}
          <Show when={props.panel.kind === 'browser' && !props.panel.minimized}>
            <DevShareToggle tabId={devTabId()} compact={compactItem('ai')} />
          </Show>
          {/* Error Inbox: unseen errors on this tab (store/devtools-errors.ts).
              Hidden at zero and while Developer mode is off. */}
          <Show when={devmcpEnabled() && props.panel.kind === 'browser' && !props.panel.minimized && !movedItem('errors')}>
            <Suspense>
              <ErrorBadge tabId={devTabId()} />
            </Suspense>
          </Show>
          {/* The tab's memory, live (store/resources.ts); opens Resources. */}
          <Show when={devmcpEnabled() && (props.panel.kind === 'browser' || props.panel.kind === 'streaming') && !props.panel.minimized && !movedItem('memory')}>
            <ResourceChip tabId={devTabId()} compact={compactItem('memory')} />
          </Show>
          {/* The `⋯` menu. A browser panel always has it, Developer mode or not:
              open this page in a profile and clear site data live here. Any
              panel gets it when badges did not fit (see the header budget). */}
          <Show when={menuAlways() || overflowEntries().length > 0}>
            <BrowserDevMenu panelId={isBrowser() ? activeTabOf(props.panel) : props.panel.id} accent={color()} siteActions={isBrowser()} extra={overflowEntries()} />
          </Show>
          <Show when={inboxOpen() && devTabId()}>
            <Suspense>
              <ErrorInboxPopover
                tabId={devTabId()!}
                anchor={() => headerRef?.querySelector<HTMLElement>('[data-devmenu-button]') ?? undefined}
                onClose={() => setInboxOpen(false)}
              />
            </Suspense>
          </Show>
          {/* Service indicator */}
          <div class="icon-btn" style={{ width: '20px', height: '20px', opacity: '0.5', cursor: 'default' }} title={props.panel.serviceId}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={color()} stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
              <path d="M8 7h6" /><path d="M8 11h4" />
            </svg>
          </div>
          {/* The service's own map (§18). One button, hidden entirely when the
              service published nowhere to go, so a twenty-item feed pays 22px
              of chrome and nothing more until it is pressed. The count is the
              "there is more here" signal — an icon alone says nothing. */}
          <Show when={menu().count > 0 && !props.panel.minimized}>
            <HdrBtn
              aria-label={t(navOpen() ? 'render.nav.close' : 'render.nav.button')}
              title={t(
                navOpen()
                  ? 'render.nav.close'
                  : menu().count === 1
                    ? 'render.nav.button_tip_one'
                    : 'render.nav.button_tip',
                { service: serviceName(), count: String(menu().count) },
              )}
              active={navOpen()}
              onClick={() => setNavOpen(o => !o)}
            >
              <span style={{ display: 'inline-flex', "align-items": 'center', gap: '3px' }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="m15.5 8.5-2 5-5 2 2-5z" />
                </svg>
                <span class="mono" style={{ "font-size": '9px' }}>{menu().count}</span>
              </span>
            </HdrBtn>
          </Show>
          {/* Ask the service again. Chrome, never inside the themed region: a
              reload button a service can restyle is one it can hide. */}
          <Show when={reloadable()}>
            <HdrBtn
              aria-label={t(refreshing() ? 'panel.reload_busy' : 'panel.reload')}
              title={t(refreshing() ? 'panel.reload_busy' : 'panel.reload_tip', { service: serviceName() })}
              active={refreshing()}
              onClick={reloadPanel}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                style={refreshing() && !motionReduced() ? { animation: 'spin 900ms linear infinite' } : {}}
              >
                <path d="M21 12a9 9 0 1 1-2.6-6.4" />
                <path d="M21 3v6h-6" />
              </svg>
            </HdrBtn>
          </Show>
          {/* UADP inspector — always available on data panels, not just in Demo Mode */}
          <Show when={inspectable()}>
            <HdrBtn
              aria-label={t('inspector.open')}
              title={t('inspector.open')}
              active={inspectorOpen()}
              onClick={() => setInspectorOpen(o => !o)}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/>
                <path d="m9 9 3 6 3-6"/>
              </svg>
            </HdrBtn>
          </Show>
          {/* Nothing to filter on a native webview. The service has its own
              search, inside itself. */}
          <Show when={props.panel.kind !== 'streaming' && props.panel.kind !== 'plugin' && props.panel.kind !== 'tests' && props.panel.kind !== 'services' && props.panel.kind !== 'requests'}>
            <HdrBtn
              aria-label={t(searchOpen() ? 'panel.search_close' : 'panel.search')}
              title={t(searchOpen() ? 'panel.search_close' : 'panel.search_tip')}
              active={searchOpen()}
              onClick={() => { setSearchOpen(o => !o); setTimeout(() => searchRef?.focus(), 50); }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            </HdrBtn>
          </Show>
          {/* Arrange — the keyboard path to everything edge-snapping can do.
              Hidden while minimized (there is no geometry to arrange on a 36px
              strip) and while maximized (the panel already fills the canvas and
              every option would be a surprise). */}
          <Show when={!props.panel.minimized && !maximized()}>
            <ArrangeMenu panelId={props.panel.id} accent={color()} />
          </Show>
          <HdrBtn aria-label={t(props.panel.minimized ? 'panel.restore' : 'panel.minimize')} onClick={() => {
            if (props.panel.minimized) {
              // Restore — just toggle, the height transition in normal styles handles it
              dataStore.toggleMinimize(props.panel.id);
            } else {
              // Minimize — animate height first via the panel element, THEN toggle state
              setExitAnim('minimize');
              beginPanelExit(props.panel.id);
              const el = document.querySelector(`[data-panel-id="${props.panel.id}"]`) as HTMLElement | null;
              if (el) {
                el.style.height = '36px';
                el.style.overflow = 'hidden';
              }
              setTimeout(() => {
                setExitAnim('none');
                dataStore.toggleMinimize(props.panel.id);
                endPanelExit(props.panel.id);
                if (el) { el.style.height = ''; el.style.overflow = ''; }
              }, 300);
            }
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/></svg>
          </HdrBtn>
          {/* Not on a streaming surface, and this is a conflict and not a
              preference. `StreamingPanelBody` has its own labelled Fill/Shrink,
              which moves and resizes the panel *without* setting `maximized` —
              so a user who maximized from here and then shrank from there would
              be left with `maximized() === true` on a panel that no longer
              fills anything, and `onDragStart` refuses to drag a maximized
              panel. One gesture for "fill the content area", and it is the one
              that says so in words. */}
          <Show when={props.panel.kind !== 'streaming'}>
          <button
            class="icon-btn"
            aria-label={maximized() ? t('panel.restore') : t('panel.expand')}
            title={maximized() ? t('panel.restore') : t('panel.expand_fullscreen')}
            onMouseDown={(e: MouseEvent) => e.stopPropagation()}
            onClick={toggleMaximize}
            style={{
              width: '26px', height: '22px', "font-size": 'var(--font-caption)',
              background: maximized() ? `${color()}30` : `${color()}18`,
              border: `1px solid ${color()}55`,
              color: color(),
              "border-radius": '4px',
              transition: 'all 150ms ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = `${color()}38`; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = maximized() ? `${color()}30` : `${color()}18`; }}
          >
            {maximized()
              ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
              : <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
            }
          </button>
          </Show>
          <HdrBtn aria-label={t('panel.close_to_sidebar')} onClick={() => {
            setExitAnim('hide');
            beginPanelExit(props.panel.id);
            setTimeout(() => {
              setExitAnim('none');
              dataStore.hidePanel(props.panel.id);
              endPanelExit(props.panel.id);
              if (!workspaceOpen()) setWorkspaceOpen(true);
            }, 330);
          }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </HdrBtn>
        </div>
      </div>

      {/* Developer mode: an agent is acting on this panel. Chrome in normal
          flow under the header, never over the native webview below it. */}
      <Show when={!props.panel.minimized}>
        <DevActivityBanner tabId={devTabId()} />
        <DevUploadNotice tabId={devTabId()} />
      </Show>

      {/* Content language (§19) — Astral's chrome, deliberately above the body and
          outside every themed region: a statement about whose words these are,
          and in which language, must not be paintable by the service making the
          claim. Absent entirely when the service answered in the user's language,
          because there is then nothing to tell them. */}
      <Show when={!props.panel.minimized && hasLanguageNotice()}>
        <div
          class="astral-chrome astral-chrome-strip"
          style={{
            "padding-block": '5px', "border-bottom": '1px solid var(--border-subtle)',
            background: 'var(--surface-1)',
          }}
        >
          <ContentLanguageBadge
            report={props.panel.language}
            serviceId={props.panel.serviceId}
            serviceName={serviceName()}
            contentLanguages={
              props.panel.contentLanguages ?? contentLanguagesFromReport(props.panel.language)
            }
            translating={translating()}
            onTranslate={contentLang() ? translatePanel : undefined}
            onAskService={askServiceInLanguage}
          />
        </div>
      </Show>

      {/* This panel is being asked again — a reload, a language request, or a
          destination pressed in the service's own menu. Astral's chrome, above
          the body, and strictly additive: every item, the language report and
          the publisher stay exactly where they were, because a reader halfway
          down a page must not lose it to a request that may never come back.
          The full three-step state belongs to a NEW panel, which has nothing to
          lose; here it is one line naming the step in progress.

          Held back by `loadingStrip()` so a turn that resolves immediately
          never puts a line of chrome on screen for one frame — see
          `lib/deferred-visibility.ts` for the two numbers and why. */}
      <Show when={!props.panel.minimized && loadingStrip()}>
        <AgenticRenderStrip status={agentStatus.status} service={serviceName()} />
      </Show>

      {/* A reload that came back with nothing. Astral's chrome, above the body,
          and additive: the panel below is exactly what it was, which is the
          point — a failed refresh must never cost the reader content they could
          still read. It says when what they ARE reading arrived, so "is this
          old?" has an answer even when the new answer never came. */}
      <Show when={!props.panel.minimized && props.panel.refresh?.status === 'failed'}>
        <div
          class="astral-chrome astral-chrome-strip"
          style={{
            display: 'flex', "align-items": 'center', gap: '8px',
            "padding-block": '5px', "border-bottom": '1px solid var(--border-subtle)',
            background: 'var(--surface-1)',
          }}
        >
          <AlertTriangleIcon size={12} style={{ color: 'var(--text-muted)' }} />
          <span style={{ "font-size": '10px', color: 'var(--text-muted)', flex: '1', "min-width": '0' }}>
            {t(
              props.panel.refresh?.reason === 'agent' && props.panel.refresh?.detail
                ? 'panel.reload_failed_detail'
                : 'panel.reload_failed',
              {
                service: serviceName(),
                detail: props.panel.refresh?.detail ?? '',
                when: props.panel.refreshedAt ? formatDateTime(props.panel.refreshedAt) : '',
              },
            )}
          </span>
          <button
            class="icon-btn"
            title={t('panel.reload_failed_dismiss')}
            aria-label={t('panel.reload_failed_dismiss')}
            onClick={() => dataStore.clearRefresh(props.panel.id)}
            style={{ width: '20px', height: '20px', "flex-shrink": '0' }}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </Show>

      {/* The service's map of itself (§18) — Astral's chrome, outside every
          themed region. A menu is a control surface: a publisher that could
          paint it could shape which destination looks like the way out. */}
      <Show when={navOpen() && !props.panel.minimized && menu().count > 0}>
        <ServiceNavigation
          menu={menu()}
          serviceName={serviceName()}
          onActivate={activateDestination}
        />
      </Show>

      {/* Search bar */}
      <Show when={searchOpen() && !props.panel.minimized}>
        <div class="astral-chrome-strip" style={{
          display: 'flex', "align-items": 'center', gap: '6px',
          "padding-block": '4px', "border-bottom": '1px solid var(--border-subtle)',
          background: 'var(--surface-1)',
        }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input
            ref={searchRef}
            type="text"
            placeholder={t('panel.filter')}
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { setSearchQuery(''); setSearchOpen(false); } }}
            style={{
              flex: '1', background: 'transparent', border: 'none', outline: 'none',
              color: 'var(--text-primary)', "font-size": 'var(--font-caption)', "font-family": 'inherit',
            }}
          />
          <Show when={searchQuery()}>
            <button class="icon-btn" onClick={() => setSearchQuery('')} title={t('panel.clear_filter')} aria-label={t('panel.clear_filter')} style={{ width: '18px', height: '18px' }}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          </Show>
        </div>
      </Show>

      {/* Note editor panel */}
      <Show when={props.panel.kind === 'note-editor' && !props.panel.minimized}>
        <NoteEditorBody panel={props.panel} color={color()} />
      </Show>

      {/* Synthesis panel — AI-generated output (summarize/compare/join/speech) */}
      <Show when={props.panel.kind === 'synthesis' && !props.panel.minimized}>
        <SynthesisBody panel={props.panel} color={color()} />
      </Show>

      {/* A 'webview' panel restored from an older build's session store. Nothing
          creates one any more — see LegacyWebviewNotice. */}
      <Show when={props.panel.kind === 'webview' && !props.panel.minimized}>
        <LegacyWebviewNotice url={props.panel.webviewUrl ?? ''} panelId={props.panel.id} />
      </Show>

      {/* Browser panel — each FloatingPanel is its own browser tab.
          Always mounted (never conditionally removed) so the webview persists
          across minimize/restore cycles. The component handles hide/show internally. */}
      <Show when={props.panel.kind === 'browser'}>
        {/* Tabs (#214): one body per tab, each its own webview. Only the shown
            tab's body is drawn; the others keep their webview alive, parked.
            Keyed by tab id, so a reorder never remounts (or reloads) a tab. */}
        <Show when={!props.panel.minimized && panelTabs(props.panel).length > 1}>
          <BrowserTabStrip
            panelId={props.panel.id}
            tabs={panelTabs(props.panel)}
            activeId={activeTabOf(props.panel)}
            private={isPrivate()}
          />
        </Show>
        <For each={panelTabs(props.panel).map((tab) => tab.id)}>
          {(tabId) => (
            <BrowserPanelBody
              panelId={tabId}
              hostId={props.panel.id}
              inactive={activeTabOf(props.panel) !== tabId}
              initialUrl={panelTabs(props.panel).find((tab) => tab.id === tabId)?.url || searchHome()}
              minimized={props.panel.minimized ?? false}
              onResizeStart={onResizeStart}
              onNewTab={panelTabs(props.panel).length === 1 ? () => newTab(props.panel.id) : undefined}
              profile={props.panel.browserProfile}
            />
          )}
        </For>
      </Show>

      {/* A streaming service mounted inside Astral. Same always-mounted rule as
          the browser panel — the webview must survive minimize/restore, or the
          user loses what they were watching to a 36px strip. It is handed the
          service *id* and no URL: Rust owns where a mounted service points
          (`commands/streaming_app.rs`). */}
      <Show when={props.panel.kind === 'streaming' && props.panel.streamingServiceId}>
        <StreamingPanelBody
          panelId={props.panel.id}
          serviceId={props.panel.streamingServiceId!}
          serviceName={props.panel.title}
          minimized={props.panel.minimized ?? false}
          onResizeStart={onResizeStart}
        />
      </Show>

      {/* A local app plugin's panel (docs/Astral_Plugins.md §7): the type's
          default views, fed by the plugin's state and actions through Rust. */}
      <Show when={props.panel.kind === 'plugin' && props.panel.pluginId && !props.panel.minimized}>
        <PluginPanelBody pluginId={props.panel.pluginId!} />
      </Show>

      {/* The saved-tests panel (issue #32). */}
      <Show when={props.panel.kind === 'tests' && !props.panel.minimized}>
        {/* The placeholder fills the body so nothing shifts when the panel arrives. */}
        <Suspense fallback={<div aria-busy="true" style={{ flex: '1', 'min-height': '0' }} />}>
          <TestsPanelBody />
        </Suspense>
      </Show>

      {/* The Local services panel (#172). */}
      <Show when={props.panel.kind === 'services' && !props.panel.minimized}>
        <Suspense fallback={<div aria-busy="true" style={{ flex: '1', 'min-height': '0' }} />}>
          <LocalServicesPanel />
        </Suspense>
      </Show>

      {/* The Requests panel (#173). */}
      <Show when={props.panel.kind === 'requests' && !props.panel.minimized}>
        <Suspense fallback={<div aria-busy="true" style={{ flex: '1', 'min-height': '0' }} />}>
          <RequestsPanel />
        </Suspense>
      </Show>

      {/* Body — auto-renders based on content type */}
      {/* Music and video panels use display:none instead of unmount to keep playback alive when minimized */}
      <Show when={props.panel.kind !== 'synthesis' && props.panel.kind !== 'note-editor' && props.panel.kind !== 'webview' && props.panel.kind !== 'browser' && props.panel.kind !== 'streaming' && props.panel.kind !== 'plugin' && props.panel.kind !== 'tests' && props.panel.kind !== 'services' && props.panel.kind !== 'requests' && (!props.panel.minimized || contentType() === 'music' || contentType() === 'video')}>
        <div style={{ display: props.panel.minimized ? 'none' : 'flex', "flex-direction": 'column', flex: '1', overflow: 'hidden' }}>
        {/* Demo Mode: a discreet strip above the component pointing at the
            protocol data behind it. Hidden outside Demo Mode — the header icon
            is the always-on entry point. */}
        <Show when={demoMode() && inspectable()}>
          <InspectorDemoBar
            uadpType={props.panel.items[0]?.uadpType ?? 'uadp:unknown'}
            color={color()}
            onOpen={() => setInspectorOpen(true)}
          />
        </Show>

        {/* No results + ask Astral */}
        <Show when={contentType() !== 'video' && contentType() !== 'chat' && contentType() !== 'calendar' && contentType() !== 'food' && contentType() !== 'rides' && searchQuery() && filteredItems().length === 0}>
          <div style={{
            display: 'flex', "flex-direction": 'column', "align-items": 'center', "justify-content": 'center',
            padding: '24px 16px', gap: '8px',
          }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="1.5" style={{ opacity: '0.5' }}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            <span style={{ "font-size": 'var(--font-small)', color: 'var(--text-muted)' }}>{t('panel.no_results', { query: searchQuery() })}</span>
            <button
              onClick={() => {
                const text = `search ${props.panel.title.toLowerCase()} for ${searchQuery()}`;
                window.dispatchEvent(new CustomEvent('astral:submit-query', { detail: { text } }));
                setSearchQuery('');
                setSearchOpen(false);
              }}
              title={t('panel.ask_astral_tip')}
              style={{
                padding: '6px 14px', "border-radius": '20px',
                background: `${color()}15`, border: `1px solid ${color()}30`,
                color: color(), cursor: 'pointer', "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)',
                transition: 'all 150ms ease',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = `${color()}25`; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = `${color()}15`; }}
            >
              {t('panel.ask_astral_search', { query: searchQuery() })}
            </button>
          </div>
        </Show>

        {/* Video layout handles its own filtering — always show it */}
        <Show when={contentType() === 'video'}>
          <div style={{ flex: '1', overflow: 'hidden', display: 'flex', "flex-direction": 'column' }}>
            <VideoLayout items={props.panel.items} filterQuery={searchQuery()} color={color()} />
          </div>
        </Show>

        {/* Chat layout — independent, full body */}
        <Show when={contentType() === 'chat'}>
          <div style={{ flex: '1', overflow: 'hidden', display: 'flex', "flex-direction": 'column', "padding-bottom": '4px' }}>
            <ChatLayout items={props.panel.items} filterQuery={searchQuery()} color={color()} />
          </div>
        </Show>

        {/* Calendar layout — independent */}
        <Show when={contentType() === 'calendar'}>
          <div style={{ flex: '1', overflow: 'hidden', display: 'flex', "flex-direction": 'column' }}>
            <CalendarLayout items={props.panel.items} filterQuery={searchQuery()} color={color()} />
          </div>
        </Show>

        {/* Food layout — independent */}
        <Show when={contentType() === 'food'}>
          <div style={{ flex: '1', overflow: 'hidden', display: 'flex', "flex-direction": 'column' }}>
            <FoodLayout items={props.panel.items} filterQuery={searchQuery()} color={color()} />
          </div>
        </Show>

        {/* Rides layout — independent */}
        <Show when={contentType() === 'rides'}>
          <div style={{ flex: '1', overflow: 'hidden', display: 'flex', "flex-direction": 'column' }}>
            <RidesLayout items={props.panel.items} filterQuery={searchQuery()} color={color()} />
          </div>
        </Show>

        <Show when={contentType() !== 'video' && contentType() !== 'chat' && contentType() !== 'calendar' && contentType() !== 'food' && contentType() !== 'rides' && (!searchQuery() || filteredItems().length > 0)}>
        <div style={{ flex: '1', overflow: 'auto' }}>
          {/* Music uses legacy layout (playback state management) */}
          <Show when={contentType() === 'music'}><MusicLayout items={filteredItems()} color={color()} panelId={props.panel.id} /></Show>

          {/* All other types: use AstralComponent ONLY when a real renderer exists, otherwise legacy layouts */}
          {/* Exception: article and product use legacy layouts because they have detail/reading views */}
          <Show when={contentType() !== 'music'}>
            {(() => {
              const items = filteredItems();
              const uadpType = items.length > 0 ? items[0].uadpType : null;
              const hasRegisteredRenderer = uadpType ? resolveComponent(uadpType) !== UnknownComponent : false;

              // Force legacy layouts for types that need detail/interaction views
              const useLegacy = contentType() === 'article' || contentType() === 'product'
                || contentType() === 'finance' || contentType() === 'social' || contentType() === 'pulse'
                || contentType() === 'vod' || contentType() === 'email' || contentType() === 'chat';

              if (hasRegisteredRenderer && !useLegacy) {
                // A feed whose items carry ext.astral.section asked to be grouped:
                // the manifest names a presentation per section (hero, stepper,
                // grid, prose, download list) instead of one card per object.
                // Honouring that is the whole point of publishing render hints.
                const uadpObjects = items.map(toUadpObject);
                const baseConfig = defaultConfigs[items[0]?.uadpType ?? ''] ?? defaultConfigs['uadp:unknown'];

                // §17: the service's declared identity becomes paint here and
                // nowhere else. ONE region for the whole group, never one per
                // card — the attribution header is a security control, and a
                // twenty-post feed with twenty copies of it teaches the reader to
                // stop seeing it, which is the opposite of what it is for.
                // The page's own menu bar rides along with the region (§18 as
                // content). Only on a panel that IS a page: a single-object
                // drill-down is not a page showing you its shape, and a bar of
                // site-wide destinations under one transaction would be the
                // service advertising rather than presenting itself. Astral's
                // own affordance for the same map — the header button and its
                // strip — is unchanged and stays outside this region.
                const pageMenu = () => (soleItem() ? undefined : menu());
                const themed = (children: JSX.Element) => (
                  <ServiceThemedRegion
                    provider={props.panel.provider}
                    theme={declaredTheme()}
                    level={serviceTheme()}
                    textSize={textSize()}
                    density={baseConfig.density}
                    reducedMotion={motionReduced()}
                    showAttribution={attributable()}
                    menu={pageMenu()}
                    onNavigate={activateDestination}
                    onShowAllNavigation={showAllDestinations}
                    // §20.3: the mark as the GATEWAY fetched it, never as the
                    // service serves it. Absent whenever the transport did not
                    // get a proxy URL or the proxy refused the declared mark —
                    // the lockup is then the monogram, which is a complete
                    // rendering of a brand block and not a failure.
                    markSrc={props.panel.markUrl ?? null}
                  >
                    {children}
                  </ServiceThemedRegion>
                );

                if (hasAstralSections(uadpObjects)) {
                  return themed(<AstralSectionsView items={uadpObjects} />);
                }
                return themed(
                  <div style={{ display: 'flex', "flex-direction": 'column', gap: '8px', padding: '8px' }}>
                    <For each={items}>
                      {(item) => {
                        /**
                         * Does this object need a word said about it?
                         *
                         * It used to be "does it carry a translation stamp", which
                         * marked Astral's own translations and nothing else. §19.5
                         * lets a service answer `Content-Language: de` with some
                         * objects still `lang: "en"`, and those have no stamp —
                         * they are the service's own untranslated words — so that
                         * gate hid the one case where the reader most needs the
                         * mark AND the offer. `objectNotice` already answers the
                         * real question (stamp first, then the object's `lang`
                         * against the report), and the badge draws nothing for
                         * `none`; this Show only keeps an empty wrapper off screen.
                         */
                        const noticed = () =>
                          objectNotice(item.data, props.panel.language).kind !== 'none';
                        const original = () => showingOriginal().includes(item.id);
                        // Reading the service's own words back is a copy, never a
                        // mutation, so toggling costs nothing and loses nothing.
                        const uadpObj = () => {
                          const obj = toUadpObject(item);
                          return original() ? withOriginalText(obj) : obj;
                        };
                        const itemConfig = defaultConfigs[item.uadpType] ?? defaultConfigs['uadp:unknown'];
                        const themedConfig = { ...itemConfig, theme: { ...itemConfig.theme, accent: color() } };
                        return (
                          <div style={{ display: 'flex', "flex-direction": 'column', gap: '4px', "min-width": '0' }}>
                            {/* An object that carries its own translation stamp
                                says so next to itself — the stamp outlives the
                                panel report (§19.7). `.astral-chrome` puts
                                Astral's tokens back for this badge alone, because
                                a provenance mark inside a themed region would
                                otherwise be painted by the very service whose
                                wording it is qualifying. */}
                            <Show when={noticed()}>
                              <div class="astral-chrome">
                                <ContentLanguageBadge
                                  item={item.data}
                                  report={props.panel.language}
                                  serviceName={serviceName()}
                                  contentLanguages={
                                    props.panel.contentLanguages ??
                                    contentLanguagesFromReport(props.panel.language)
                                  }
                                  translating={translating()}
                                  // The offer belongs next to the object that needs
                                  // it. When the response matched the request there is
                                  // no panel-level badge to click, so this is the only
                                  // place the `ask` branch can be reached for an object
                                  // the service left in another language. One call
                                  // covers the panel; the gateway skips whatever is
                                  // already in the target language.
                                  onTranslate={contentLang() ? translatePanel : undefined}
                                  showingOriginal={original()}
                                  onToggleOriginal={(show) => toggleOriginal(item.id, show)}
                                />
                              </div>
                            </Show>
                            <AstralComponent data={uadpObj()} config={themedConfig} />
                          </div>
                        );
                      }}
                    </For>
                  </div>,
                );
              }

              // Fallback to legacy layouts — these already work well for video, finance, etc.
              return (
                <>
                  <Show when={contentType() === 'finance'}><FinanceLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'pulse'}><PulseLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'social'}><SocialLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'product'}><ProductLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'vod'}><VodLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'email'}><EmailLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'article'}><ArticleLayout items={items} color={color()} panelId={props.panel.id} /></Show>
                  <Show when={contentType() === 'generic' || contentType() === 'empty'}><GenericLayout items={items} color={color()} /></Show>
                </>
              );
            })()}
          </Show>
        </div>
        </Show>

        {/* One object's own `links[]` (§18). Mounted here — below every layout
            rather than inside one — so it works the same whether the body came
            from the sections view, a card renderer or a legacy layout, and it
            is Astral's chrome for the same reason the menu is: half these chips
            leave the app for a web page and the other half spend a turn of the
            agent, and a service must not be able to make the second look like
            the first. Only ever on a panel that IS one object; under twenty
            cards it would be the same two links twenty times. */}
        <Show when={soleItem()}>
          {(item) => (
            <ObjectLinks
              links={(item().data as { links?: unknown }).links}
              serviceName={serviceName()}
              userLanguage={language()}
              contentLanguages={
                props.panel.contentLanguages ?? contentLanguagesFromReport(props.panel.language)
              }
              onActivate={activateObjectLink}
            />
          )}
        </Show>

        <Show when={!maximized()}>
          {/* Bottom edge grip — hint for vertical resize */}
          <div
            onMouseDown={onResizeStart}
            title={t('panel.drag_resize')}
            style={{
              position: 'absolute', left: '50%', bottom: '2px',
              transform: 'translateX(-50%)',
              width: '36px', height: '4px', "border-radius": '2px',
              background: `${color()}55`, cursor: 'ns-resize',
              transition: 'background 150ms ease, height 150ms ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = color(); e.currentTarget.style.height = '5px'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = `${color()}55`; e.currentTarget.style.height = '4px'; }}
          />
          {/* Corner grip — much larger & more visible */}
          <div
            onMouseDown={onResizeStart}
            title={t('panel.drag_resize')}
            style={{
              position: 'absolute', right: '0', bottom: '0',
              width: '22px', height: '22px', cursor: 'se-resize',
              display: 'flex', "align-items": 'flex-end', "justify-content": 'flex-end',
              padding: '3px',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" style={{ opacity: 0.85 }}>
              <path d="M13 5v8H5" fill="none" stroke={color()} stroke-width="1.5" stroke-linecap="round" />
              <path d="M13 9v4H9" fill="none" stroke={color()} stroke-width="1.5" stroke-linecap="round" opacity="0.7" />
            </svg>
          </div>
        </Show>
        </div>
      </Show>

      {/* UADP inspector — covers the panel body, leaves the drag header free */}
      <Show when={inspectorVisible()}>
        <UadpInspector
          panel={props.panel}
          items={props.panel.items}
          color={color()}
          onClose={() => setInspectorOpen(false)}
        />
      </Show>
    </div>
  );
};

// ============ Header button ============
const HdrBtn: Component<{
  onClick: () => void;
  children: any;
  'aria-label'?: string;
  title?: string;
  /** Toggle buttons tint themselves while their panel-level overlay is open. */
  active?: boolean;
}> = (props) => (
  <button
    class="icon-btn"
    aria-label={props['aria-label']}
    title={props.title ?? props['aria-label']}
    aria-pressed={props.active === undefined ? undefined : props.active}
    onMouseDown={(e: MouseEvent) => e.stopPropagation()}
    onClick={props.onClick}
    style={{
      width: '22px', height: '22px', "font-size": 'var(--font-caption)',
      ...(props.active
        ? { background: 'var(--accent-bg)', color: 'var(--accent)' }
        : {}),
    }}
  >{props.children}</button>
);

/**
 * Pick the most natural-sounding voice available. Quality tiers:
 *  1. Neural / Premium / Enhanced / Online labelled voices (Edge, macOS, iOS)
 *  2. Siri / Samantha / Ava / Allison (macOS/iOS premium)
 *  3. Microsoft Natural (Windows)
 *  4. Google US English (Chrome default)
 *  5. Whatever the platform default is
 */
/**
 * `getPreferredVoice()` used to live here: an English-biased heuristic over the
 * platform's voice list, used by two panels that each drove their own speech.
 * Both now go through `store/voice`, which sets the utterance's `lang` from the
 * active language and lets the platform pick a voice for it — the right answer
 * for a Spanish reader, which a list of English voice names never was.
 */
function listVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const all = window.speechSynthesis.getVoices();
  const en = all.filter(v => /^en(-|_|$)/i.test(v.lang));
  return (en.length > 0 ? en : all).sort((a, b) => a.name.localeCompare(b.name));
}

// ============ LEGACY WEBVIEW PANEL — restored from an old session ============
/**
 * What is left of the iframe web panel: an explanation.
 *
 * `spawnWebviewPanel` and `WebviewBody` had no callers. Cmd+T and the address
 * bar go through `spawnBrowserPanel`, which asks Rust for a real child webview
 * — no iframe, and none of our CSP applies to it. The deleted component was the
 * only thing in the app that needed `frame-src` widened to arbitrary origins,
 * and code that only works once a security policy is loosened is exactly how
 * that policy gets loosened: someone finds a broken panel and fixes it the
 * quick way.
 *
 * A session saved by an older build can still restore a `kind: 'webview'`
 * panel, and an empty frame would be that same bug report. So it says what
 * happened and offers the supported path in one press.
 */
const LegacyWebviewNotice: Component<{ url: string; panelId: string }> = (props) => (
  <div style={{
    flex: '1', display: 'flex', "flex-direction": 'column', gap: '10px',
    "align-items": 'center', "justify-content": 'center', padding: '24px', "text-align": 'center',
  }}>
    <div style={{ "font-size": 'var(--font-small)', color: 'var(--text-primary)', "font-weight": 'var(--font-weight-semibold)' }}>
      {t('panel.legacy_webview.title')}
    </div>
    <div style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', "line-height": '1.5', "max-width": '320px' }}>
      {t('panel.legacy_webview.body')}
    </div>
    <Show when={props.url}>
      <button
        type="button"
        onClick={() => {
          dataStore.spawnBrowserPanel(props.url);
          dataStore.closePanel(props.panelId);
        }}
        title={t('panel.legacy_webview.open_hint')}
        style={{
          padding: '6px 12px', "border-radius": '8px', cursor: 'pointer',
          "font-family": 'inherit', "font-size": 'var(--font-caption)',
          background: 'var(--surface-2)', color: 'var(--text-primary)',
          border: '1px solid var(--border-default)',
        }}
      >
        {t('panel.legacy_webview.open')}
      </button>
    </Show>
  </div>
);

// ============ SYNTHESIS BODY — AI-generated markdown streaming ============
const SynthesisBody: Component<{ panel: PanelType; color: string }> = (props) => {
  const synth = () => props.panel.synthesis!;
  const isSpeech = () => synth().action === 'speech';
  const [speaking, setSpeaking] = createSignal(false);
  const [speechProgress, setSpeechProgress] = createSignal(0); // 0..1
  const [selectedVoice, setSelectedVoice] = createSignal<string | null>(null);
  const [voicesReady, setVoicesReady] = createSignal(0); // tick to re-read voices
  const [edgeVoices, setEdgeVoices] = createSignal<{ id: string; lang: string; label: string }[]>([]);
  // Voices load async on Chromium — listen once.
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    // The tick is enough: `listVoices()` reads the live list, so nothing needs
    // to be cached here any more.
    window.speechSynthesis.onvoiceschanged = () => setVoicesReady(n => n + 1);
  }
  // Fetch Edge neural voice list once.
  (async () => {
    try {
      const { listEdgeVoices, getDefaultEdgeVoice } = await import('../../lib/tts');
      const voices = await listEdgeVoices();
      setEdgeVoices(voices);
      if (voices.length > 0 && !selectedVoice()) setSelectedVoice(getDefaultEdgeVoice());
    } catch {}
  })();

  /** `label` holds an i18n key, not literal copy. */
  const ACTION_META: Record<string, { label: string; icon: any }> = {
    summarize: { label: 'synthesis.summary', icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></svg> },
    compare:   { label: 'synthesis.comparison', icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 3H4v18h6M14 3h6v18h-6M12 3v18"/></svg> },
    join:      { label: 'synthesis.combined', icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3v12a4 4 0 004 4h8M18 3v6"/><path d="m14 7 4-4 4 4"/></svg> },
    speech:    { label: 'synthesis.voice', icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5 6 9H2v6h4l5 4zM15 9a3 3 0 010 6M19 5a8 8 0 010 14"/></svg> },
  };

  /**
   * Read the synthesis aloud.
   *
   * Through `store/voice`, never through `lib/tts` directly. This function used
   * to hold its own `edgeHandle`, which meant `stopSpeaking()` could not reach
   * it, the talk-mode reply could speak over it, and a second open panel could
   * speak over both. One owner, one handle, one thing audible.
   */
  async function speak() {
    // Strip markdown so the reader doesn't verbalize punctuation
    const text = synth().markdown
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_~#>|]+/g, '')
      .replace(/^\s*-\s+/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!text) return;
    setSpeaking(true); setSpeechProgress(0);

    // The panel's own voice picker wins for this utterance; anything else —
    // including an id that is not an Edge voice — falls through to the store's
    // resolution (the user's override, else the active language's default),
    // which is the one place that decision is made.
    const picked = selectedVoice();
    const isEdgeVoice = !!picked && /^[a-z]{2}-[A-Z]{2}-/.test(picked);
    await speakAloud(text, {
      ...(isEdgeVoice ? { voice: picked! } : {}),
      // The picker also lists the platform's own voices. Those only ever speak
      // on the offline fallback, and the store is what reaches them now.
      ...(picked && !isEdgeVoice ? { systemVoiceUri: picked } : {}),
      onProgress: (r) => setSpeechProgress(r),
      // Fires on a natural end AND on an interruption, so this panel's button
      // goes back to "play" when something else starts speaking.
      onEnd: () => { setSpeaking(false); setSpeechProgress(1); },
    });
  }
  function stop() {
    stopSpeaking();
    setSpeaking(false);
  }
  onCleanup(() => {
    // Only if this panel is the one speaking: a panel closing must not silence
    // someone else's utterance.
    if (speaking()) stopSpeaking();
  });

  // When streaming ends on a speech action, auto-play.
  createEffect(() => {
    if (synth().status === 'done' && isSpeech() && !speaking() && speechProgress() === 0) {
      speak();
    }
  });

  return (
    <div style={{ flex: '1', overflow: 'auto', display: 'flex', "flex-direction": 'column' }}>
      {/* Hero strip — action label + status */}
      <div style={{
        padding: '14px 18px 10px 18px',
        display: 'flex', "align-items": 'center', gap: '10px',
        "border-bottom": `1px solid ${props.color}22`,
        background: `linear-gradient(180deg, ${props.color}10 0%, transparent 100%)`,
      }}>
        <div style={{
          width: '28px', height: '28px', "border-radius": '8px',
          display: 'flex', "align-items": 'center', "justify-content": 'center',
          background: `${props.color}22`, color: props.color, "flex-shrink": '0',
        }}>
          {ACTION_META[synth().action]?.icon}
        </div>
        <div style={{ "min-width": '0', flex: '1' }}>
          <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "letter-spacing": '0.02em' }}>
            {t(ACTION_META[synth().action]?.label ?? '')}
          </div>
          <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '1px' }}>
            <Show when={synth().status === 'streaming'} fallback={
              <Show when={synth().status === 'error'} fallback={
                <>{t(props.panel.items.length === 1 ? 'synthesis.sources_one' : 'synthesis.sources', { count: String(props.panel.items.length) })} · {t('synthesis.words', { count: String(Math.round((synth().markdown?.length ?? 0) / 6)) })}</>
              }>
                <span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px', color: '#f87171' }}>
                  <AlertTriangleIcon size={13} /> {synth().error ?? t('synthesis.failed')}
                </span>
              </Show>
            }>
              <span style={{ display: 'inline-flex', "align-items": 'center', gap: '5px' }}>
                <span style={{ width: '6px', height: '6px', "border-radius": '50%', background: props.color, animation: 'pulse 1.1s ease-in-out infinite', display: 'inline-block' }} />
                {t('synthesis.thinking')}
              </span>
            </Show>
          </div>
        </div>
      </div>

      {/* Source chips */}
      <Show when={props.panel.items.length > 0}>
        <div style={{
          display: 'flex', "flex-wrap": 'wrap', gap: '5px',
          padding: '10px 18px', "border-bottom": '1px solid var(--border-subtle)',
        }}>
          <span style={{ "font-size": '9px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: 'var(--text-ghost)', "margin-right": '4px', "align-self": 'center' }}>
            {t('synthesis.sources_label')}
          </span>
          <For each={props.panel.items}>{(item) => {
            const title = (item.data.title as string) ?? (item.data.label as string) ?? (item.data.headline as string) ?? t('synthesis.source');
            const short = title.length > 36 ? title.slice(0, 33) + '…' : title;
            return (
              <button
                onClick={() => dataStore.spawnDetailPanel(item, props.panel.id)}
                title={t('synthesis.open', { title })}
                style={{
                  "font-size": '10px', padding: '3px 9px', "border-radius": '999px',
                  background: 'var(--surface-1)', border: `1px solid ${props.color}35`,
                  color: 'var(--text-secondary)', cursor: 'pointer',
                  transition: 'all 150ms ease', display: 'inline-flex', "align-items": 'center', gap: '4px',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = `${props.color}15`; e.currentTarget.style.color = props.color; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--surface-1)'; e.currentTarget.style.color = 'var(--text-secondary)'; }}
              >
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
                {short}
              </button>
            );
          }}</For>
        </div>
      </Show>

      {/* Audio player for speech (or manual listen for any synthesis) */}
      <Show when={synth().status === 'done' && synth().markdown}>
        <div style={{
          display: 'flex', "align-items": 'center', gap: '10px',
          padding: '10px 18px',
          "border-bottom": '1px solid var(--border-subtle)',
          background: isSpeech() ? `${props.color}08` : 'transparent',
        }}>
          <button
            onClick={() => speaking() ? stop() : speak()}
            title={t(speaking() ? 'synthesis.stop_tip' : 'synthesis.listen_tip')}
            aria-label={t(speaking() ? 'synthesis.stop_tip' : 'synthesis.listen_tip')}
            style={{
              width: '34px', height: '34px', "border-radius": '50%',
              background: props.color, border: 'none', color: '#fff',
              cursor: 'pointer', "flex-shrink": '0',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              "box-shadow": `0 4px 14px ${props.color}55`,
              transition: 'transform 120ms ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.transform = 'scale(1.06)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
          >
            <Show when={speaking()} fallback={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            }>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
            </Show>
          </button>
          <div style={{ flex: '1', "min-width": '0' }}>
            <div style={{ display: 'flex', "align-items": 'center', "justify-content": 'space-between', gap: '8px' }}>
              <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>
                {speaking() ? t('synthesis.playing') : speechProgress() >= 1 ? t('synthesis.played') : t('synthesis.listen')}
              </span>
              {/* Voice selector — Edge Neural (★) first, OS voices as fallback */}
              <Show when={edgeVoices().length > 0 || (voicesReady() || true)}>
                <select
                  value={selectedVoice() ?? ''}
                  onChange={(e) => { setSelectedVoice(e.currentTarget.value || null); if (speaking()) { stop(); queueMicrotask(speak); } }}
                  title={t('synthesis.voice')}
                  style={{
                    "font-size": '10px',
                    background: 'var(--surface-1)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-secondary)',
                    padding: '2px 6px',
                    "border-radius": '6px',
                    "max-width": '200px',
                    outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <Show when={edgeVoices().length > 0}>
                    <optgroup label={t('synthesis.voices.edge')}>
                      <For each={edgeVoices()}>{(v) =>
                        <option value={v.id}>{v.label}</option>
                      }</For>
                    </optgroup>
                  </Show>
                  <Show when={listVoices().length > 0}>
                    <optgroup label={t('synthesis.voices.system')}>
                      <For each={listVoices()}>{(v) =>
                        <option value={v.voiceURI}>{v.name} ({v.lang})</option>
                      }</For>
                    </optgroup>
                  </Show>
                </select>
              </Show>
            </div>
            <div style={{
              height: '3px', "border-radius": '3px', background: 'var(--border-subtle)',
              "margin-top": '5px', overflow: 'hidden',
            }}>
              <div style={{
                height: '100%',
                width: `${Math.round(speechProgress() * 100)}%`,
                background: props.color,
                transition: 'width 160ms linear',
              }} />
            </div>
          </div>
        </div>
      </Show>

      {/* Body */}
      {(() => {
        const md = synth().markdown;
        const parsed = md ? parseChartBlock(md) : null;
        // Comparison tables are only looked for when the body is not a chart.
        // While the response streams we hand the parser `streaming: true` so it
        // refuses to render a half-written table (see lib/comparison-table.ts).
        const table = md && !parsed
          ? parseComparisonTable(md, { streaming: synth().status === 'streaming' })
          : null;
        const isChart = !!parsed;
        // Charts and tables are structured views, not preformatted text: they
        // get the full panel width and normal whitespace handling.
        const isRich = isChart || !!table;
        return (
          <div
            style={{
              flex: '1',
              padding: '16px 20px',
              // Rich views fill the panel width; text keeps a readable column
              "max-width": isRich ? '100%' : '660px',
              width: '100%',
              margin: '0 auto',
              "overflow-y": 'auto',
              "font-size": isSpeech() ? '14px' : '13px',
              "line-height": isSpeech() ? '1.8' : '1.7',
              color: 'var(--text-primary)',
              "white-space": isRich ? 'normal' : 'pre-wrap',
              "word-break": 'break-word',
              "font-family": isSpeech() ? "'Georgia', serif" : 'inherit',
              "letter-spacing": isSpeech() ? '0.005em' : 'normal',
            }}
          >
            {!md ? (
              <div style={{ display: 'flex', gap: '5px', "align-items": 'center' }}>
                <span style={{ width: '6px', height: '6px', "border-radius": '50%', background: props.color, animation: 'pulse 1.1s ease-in-out infinite', "animation-delay": '0s' }} />
                <span style={{ width: '6px', height: '6px', "border-radius": '50%', background: props.color, animation: 'pulse 1.1s ease-in-out infinite', "animation-delay": '0.15s' }} />
                <span style={{ width: '6px', height: '6px', "border-radius": '50%', background: props.color, animation: 'pulse 1.1s ease-in-out infinite', "animation-delay": '0.3s' }} />
              </div>
            ) : parsed ? (
              <ChartView parsed={parsed} color={props.color} panelId={props.panel.id} />
            ) : table ? (
              <ComparisonTableView parsed={table} color={props.color} />
            ) : (
              renderMarkdown(md)
            )}
          </div>
        );
      })()}
    </div>
  );
};

// ============ VIDEO LAYOUT — Player + Scrollable list ============
// Architecture: The player (top) is completely independent from the list (bottom).
// Searching/filtering the list does NOT affect the playing video.
// Clicking a video in the list selects it as the active video and starts playback.
const VideoLayout: Component<{ items: DataItem[]; filterQuery?: string; color: string }> = (props) => {
  // The currently selected video — stored as a stable reference, NOT an index into filtered list
  const [activeVideo, setActiveVideo] = createSignal<DataItem>(props.items[0]);

  // Filter the list based on panel search — player is NOT affected
  const listItems = createMemo(() => {
    const q = (props.filterQuery || '').toLowerCase().trim();
    if (!q) return props.items;
    return props.items.filter(item => {
      const d = item.data;
      return [s(d.title), s(d.label), s(d.description), chName(d)]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  });
  const [playing, setPlaying] = createSignal(false);
  const [playerKey, setPlayerKey] = createSignal(0); // bumped per selection; `data-key` is a marker, not a remount

  // ── Where the player is allowed to be framed from ──────────────────────────
  // Inside the Tauri webview this panel's document is `tauri://localhost`, and
  // WebKit puts no `Referer` on a request made from a non-http(s) document — no
  // value of `referrerpolicy` changes that. YouTube answers a referer-less embed
  // with "Video player configuration error — Error 153" and plays nothing. So on
  // Tauri the iframe points at a one-page document served over loopback http by
  // `src-tauri/src/embed.rs`, which frames YouTube itself and therefore has an
  // origin to present. In a browser (web mode) the document is already https and
  // frames YouTube directly.
  const [embedBase, setEmbedBase] = createSignal<string | null>(null);
  const [embedUnavailable, setEmbedUnavailable] = createSignal(false);

  const ensureEmbedBase = async () => {
    if (!isTauri() || embedBase()) return;
    try {
      setEmbedBase(await videoEmbedBase());
      setEmbedUnavailable(false);
    } catch (e) {
      console.error('[video] local embed origin unavailable:', e);
      setEmbedUnavailable(true);
    }
  };

  const directYouTubeUrl = (id: string) =>
    `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;

  // `tauri:` on macOS, iOS and Linux; `http:` on Windows, Android, web mode and
  // under `tauri dev`. Only a document that already has an http(s) origin can
  // hand YouTube a referrer of its own.
  const documentHasAnHttpOrigin = () =>
    location.protocol === 'http:' || location.protocol === 'https:';

  const playerSrc = (): string | null => {
    const id = ytId(activeVideo());
    if (!id) return null;
    if (!isTauri()) return directYouTubeUrl(id);
    const base = embedBase();
    if (base) return youtubeEmbedUrl(base, id);
    // No local origin to frame from. Where this document has an http(s) origin
    // of its own, YouTube accepts it, so fall back rather than refuse to play.
    if (embedUnavailable() && documentHasAnHttpOrigin()) return directYouTubeUrl(id);
    return null;
  };

  const openOnYouTube = async (e: MouseEvent) => {
    e.preventDefault();
    const id = ytId(activeVideo());
    if (!id) return;
    const url = `https://www.youtube.com/watch?v=${id}`;
    try { const { openUrl } = await import('@tauri-apps/plugin-opener'); await openUrl(url); }
    catch { window.open(url, '_blank'); }
  };

  const chName = (d: Record<string, unknown>) => {
    const ch = d.channel; if (typeof ch === 'object' && ch) return s((ch as any).name) || ''; return '';
  };

  const ytId = (item: DataItem) => {
    const d = item.data;
    const yt = s(d.youtube_url);
    if (yt) { const m = yt.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/); if (m) return m[1]; }
    const id = s(d.id); const parts = id.split(':'); const last = parts[parts.length - 1];
    if (last && /^[a-zA-Z0-9_-]{11}$/.test(last)) return last;
    return '';
  };

  // Check if a video is playable (has a valid YouTube ID or stream URL)
  const isPlayable = (item: DataItem) => !!ytId(item) || !!s(item.data.stream_url) || !!s(item.data.video_url);

  // ── The same video, in the floating Mini TV ───────────────────────────────
  // This panel's player dies with the panel: closing it, or letting an answer
  // land on top of it, takes the video with it. The Mini TV is the same stream
  // in a window that outlives all of that, so the one place worth offering it
  // from is right here, beside the title of the thing already playing.
  //
  // `playableChannel` is reused rather than a source being hand-built, so the
  // Mini TV cannot be handed a URL shape the player has never been told about.
  // It returns null for anything unrecognised and the button is then not drawn
  // at all — the panel still has its own "preview only" state for those.
  const miniTvFor = (item: DataItem) => {
    const d = item.data;
    const id = ytId(item);
    const url = id ? `https://www.youtube.com/watch?v=${id}` : s(d.stream_url) || s(d.video_url);
    if (!url) return null;
    return playableChannel(url, {
      title: s(d.title) || s(d.label),
      posterUrl: s(d.thumbnail_url),
    });
  };

  const fmtDur = (secs: unknown) => {
    const n = Number(secs || 0); if (!n) return '';
    const m = Math.floor(n / 60); const sec = n % 60;
    return m >= 60 ? `${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`;
  };

  // Select a video and start playing
  const selectVideo = (item: DataItem) => {
    setActiveVideo(item);
    setPlaying(true);
    setPlayerKey(k => k + 1);
    void ensureEmbedBase();
  };

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* ─── PLAYER AREA (fixed, never affected by search) ─── */}
      <Show when={activeVideo()}>
        <div style={{ "flex-shrink": '0', background: '#000' }}>
          {/* Playing state with YouTube embed */}
          <Show when={playing() && ytId(activeVideo())}>
            <div style={{ position: 'relative' }}>
              <Show when={playerSrc()} fallback={
                <div style={{
                  width: '100%', "aspect-ratio": '16/9', background: '#000', display: 'flex',
                  "flex-direction": 'column', "align-items": 'center', "justify-content": 'center',
                  gap: '8px', padding: '0 24px', "text-align": 'center',
                }}>
                  <Show when={embedUnavailable()} fallback={
                    <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>
                      {t('video.player_starting')}
                    </span>
                  }>
                    <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', "line-height": '1.5', "max-width": '42ch' }}>
                      {t('video.player_unavailable')}
                    </span>
                    <a
                      href={`https://www.youtube.com/watch?v=${ytId(activeVideo())}`}
                      onClick={openOnYouTube}
                      style={{ "font-size": 'var(--font-caption)', color: props.color, "text-decoration": 'none' }}
                    >
                      {t('video.open_on_youtube')}
                    </a>
                  </Show>
                </div>
              }>
                {(src) => (
                  <iframe
                    data-key={playerKey()}
                    src={src()}
                    style={{ width: '100%', "aspect-ratio": '16/9', border: 'none' }}
                    allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                    // For the web-mode src above, which does point at YouTube.
                    // It is not what makes the Tauri path work — see
                    // lib/video-embed.ts; from `tauri://` no policy sends a
                    // referrer at all.
                    referrerpolicy="strict-origin-when-cross-origin"
                    allowfullscreen
                  />
                )}
              </Show>
              <button class="icon-btn" onClick={() => setPlaying(false)} title={t('video.close_player')} aria-label={t('video.close_player')} style={{
                position: 'absolute', top: '6px', right: '6px', width: '28px', height: '28px',
                "border-radius": '50%', background: 'rgba(0,0,0,0.7)',
              }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </div>
          </Show>
          {/* Thumbnail state — clickable to play (YouTube) or static preview (non-YouTube) */}
          <Show when={!playing() || !ytId(activeVideo())}>
            <div title={t(ytId(activeVideo()) ? 'video.play_here' : 'video.preview_only')} style={{ position: 'relative', cursor: isPlayable(activeVideo()) ? 'pointer' : 'default' }} onClick={() => {
              if (ytId(activeVideo())) { setPlaying(true); void ensureEmbedBase(); }
            }}>
              <img loading="lazy" decoding="async" src={s(activeVideo().data.thumbnail_url)} style={{ width: '100%', "aspect-ratio": '16/9', "object-fit": 'cover', display: 'block' }} />
              <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.3)' }}>
                <Show when={isPlayable(activeVideo())} fallback={
                  <div style={{ padding: '6px 14px', "border-radius": '8px', background: 'rgba(0,0,0,0.7)', display: 'flex', "align-items": 'center', gap: '6px' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    <span style={{ color: 'var(--text-muted)', "font-size": 'var(--font-caption)' }}>{t('video.preview_only')}</span>
                  </div>
                }>
                  <div style={{ width: '48px', height: '48px', "border-radius": '50%', background: props.color, display: 'flex', "align-items": 'center', "justify-content": 'center', "box-shadow": `0 4px 20px ${props.color}60`, transition: 'transform 200ms ease' }}
                    onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.1)'}
                    onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="var(--text-primary)" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  </div>
                </Show>
              </div>
              <Show when={activeVideo().data.duration_seconds}>
                <span class="mono" style={{ position: 'absolute', bottom: '8px', right: '8px', "font-size": 'var(--font-caption)', padding: '2px 8px', "border-radius": '4px', background: 'rgba(0,0,0,0.8)', color: 'var(--text-primary)' }}>
                  {fmtDur(activeVideo().data.duration_seconds)}
                </span>
              </Show>
            </div>
          </Show>
          {/* Now playing info */}
          <div style={{ padding: '8px 42px 8px 12px', position: 'relative', "border-bottom": '1px solid rgba(255,255,255,0.06)' }}>
            {/* Pop it into the Mini TV. Absolutely positioned, with the row's
                right padding widened to match, so this is an addition to the
                row rather than a rebuild of it. */}
            <Show when={miniTvFor(activeVideo())}>
              {(src) => (
                <button class="icon-btn" title={t('minitv.watch')} aria-label={t('minitv.watch')}
                  onClick={() => {
                    // The panel's own iframe stops first. Two players on one
                    // stream is two audio tracks a few hundred milliseconds
                    // apart, which sounds like a bug and is one.
                    setPlaying(false);
                    openMiniTv({ channel: src(), reason: 'user' });
                  }}
                  style={{ position: 'absolute', top: '6px', right: '8px', width: '28px', height: '28px', "min-width": '28px', "min-height": '28px' }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="8" height="6" rx="1"/><path d="M6 8h4"/>
                  </svg>
                </button>
              )}
            </Show>
            <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "line-height": '1.3' }}>{s(activeVideo().data.title) || s(activeVideo().data.label)}</div>
            <div style={{ display: 'flex', gap: '8px', "margin-top": '3px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>
              <Show when={chName(activeVideo().data)}><span>{chName(activeVideo().data)}</span></Show>
              <Show when={activeVideo().data.views}><span>{t('video.views', { count: formatNumber(Number(activeVideo().data.views)) })}</span></Show>
            </div>
          </div>
        </div>
      </Show>

      {/* ─── VIDEO LIST (scrollable, filtered by panel search — does NOT affect player) ─── */}
      <div style={{ flex: '1', "overflow-y": 'auto', "min-height": '0' }}>
        <Show when={props.filterQuery && listItems().length === 0}>
          <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', padding: '20px 16px', gap: '6px' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="1.5" style={{ opacity: '0.5' }}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('panel.no_results', { query: props.filterQuery ?? '' })}</span>
          </div>
        </Show>
        <For each={listItems()}>{(item, i) => {
          const isActive = () => activeVideo()?.id === item.id;
          return (
            <div
              title={t('video.select_tip')}
              style={{
                display: 'flex', gap: '8px', padding: '6px 8px', cursor: 'pointer',
                background: isActive() ? 'rgba(255,255,255,0.06)' : 'transparent',
                "border-left": isActive() ? `2px solid ${props.color}` : '2px solid transparent',
                transition: 'background 150ms ease',
              }}
              onMouseEnter={(e) => { if (!isActive()) e.currentTarget.style.background = 'rgba(255,255,255,0.03)'; }}
              onMouseLeave={(e) => { if (!isActive()) e.currentTarget.style.background = 'transparent'; }}
              onClick={() => selectVideo(item)}
            >
              {/* Thumbnail */}
              <div style={{ position: 'relative', "flex-shrink": '0', width: '120px', "border-radius": '4px', overflow: 'hidden' }}>
                <img decoding="async" src={s(item.data.thumbnail_url)} style={{ width: '100%', height: '68px', "object-fit": 'cover', display: 'block' }} loading="lazy" />
                <Show when={isActive() && playing()}>
                  <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.5)' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill={props.color} stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  </div>
                </Show>
                <Show when={!isActive() || !playing()}>
                  <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.2)' }}>
                    <span style={{ color: '#fff', "font-size": 'var(--font-body)', opacity: '0.8' }}>▶</span>
                  </div>
                </Show>
                <Show when={item.data.duration_seconds}>
                  <span class="mono" style={{ position: 'absolute', bottom: '2px', right: '2px', "font-size": '9px', padding: '1px 4px', "border-radius": '2px', background: 'rgba(0,0,0,0.85)', color: '#fff' }}>
                    {fmtDur(item.data.duration_seconds)}
                  </span>
                </Show>
              </div>
              {/* Info */}
              <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', "justify-content": 'center', gap: '2px' }}>
                <div style={{
                  "font-size": 'var(--font-caption)', "font-weight": isActive() ? 'var(--font-weight-semibold)' : 'var(--font-weight-medium)',
                  color: isActive() ? props.color : 'var(--text-primary)',
                  overflow: 'hidden', "text-overflow": 'ellipsis',
                  display: '-webkit-box', "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical',
                  "line-height": '1.3',
                }}>{s(item.data.title) || s(item.data.label)}</div>
                <div style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>{chName(item.data)}</div>
                <Show when={item.data.views}>
                  <div style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{t('video.views', { count: formatNumber(Number(item.data.views)) })}</div>
                </Show>
              </div>
            </div>
          );
        }}</For>
      </div>
    </div>
  );
};

// ============ FINANCE LAYOUT — Balance widget ============
const FinanceLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [tab, setTab] = createSignal<'overview' | 'transactions' | 'analytics'>('overview');
  const [hideAmounts, setHideAmounts] = createSignal(false);
  const [fetchedTx, setFetchedTx] = createSignal<DataItem[]>([]);

  const accounts = createMemo(() => {
    const seen = new Set<string>();
    return props.items.filter(i => {
      if (i.data.balance === undefined && i.data.account_type === undefined) return false;
      const key = String((i.data as any).id || i.id);
      if (seen.has(key)) return false; seen.add(key); return true;
    });
  });

  // Fetch transactions from UADP endpoints for each account
  createEffect(() => {
    const accs = accounts();
    if (accs.length === 0) return;

    const panel = dataStore.panels.find(p => p.items.some(i => i.id === accs[0].id));
    const serviceId = panel?.serviceId || 'orbit';
    const uadpBase = (import.meta as any).env?.VITE_UADP_BASE_URL || 'https://uadp.perseusoft.tech';

    const fetchAll = async () => {
      const allTx: DataItem[] = [];
      for (const acc of accs) {
        const accId = s(acc.data.id) || acc.id;
        try {
          const res = await fetch(`${uadpBase}/${serviceId}/uadp/v1/accounts/${encodeURIComponent(accId)}/transactions`);
          const data = await res.json();
          const items = (data.items || []).map((tx: any, i: number) => ({
            id: tx.id || `tx-${accId}-${i}`,
            serviceId,
            uadpType: tx.uadp_type || 'uadp:transaction',
            data: tx,
            receivedAt: Date.now(),
          }));
          allTx.push(...items);
        } catch (e) { console.warn(`[finance] failed to fetch tx for ${accId}:`, e); }
      }
      setFetchedTx(allTx);
    };
    fetchAll();
  });

  const transactions = createMemo(() => {
    // Combine transactions from props.items + fetched transactions
    const fromProps = props.items.filter(i => {
      if (i.data.amount === undefined || i.data.balance !== undefined) return false;
      return true;
    });
    const all = [...fromProps, ...fetchedTx()];
    const seen = new Set<string>();
    return all.filter(i => {
      const key = String((i.data as any).id || i.id);
      if (seen.has(key)) return false; seen.add(key); return true;
    });
  });
  const total = createMemo(() => accounts().reduce((s, a) => s + numVal(a.data.balance), 0));

  // Format money — respects hide toggle.
  // The `$` prefix is the caller's, not the data's: none of these objects declare
  // a currency, so the separators follow the user's locale and the symbol stays
  // exactly the assumption it already was. Nothing here re-denominates a value.
  const fmtMoney = (amount: number, prefix = '$') =>
    hideAmounts() ? `${prefix}••••••` : `${prefix}${formatNumber(amount, MONEY_DIGITS)}`;

  // Analytics computations
  const spending = createMemo(() => transactions().filter(tx => {
    const amt = numVal(tx.data.amount);
    const isOut = tx.data.direction === 'out' || tx.data.direction === 'debit' || amt < 0;
    return isOut;
  }));

  const income = createMemo(() => transactions().filter(tx => {
    const amt = numVal(tx.data.amount);
    const isIn = tx.data.direction === 'in' || tx.data.direction === 'credit' || amt > 0;
    return isIn;
  }));

  const totalSpending = createMemo(() => spending().reduce((s, tx) => s + Math.abs(numVal(tx.data.amount)), 0));
  const totalIncome = createMemo(() => income().reduce((s, tx) => s + Math.abs(numVal(tx.data.amount)), 0));

  // Group spending by category
  const categoryBreakdown = createMemo(() => {
    const cats: Record<string, { total: number; count: number; color: string }> = {};
    const catColors = ['#ef4444', '#f59e0b', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#6366f1'];
    let colorIdx = 0;
    for (const tx of spending()) {
      const cat = s(tx.data.category) || s(tx.data.merchant_category) || t('common.other');
      if (!cats[cat]) { cats[cat] = { total: 0, count: 0, color: catColors[colorIdx % catColors.length] }; colorIdx++; }
      cats[cat].total += Math.abs(numVal(tx.data.amount));
      cats[cat].count++;
    }
    return Object.entries(cats).sort((a, b) => b[1].total - a[1].total);
  });

  // Daily spending for sparkline
  const dailySpending = createMemo(() => {
    const days: Record<string, number> = {};
    for (const tx of spending()) {
      const date = s(tx.data.date) || s(tx.data.created_at) || s(tx.data.timestamp) || '';
      const day = date.slice(0, 10) || 'unknown';
      days[day] = (days[day] || 0) + Math.abs(numVal(tx.data.amount));
    }
    return Object.entries(days).sort((a, b) => a[0].localeCompare(b[0]));
  });

  // Sparkline SVG path builder
  const sparklinePath = createMemo(() => {
    const data = dailySpending();
    if (data.length < 2) return '';
    const maxVal = Math.max(...data.map(d => d[1]), 1);
    const w = 280;
    const h = 60;
    const points = data.map((d, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - (d[1] / maxVal) * (h - 8);
      return `${x},${y}`;
    });
    return `M${points.join(' L')}`;
  });

  const sparklineArea = createMemo(() => {
    const data = dailySpending();
    if (data.length < 2) return '';
    const maxVal = Math.max(...data.map(d => d[1]), 1);
    const w = 280;
    const h = 60;
    const points = data.map((d, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - (d[1] / maxVal) * (h - 8);
      return `${x},${y}`;
    });
    return `M0,${h} L${points.join(' L')} L${w},${h} Z`;
  });

  const tabStyle = (t: string) => ({
    padding: '5px 12px', "border-radius": '6px', border: 'none', cursor: 'pointer',
    "font-size": '10px', "font-weight": tab() === t ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
    background: tab() === t ? `${props.color}20` : 'transparent',
    color: tab() === t ? props.color : 'var(--text-muted)',
    transition: 'all 150ms',
  });

  return (
    <div style={{ height: '100%', display: 'flex', "flex-direction": 'column' }}>
      {/* Tabs + hide toggle */}
      <div style={{ display: 'flex', gap: '4px', padding: '8px 8px 0', "flex-shrink": '0', "align-items": 'center' }}>
        <button style={tabStyle('overview')} onClick={() => setTab('overview')} title={t('finance.tab.overview_tip')}>{t('finance.tab.overview')}</button>
        <button style={tabStyle('transactions')} onClick={() => setTab('transactions')} title={t('finance.tab.transactions_tip')}>
          {t('finance.tab.transactions')} {transactions().length > 0 ? `(${transactions().length})` : ''}
        </button>
        <button style={tabStyle('analytics')} onClick={() => setTab('analytics')} title={t('finance.tab.analytics_tip')}>{t('finance.tab.analytics')}</button>
        <div style={{ flex: '1' }} />
        <button
          onClick={() => setHideAmounts(h => !h)}
          title={hideAmounts() ? t('finance.show_amounts') : t('finance.hide_amounts')}
          aria-label={hideAmounts() ? t('finance.show_amounts') : t('finance.hide_amounts')}
          style={{
            background: hideAmounts() ? `${props.color}15` : 'rgba(255,255,255,0.04)',
            border: `1px solid ${hideAmounts() ? props.color + '30' : 'rgba(255,255,255,0.06)'}`,
            "border-radius": '6px', padding: '4px 8px', cursor: 'pointer',
            color: hideAmounts() ? props.color : 'var(--text-muted)',
            "font-size": '10px', display: 'flex', "align-items": 'center', gap: '4px',
            transition: 'all 150ms',
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <Show when={hideAmounts()} fallback={<><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></>}>
              <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>
            </Show>
          </svg>
        </button>
      </div>

      <div style={{ flex: '1', overflow: 'auto' }}>
        {/* ── OVERVIEW TAB ── */}
        <Show when={tab() === 'overview'}>
          {/* Balance card */}
          <div class="animate-pop-in" style={{ padding: '20px', margin: '8px', "border-radius": '14px', background: `linear-gradient(135deg, ${props.color}18, ${props.color}05)`, border: `1px solid ${props.color}25`, position: 'relative', overflow: 'hidden' }}>
            <div style={{ position: 'absolute', top: '-20px', right: '-20px', width: '80px', height: '80px', "border-radius": '50%', background: `${props.color}10`, filter: 'blur(20px)' }} />
            <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.12em', color: 'var(--text-muted)', "margin-bottom": '6px' }}>{t('panel.balance')}</div>
            <div class="mono" style={{ "font-size": '28px', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)', "line-height": '1.1', position: 'relative' }}>
              {fmtMoney(total())}
            </div>
            <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '3px' }}>MXN</div>

            <Show when={accounts().length > 0}>
              <div style={{ display: 'flex', gap: '6px', "margin-top": '12px', "flex-wrap": 'wrap' }}>
                <For each={accounts()}>{(acc, i) => (
                  <div class="animate-fade-up" style={{
                    "animation-delay": `${200 + i() * 100}ms`,
                    padding: '4px 10px', "border-radius": '20px',
                    background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)',
                    "font-size": '10px', color: 'var(--text-secondary)',
                    display: 'flex', "align-items": 'center', gap: '6px',
                  }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.10)'; e.currentTarget.style.borderColor = `${props.color}40`; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.06)'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'; }}
                  >
                    <span style={{ width: '6px', height: '6px', "border-radius": '50%', background: props.color }} />
                    <span>{s(acc.data.label) || s(acc.data.type) || t('finance.account')}</span>
                    <span class="mono" style={{ color: 'var(--text-primary)', "font-weight": 'var(--font-weight-semibold)' }}>{fmtMoney(numVal(acc.data.balance))}</span>
                  </div>
                )}</For>
              </div>
            </Show>
          </div>

          {/* Quick summary — income vs spending */}
          <Show when={transactions().length > 0}>
            <div style={{ display: 'flex', gap: '8px', padding: '0 8px', margin: '4px 0' }}>
              <div style={{ flex: '1', padding: '10px 12px', "border-radius": '10px', background: 'rgba(29,158,117,0.08)', border: '1px solid rgba(29,158,117,0.15)' }}>
                <div style={{ "font-size": '9px', color: '#1D9E75', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>{t('finance.income')}</div>
                <div class="mono" style={{ "font-size": 'var(--font-h2)', "font-weight": 'var(--font-weight-bold)', color: '#1D9E75', "margin-top": '2px' }}>
                  +{fmtMoney(totalIncome())}
                </div>
              </div>
              <div style={{ flex: '1', padding: '10px 12px', "border-radius": '10px', background: 'rgba(226,75,74,0.08)', border: '1px solid rgba(226,75,74,0.15)' }}>
                <div style={{ "font-size": '9px', color: '#E24B4A', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>{t('finance.spending')}</div>
                <div class="mono" style={{ "font-size": 'var(--font-h2)', "font-weight": 'var(--font-weight-bold)', color: '#E24B4A', "margin-top": '2px' }}>
                  -{fmtMoney(totalSpending())}
                </div>
              </div>
            </div>

            {/* Sparkline chart */}
            <Show when={dailySpending().length >= 2}>
              <div style={{ padding: '8px 12px' }}>
                <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "text-transform": 'uppercase', "letter-spacing": '0.08em', "margin-bottom": '6px' }}>{t('finance.spending_trend')}</div>
                <svg width="100%" viewBox="0 0 280 60" style={{ overflow: 'visible' }}>
                  <defs>
                    <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color={props.color} stop-opacity="0.3" />
                      <stop offset="100%" stop-color={props.color} stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={sparklineArea()} fill="url(#sparkGrad)" />
                  <path d={sparklinePath()} fill="none" stroke={props.color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
                <div style={{ display: 'flex', "justify-content": 'space-between', "font-size": '8px', color: 'var(--text-ghost)', "margin-top": '2px' }}>
                  <span>{dailySpending()[0]?.[0]?.slice(5) || ''}</span>
                  <span>{dailySpending()[dailySpending().length - 1]?.[0]?.slice(5) || ''}</span>
                </div>
              </div>
            </Show>

            {/* Recent transactions — show last 5 */}
            <div style={{ padding: '4px 8px' }}>
              <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: 'var(--text-ghost)', padding: '8px 4px 4px', "font-weight": 'var(--font-weight-medium)' }}>{t('finance.recent')}</div>
              <For each={transactions().slice(0, 5)}>{(tx) => {
                const d = tx.data;
                const amt = numVal(d.amount);
                const isIn = d.direction === 'in' || d.direction === 'credit' || amt > 0;
                return (
                  <div style={{ display: 'flex', "align-items": 'center', gap: '10px', padding: '6px 4px', "border-bottom": '1px solid var(--border-subtle)' }}>
                    <div style={{ width: '24px', height: '24px', "border-radius": '6px', display: 'flex', "align-items": 'center', "justify-content": 'center', background: isIn ? 'rgba(29,158,117,0.15)' : 'rgba(255,255,255,0.04)', "font-size": 'var(--font-caption)', color: isIn ? '#1D9E75' : 'var(--text-muted)' }}>
                      {isIn ? '↓' : '↑'}
                    </div>
                    <div style={{ flex: '1', "min-width": '0' }}>
                      <div style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                        {s(d.merchant_name) || s(d.merchant) || s(d.label) || t('finance.transaction')}
                      </div>
                    </div>
                    <span class="mono" style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: isIn ? '#1D9E75' : 'var(--text-primary)' }}>
                      {isIn ? '+' : '-'}{fmtMoney(Math.abs(amt))}
                    </span>
                  </div>
                );
              }}</For>
              <Show when={transactions().length > 5}>
                <button
                  onClick={() => setTab('transactions')}
                  title={t('finance.view_all_tip')}
                  style={{ width: '100%', padding: '8px', "margin-top": '4px', "border-radius": '8px', background: 'var(--surface-1)', border: '1px solid var(--border-subtle)', color: props.color, cursor: 'pointer', "font-size": '10px', "font-weight": 'var(--font-weight-medium)' }}
                >
                  {t('finance.view_all', { count: String(transactions().length) })}
                </button>
              </Show>
            </div>
          </Show>
        </Show>

        {/* ── TRANSACTIONS TAB ── */}
        <Show when={tab() === 'transactions'}>
          <div style={{ padding: '4px 8px' }}>
            <Show when={transactions().length === 0}>
              <div style={{ display: 'flex', "align-items": 'center', "justify-content": 'center', height: '120px' }}>
                <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('finance.no_transactions')}</span>
              </div>
            </Show>
            <For each={transactions()}>{(tx, i) => {
              const d = tx.data;
              const amt = numVal(d.amount);
              const isIn = d.direction === 'in' || d.direction === 'credit' || amt > 0;
              const date = s(d.date) || s(d.created_at) || s(d.timestamp) || '';
              const shortDate = date ? date.slice(5, 10) : '';
              return (
                <div
                  class="animate-fade-up"
                  style={{
                    "animation-delay": `${i() * 40}ms`,
                    display: 'flex', "align-items": 'center', gap: '10px',
                    padding: '8px 4px', "border-bottom": '1px solid var(--border-subtle)',
                    "border-radius": '6px', transition: 'background 150ms ease',
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.background = 'var(--surface-hover)'}
                  onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                >
                  <div style={{
                    width: '28px', height: '28px', "border-radius": '8px',
                    display: 'flex', "align-items": 'center', "justify-content": 'center',
                    background: isIn ? 'rgba(29,158,117,0.15)' : 'rgba(255,255,255,0.04)',
                    "font-size": 'var(--font-small)', color: isIn ? '#1D9E75' : 'var(--text-muted)',
                  }}>
                    {isIn ? '↓' : '↑'}
                  </div>
                  <div style={{ flex: '1', "min-width": '0' }}>
                    <div style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                      {s(d.merchant_name) || s(d.merchant) || s(d.label) || t('finance.transaction')}
                    </div>
                    <div style={{ display: 'flex', gap: '6px', "margin-top": '1px' }}>
                      <Show when={s(d.category)}>
                        <span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{s(d.category)}</span>
                      </Show>
                      <Show when={shortDate}>
                        <span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{shortDate}</span>
                      </Show>
                    </div>
                  </div>
                  <span class="mono" style={{
                    "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', "flex-shrink": '0',
                    color: isIn ? '#1D9E75' : 'var(--text-primary)',
                  }}>
                    {isIn ? '+' : '-'}{fmtMoney(Math.abs(amt))}
                  </span>
                </div>
              );
            }}</For>
          </div>
        </Show>

        {/* ── ANALYTICS TAB ── */}
        <Show when={tab() === 'analytics'}>
          <div style={{ padding: '8px' }}>
            {/* Income vs Spending summary */}
            <div style={{ display: 'flex', gap: '8px', "margin-bottom": '12px' }}>
              <div style={{ flex: '1', padding: '12px', "border-radius": '10px', background: 'rgba(29,158,117,0.08)', border: '1px solid rgba(29,158,117,0.15)', "text-align": 'center' }}>
                <div style={{ "font-size": '9px', color: '#1D9E75', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>{t('finance.total_income')}</div>
                <div class="mono" style={{ "font-size": '18px', "font-weight": 'var(--font-weight-bold)', color: '#1D9E75', "margin-top": '4px' }}>
                  +{fmtMoney(totalIncome())}
                </div>
                <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '2px' }}>{t('finance.tx_count', { count: String(income().length) })}</div>
              </div>
              <div style={{ flex: '1', padding: '12px', "border-radius": '10px', background: 'rgba(226,75,74,0.08)', border: '1px solid rgba(226,75,74,0.15)', "text-align": 'center' }}>
                <div style={{ "font-size": '9px', color: '#E24B4A', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>{t('finance.total_spending')}</div>
                <div class="mono" style={{ "font-size": '18px', "font-weight": 'var(--font-weight-bold)', color: '#E24B4A', "margin-top": '4px' }}>
                  -{fmtMoney(totalSpending())}
                </div>
                <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '2px' }}>{t('finance.tx_count', { count: String(spending().length) })}</div>
              </div>
            </div>

            {/* Net balance indicator */}
            <div style={{
              padding: '10px 14px', "border-radius": '10px', "margin-bottom": '12px',
              background: totalIncome() - totalSpending() >= 0 ? 'rgba(29,158,117,0.06)' : 'rgba(226,75,74,0.06)',
              border: `1px solid ${totalIncome() - totalSpending() >= 0 ? 'rgba(29,158,117,0.15)' : 'rgba(226,75,74,0.15)'}`,
              display: 'flex', "justify-content": 'space-between', "align-items": 'center',
            }}>
              <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-secondary)' }}>{t('finance.net')}</span>
              <span class="mono" style={{
                "font-size": 'var(--font-h2)', "font-weight": 'var(--font-weight-bold)',
                color: totalIncome() - totalSpending() >= 0 ? '#1D9E75' : '#E24B4A',
              }}>
                {totalIncome() - totalSpending() >= 0 ? '+' : ''}{fmtMoney(totalIncome() - totalSpending())}
              </span>
            </div>

            {/* Spending by category — bar chart */}
            <Show when={categoryBreakdown().length > 0}>
              <div style={{ "margin-bottom": '12px' }}>
                <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: 'var(--text-ghost)', "margin-bottom": '8px', "font-weight": 'var(--font-weight-medium)' }}>{t('finance.by_category')}</div>

                {/* Horizontal percentage bar */}
                <div style={{ display: 'flex', height: '8px', "border-radius": '4px', overflow: 'hidden', "margin-bottom": '10px', background: 'var(--surface-1)' }}>
                  <For each={categoryBreakdown()}>{([_, info]) => (
                    <div style={{
                      width: `${totalSpending() > 0 ? (info.total / totalSpending()) * 100 : 0}%`,
                      background: info.color, "min-width": '2px',
                      transition: 'width 300ms ease',
                    }} />
                  )}</For>
                </div>

                {/* Category list */}
                <For each={categoryBreakdown()}>{([cat, info]) => {
                  const pct = totalSpending() > 0 ? (info.total / totalSpending()) * 100 : 0;
                  return (
                    <div style={{ display: 'flex', "align-items": 'center', gap: '8px', padding: '5px 4px', "border-bottom": '1px solid var(--border-subtle)' }}>
                      <div style={{ width: '8px', height: '8px', "border-radius": '2px', background: info.color, "flex-shrink": '0' }} />
                      <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-primary)', flex: '1' }}>{cat}</span>
                      <span style={{ "font-size": '9px', color: 'var(--text-muted)', "min-width": '32px', "text-align": 'right' }}>{pct.toFixed(0)}%</span>
                      <span class="mono" style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "min-width": '70px', "text-align": 'right' }}>
                        {fmtMoney(info.total)}
                      </span>
                      <span style={{ "font-size": '9px', color: 'var(--text-ghost)', "min-width": '20px', "text-align": 'right' }}>({info.count})</span>
                    </div>
                  );
                }}</For>
              </div>
            </Show>

            {/* Spending trend chart */}
            <Show when={dailySpending().length >= 2}>
              <div style={{ "margin-bottom": '12px' }}>
                <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: 'var(--text-ghost)', "margin-bottom": '6px', "font-weight": 'var(--font-weight-medium)' }}>{t('finance.daily_spending')}</div>
                <svg width="100%" viewBox="0 0 280 80" style={{ overflow: 'visible' }}>
                  <defs>
                    <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color={props.color} stop-opacity="0.25" />
                      <stop offset="100%" stop-color={props.color} stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  {/* Grid lines */}
                  <line x1="0" y1="20" x2="280" y2="20" stroke="var(--border-subtle)" stroke-width="0.5" />
                  <line x1="0" y1="40" x2="280" y2="40" stroke="var(--border-subtle)" stroke-width="0.5" />
                  <line x1="0" y1="60" x2="280" y2="60" stroke="var(--border-subtle)" stroke-width="0.5" />
                  {/* Area + line */}
                  <path d={(() => {
                    const data = dailySpending();
                    if (data.length < 2) return '';
                    const maxVal = Math.max(...data.map(d => d[1]), 1);
                    const w = 280; const h = 80;
                    const pts = data.map((d, i) => `${(i / (data.length - 1)) * w},${h - (d[1] / maxVal) * (h - 12)}`);
                    return `M0,${h} L${pts.join(' L')} L${w},${h} Z`;
                  })()} fill="url(#areaGrad)" />
                  <path d={(() => {
                    const data = dailySpending();
                    if (data.length < 2) return '';
                    const maxVal = Math.max(...data.map(d => d[1]), 1);
                    const w = 280; const h = 80;
                    const pts = data.map((d, i) => `${(i / (data.length - 1)) * w},${h - (d[1] / maxVal) * (h - 12)}`);
                    return `M${pts.join(' L')}`;
                  })()} fill="none" stroke={props.color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                  {/* Data points */}
                  <For each={dailySpending()}>{(d, i) => {
                    const data = dailySpending();
                    const maxVal = Math.max(...data.map(dd => dd[1]), 1);
                    const x = (i() / Math.max(data.length - 1, 1)) * 280;
                    const y = 80 - (d[1] / maxVal) * (80 - 12);
                    return <circle cx={x} cy={y} r="3" fill={props.color} stroke="var(--bg)" stroke-width="1.5" />;
                  }}</For>
                </svg>
                <div style={{ display: 'flex', "justify-content": 'space-between', "font-size": '8px', color: 'var(--text-ghost)', "margin-top": '2px' }}>
                  <span>{dailySpending()[0]?.[0]?.slice(5) || ''}</span>
                  <span>{dailySpending()[Math.floor(dailySpending().length / 2)]?.[0]?.slice(5) || ''}</span>
                  <span>{dailySpending()[dailySpending().length - 1]?.[0]?.slice(5) || ''}</span>
                </div>
              </div>
            </Show>

            {/* Ask Astral for deeper analysis */}
            <button
              onClick={() => {
                const input = document.querySelector('input[placeholder]') as HTMLInputElement;
                if (input) {
                  const text = t('finance.analysis_query');
                  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                  if (nativeSetter) {
                    nativeSetter.call(input, text);
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                  }
                  input.focus();
                  setTimeout(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 50);
                }
              }}
              title={t('finance.ask_analysis_tip')}
              style={{
                width: '100%', padding: '10px', "border-radius": '10px',
                background: `${props.color}15`, border: `1px solid ${props.color}25`,
                color: props.color, cursor: 'pointer',
                "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)',
                display: 'flex', "align-items": 'center', "justify-content": 'center', gap: '6px',
              }}
            >
              <SparkleIcon size={14} /> {t('finance.ask_analysis')}
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
};

// ============ SOCIAL LAYOUT — Responsive: carousel small, feed large, thread on comment ============
const SocialLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [idx, setIdx] = createSignal(0);
  const [expanded, setExpanded] = createSignal<string | null>(null);
  const [threadItem, setThreadItem] = createSignal<DataItem | null>(null);
  const [direction, setDirection] = createSignal<'left' | 'right'>('right');
  const [animKey, setAnimKey] = createSignal(0);
  const [wide, setWide] = createSignal(false);
  let containerRef: HTMLDivElement | undefined;

  // Watch for size changes with ResizeObserver
  const setupObserver = (el: HTMLDivElement) => {
    containerRef = el;
    setWide(el.clientWidth >= 480);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setWide(entry.contentRect.width >= 480);
      }
    });
    observer.observe(el);
  };

  const isWide = () => wide();

  // Sort by timestamp descending
  const sorted = createMemo(() => [...props.items].sort((a, b) => Number(b.data.ts || 0) - Number(a.data.ts || 0)));

  function go(dir: 'left' | 'right') {
    const next = dir === 'right' ? Math.min(sorted().length - 1, idx() + 1) : Math.max(0, idx() - 1);
    if (next === idx()) return;
    setDirection(dir); setExpanded(null); setIdx(next); setAnimKey(k => k + 1);
  }

  return (
    <div ref={setupObserver} style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Thread fullscreen view — loads replies from UADP endpoint */}
      <Show when={threadItem()}>
        <ThreadView item={threadItem()!} color={props.color} onBack={() => setThreadItem(null)} />
      </Show>

      {/* Normal view — always scrollable feed, adapts card size to width */}
      <Show when={!threadItem()}>
        <div style={{ flex: '1', overflow: 'auto', padding: '8px' }}>
          <For each={sorted()}>{(item, i) => (
            <div class="animate-fade-up" style={{ "animation-delay": `${Math.min(i(), 8) * 60}ms`, "margin-bottom": '8px' }}>
              <TweetCard item={item} color={props.color} full={false} onComment={() => setThreadItem(item)} expanded={expanded() === item.id} onExpand={() => setExpanded(e => e === item.id ? null : item.id)} />
            </div>
          )}</For>
          <Show when={sorted().length > 20}>
            <div style={{ padding: '12px', "text-align": 'center', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>
              {t('social.showing_posts', { count: String(sorted().length) })}
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};

/** Thread view — loads replies from UADP /post/:id/thread endpoint */
const ThreadView: Component<{ item: DataItem; color: string; onBack: () => void }> = (props) => {
  const [replies, setReplies] = createSignal<DataItem[]>([]);
  const [loading, setLoading] = createSignal(true);

  // Fetch thread replies from UADP service
  createEffect(() => {
    const postId = props.item.data.id || props.item.id;
    // Derive base URL from item's service — check dataStore for panel info
    const panel = dataStore.panels.find(p => p.items.some(i => i.id === props.item.id));
    if (!panel) { setLoading(false); return; }

    // The service base URL is in the panel's serviceId — we need to call the UADP endpoint
    // Use Tauri IPC or direct fetch. For now, use the agent command.
    const serviceId = panel.serviceId;

    // Build the thread URL from the UADP base
    const uadpBase = (import.meta as any).env?.VITE_UADP_BASE_URL || 'https://uadp.perseusoft.tech';
    const threadUrl = `${uadpBase}/${serviceId}/uadp/v1/post/${encodeURIComponent(postId as string)}/thread`;

    fetch(threadUrl)
      .then(r => r.json())
      .then((data: any) => {
        const replyItems: DataItem[] = (data.replies || []).map((reply: any, i: number) => ({
          id: reply.id || `reply-${i}`,
          serviceId,
          uadpType: reply.uadp_type || 'uadp:post',
          data: reply,
          receivedAt: Date.now(),
        }));
        setReplies(replyItems);
      })
      .catch(e => console.error('[thread] fetch error:', e))
      .finally(() => setLoading(false));
  });

  return (
    <div style={{ flex: '1', overflow: 'auto' }}>
      <div style={{ padding: '8px 12px', "border-bottom": '1px solid var(--border-subtle)', display: 'flex', "align-items": 'center', gap: '8px' }}>
        <button onClick={props.onBack} title={t('social.back_tip')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-text)', "font-size": 'var(--font-caption)' }}>{t('common.back_arrow')}</button>
        <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('social.thread_replies', { count: String(replies().length) })}</span>
      </div>

      {/* Original post */}
      <div style={{ padding: '12px 16px', "border-bottom": '1px solid var(--border-subtle)' }}>
        <TweetCard item={props.item} color={props.color} full={true} onComment={() => {}} />
      </div>

      {/* Replies */}
      <Show when={loading()}>
        <div style={{ padding: '20px', "text-align": 'center', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('social.loading_replies')}</div>
      </Show>

      <Show when={!loading() && replies().length === 0}>
        <div style={{ padding: '20px', "text-align": 'center', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('social.no_replies')}</div>
      </Show>

      <div style={{ padding: '0 8px' }}>
        <For each={replies()}>{(reply, i) => (
          <div class="animate-fade-up" style={{
            "animation-delay": `${i() * 40}ms`,
            "margin-left": '20px',
            "border-left": `2px solid ${props.color}20`,
            "padding-left": '12px',
            "margin-top": '4px',
            "margin-bottom": '4px',
          }}>
            <TweetCard item={reply} color={props.color} full={false} onComment={() => {}} />
          </div>
        )}</For>
      </div>
    </div>
  );
};

/** Reusable tweet card */
const TweetCard: Component<{
  item: DataItem; color: string; full: boolean;
  onComment: () => void; expanded?: boolean; onExpand?: () => void;
}> = (props) => {
  const d = () => props.item.data;
  const author = () => {
    const a = d().author;
    if (typeof a === 'object' && a) { const o = a as any; return { name: s(o.display_name) || s(o.name) || '', handle: s(o.handle) || '', avatar: s(o.avatar_url) || '', verified: !!o.verified }; }
    return { name: '', handle: '', avatar: '', verified: false };
  };
  const body = () => s(d().body) || s(d().content) || s(d().text) || '';
  const media = () => s(d().image_url) || s(d().media_url) || s(d().thumbnail_url) || '';
  // NOTE: named `raw`, not `t` — `t` is the translation function.
  const tags = () => { const raw = d().tags; return Array.isArray(raw) ? (raw as string[]).slice(0, 4) : []; };
  const timeAgo = () => {
    const ts = Number(d().ts || 0);
    const ms = ts > 1e12 ? ts : ts * 1000;
    if (!ms) return '';
    const diff = Date.now() - ms;
    if (diff < 60000) return t('time.now');
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h`;
    return `${Math.floor(diff / 86400000)}d`;
  };
  const isLong = () => body().length > (props.full ? 9999 : 240);
  const isExpanded = () => props.full || !!props.expanded;

  return (
    <div style={{
      background: 'var(--surface-1)', "border-radius": '12px',
      border: `1px solid ${props.color}15`, padding: props.full ? '18px' : '14px',
      transition: 'border-color 200ms ease, box-shadow 200ms ease',
    }}>
      {/* Author */}
      <div style={{ display: 'flex', "align-items": 'center', "justify-content": 'space-between', "margin-bottom": '10px' }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '10px' }}>
          <Show when={author().avatar} fallback={
            <div style={{ width: props.full ? '42px' : '36px', height: props.full ? '42px' : '36px', "border-radius": '50%', background: `linear-gradient(135deg, ${props.color}40, ${props.color}20)`, display: 'flex', "align-items": 'center', "justify-content": 'center', color: props.color, "font-size": props.full ? '17px' : '15px', "font-weight": 'var(--font-weight-semibold)', "flex-shrink": '0' }}>{author().name.charAt(0) || '?'}</div>
          }>
            <img loading="lazy" decoding="async" src={author().avatar} style={{ width: props.full ? '42px' : '36px', height: props.full ? '42px' : '36px', "border-radius": '50%', "object-fit": 'cover', "flex-shrink": '0', border: '2px solid var(--border-subtle)' }} />
          </Show>
          <div>
            <div style={{ display: 'flex', "align-items": 'center', gap: '4px' }}>
              <span style={{ "font-size": props.full ? '14px' : '13px', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{author().name}</span>
              <Show when={author().verified}><span style={{ color: props.color, display: 'inline-flex' }}><CheckIcon size={13} /></span></Show>
            </div>
            <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
              <Show when={author().handle}><span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>@{author().handle}</span></Show>
              <Show when={timeAgo()}><span style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>· {timeAgo()}</span></Show>
            </div>
          </div>
        </div>
        <div style={{ width: '20px', height: '20px', "border-radius": '4px', background: props.color + '15', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
          <span style={{ "font-size": '10px', color: props.color }}>𝕏</span>
        </div>
      </div>

      {/* Body */}
      <div style={{
        "font-size": props.full ? '15px' : '14px', "line-height": '1.65', color: 'var(--text-secondary)',
        "white-space": 'pre-wrap', "word-break": 'break-word',
        ...(!isExpanded() && isLong() ? { "max-height": '120px', overflow: 'hidden', "mask-image": 'linear-gradient(to bottom, black 60%, transparent 100%)', "-webkit-mask-image": 'linear-gradient(to bottom, black 60%, transparent 100%)' } : {}),
      }}>{body()}</div>

      <Show when={isLong() && !props.full}>
        <button onClick={() => props.onExpand?.()} title={t(isExpanded() ? 'social.collapse_tip' : 'social.expand_tip')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '6px 0', "font-size": 'var(--font-small)', color: 'var(--accent-text)', "font-weight": 'var(--font-weight-medium)' }}>
          {isExpanded() ? t('common.show_less') : t('common.read_more')}
        </button>
      </Show>

      {/* Images — single or grid */}
      {(() => {
        const images = d().images as string[] | undefined;
        const singleMedia = media();
        if (images && images.length > 1) {
          return (
            <div style={{
              display: 'grid',
              "grid-template-columns": images.length === 2 ? '1fr 1fr' : images.length === 3 ? '2fr 1fr' : '1fr 1fr',
              "grid-template-rows": images.length > 2 ? '1fr 1fr' : '1fr',
              gap: '2px', "margin-top": '10px', "border-radius": '12px', overflow: 'hidden',
              "max-height": props.full ? '350px' : '200px',
            }}>
              <For each={images.slice(0, 4)}>{(img, i) => (
                <img decoding="async" src={img} style={{
                  width: '100%', height: '100%', "object-fit": 'cover',
                  ...(images.length === 3 && i() === 0 ? { "grid-row": '1 / 3' } : {}),
                }} loading="lazy" />
              )}</For>
            </div>
          );
        } else if (singleMedia) {
          return <img decoding="async" src={singleMedia} style={{ width: '100%', "max-height": props.full ? '300px' : '180px', "object-fit": 'cover', "border-radius": '10px', "margin-top": '10px' }} loading="lazy" />;
        }
        return null;
      })()}

      {/* Thread indicator */}
      <Show when={d().thread_id}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-top": '8px', padding: '6px 10px', "border-radius": '8px', background: props.color + '08', border: `1px solid ${props.color}15` }}>
          <MessageCircleIcon size={15} />
          <span style={{ "font-size": '10px', color: props.color, "font-weight": 'var(--font-weight-medium)' }}>{t('social.part_of_thread')}</span>
        </div>
      </Show>

      {/* Tags */}
      <Show when={tags().length > 0}>
        <div style={{ display: 'flex', gap: '4px', "margin-top": '10px', "flex-wrap": 'wrap' }}>
          <For each={tags()}>{(tag) => (<span style={{ padding: '2px 8px', "border-radius": '10px', "font-size": '10px', background: props.color + '12', color: props.color, "font-weight": 'var(--font-weight-medium)' }}>#{tag}</span>)}</For>
        </div>
      </Show>

      {/* Inline replies preview */}
      <Show when={props.full && d().replies}>
        {(() => {
          const replies = d().replies as any[] | undefined;
          if (!replies || replies.length === 0) return null;
          return (
            <div style={{ "margin-top": '12px', "padding-top": '10px', "border-top": '1px solid var(--border-subtle)' }}>
              <div style={{ "font-size": '10px', color: 'var(--text-ghost)', "margin-bottom": '8px', "text-transform": 'uppercase', "letter-spacing": '0.05em' }}>{t('social.replies')}</div>
              <For each={replies.slice(0, 5)}>{(reply: any) => (
                <div class="animate-fade-up" style={{ display: 'flex', gap: '8px', padding: '6px 0', "border-bottom": '1px solid var(--border-subtle)' }}>
                  <div style={{ width: '20px', height: '20px', "border-radius": '50%', background: props.color + '20', display: 'flex', "align-items": 'center', "justify-content": 'center', "flex-shrink": '0', "font-size": '8px', color: props.color }}>
                    {(s(reply.author?.name) || '?').charAt(0)}
                  </div>
                  <div style={{ flex: '1' }}>
                    <span style={{ "font-size": '10px', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{s(reply.author?.name) || s(reply.author?.handle)}</span>
                    <p style={{ "font-size": 'var(--font-caption)', color: 'var(--text-secondary)', "line-height": '1.4', "margin-top": '2px' }}>{s(reply.body) || s(reply.content)}</p>
                  </div>
                </div>
              )}</For>
            </div>
          );
        })()}
      </Show>

      {/* Engagement */}
      <div style={{ display: 'flex', "align-items": 'center', "margin-top": '12px', "padding-top": '10px', "border-top": '1px solid var(--border-subtle)' }}>
        <Show when={d().likes !== undefined}><EngBtn icon={HeartIcon} count={Number(d().likes)} tip={t('social.eng.likes')} color="var(--text-muted)" hoverColor="#f43f5e" /></Show>
        <EngBtn icon={MessageCircleIcon} count={Number(d().replies_count || d().comments_count || 0)} tip={t('social.eng.replies')} color="var(--text-muted)" hoverColor={props.color} onClick={props.onComment} />
        <Show when={d().reposts !== undefined || d().shares !== undefined}><EngBtn icon={RepeatIcon} count={Number(d().shares || d().reposts)} tip={t('social.eng.reposts')} color="var(--text-muted)" hoverColor="#22c55e" /></Show>
        <Show when={d().bookmarks !== undefined}><EngBtn icon={BookmarkIcon} count={Number(d().bookmarks)} tip={t('social.eng.bookmarks')} color="var(--text-muted)" hoverColor="#f59e0b" /></Show>
        <Show when={d().views !== undefined}><EngBtn icon={EyeIcon} count={Number(d().views)} tip={t('social.eng.views')} color="var(--text-ghost)" hoverColor="var(--text-muted)" /></Show>
      </div>
    </div>
  );
};

/** Engagement button with hover color */
const EngBtn: Component<{ icon: string | Component<{ size?: number }>; count: number; color: string; hoverColor: string; tip?: string; onClick?: () => void }> = (props) => {
  const fmt = () => {
    if (props.count >= 1000000) return `${(props.count / 1000000).toFixed(1)}M`;
    if (props.count >= 1000) return `${(props.count / 1000).toFixed(1)}K`;
    return formatNumber(props.count);
  };
  return (
    <div
      onClick={() => props.onClick?.()}
      title={props.tip}
      style={{
        flex: '1', display: 'flex', "align-items": 'center', "justify-content": 'center',
        gap: '4px', padding: '4px', "border-radius": '6px', cursor: 'pointer',
        "font-size": 'var(--font-caption)', color: props.color, transition: 'color 150ms ease',
      }}
      onMouseEnter={(e) => e.currentTarget.style.color = props.hoverColor}
      onMouseLeave={(e) => e.currentTarget.style.color = props.color}
    >
      <span style={{ "font-size": 'var(--font-small)', display: 'inline-flex', "align-items": 'center' }}>
        {typeof props.icon === 'string' ? props.icon : <Dynamic component={props.icon} size={16} />}
      </span>
      <span class="mono" style={{ "font-size": '10px' }}>{fmt()}</span>
    </div>
  );
};

// ============ PULSE LAYOUT — Instagram/TikTok grid ============
const PulseLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [carouselIdx, setCarouselIdx] = createSignal(0);
  const selected = () => props.items.find(i => i.id === selectedId());

  const photos = createMemo(() => props.items.filter(i => i.data.media_type === 'image' || (!i.data.video_url && !i.data.duration_seconds)));
  const videos = createMemo(() => props.items.filter(i => i.data.media_type === 'video' || !!i.data.video_url || !!i.data.duration_seconds));

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Detail view */}
      <Show when={selected()}>
        <div class="animate-scale-in" style={{ flex: '1', overflow: 'auto' }}>
          <div style={{ padding: '8px 12px', "border-bottom": '1px solid var(--border-subtle)', display: 'flex', "align-items": 'center', "justify-content": 'space-between' }}>
            <button onClick={() => { setSelectedId(null); setCarouselIdx(0); }} title={t('social.back_tip')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-text)', "font-size": 'var(--font-caption)' }}>{t('common.back_arrow')}</button>
            <span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{selected()!.data.media_type as string || 'post'}</span>
          </div>

          {/* Media */}
          {(() => {
            const d = selected()!.data;
            const mediaItems = d.media_items as string[] | undefined;
            const img = s(d.image_url) || s(d.thumbnail_url) || '';

            if (mediaItems && mediaItems.length > 1) {
              // Carousel
              return (
                <div>
                  <img loading="lazy" decoding="async" src={mediaItems[carouselIdx()]} style={{ width: '100%', "max-height": '400px', "object-fit": 'contain', background: '#000' }} />
                  <div style={{ display: 'flex', "align-items": 'center', "justify-content": 'center', gap: '4px', padding: '8px' }}>
                    <For each={mediaItems}>{(_, i) => (
                      <div onClick={() => setCarouselIdx(i())} title={t('social.carousel_dot', { n: String(i() + 1) })} style={{ width: carouselIdx() === i() ? '12px' : '5px', height: '5px', "border-radius": '3px', background: carouselIdx() === i() ? props.color : 'var(--text-ghost)', cursor: 'pointer', transition: 'all 200ms ease' }} />
                    )}</For>
                  </div>
                </div>
              );
            } else if (d.video_url) {
              return (
                <div style={{ background: '#000', display: 'flex', "align-items": 'center', "justify-content": 'center', "min-height": '300px' }}>
                  <div style={{ "text-align": 'center' }}>
                    <img loading="lazy" decoding="async" src={img} style={{ width: '100%', "max-height": '350px', "object-fit": 'contain' }} />
                    <div style={{ padding: '10px', color: 'var(--text-muted)', "font-size": '10px' }}>{t('pulse.video')} · {fmtDuration(Number(d.duration_seconds || 0))}</div>
                  </div>
                </div>
              );
            } else if (img) {
              return <img loading="lazy" decoding="async" src={img} style={{ width: '100%', "max-height": '400px', "object-fit": 'contain', background: '#000' }} />;
            }
            return null;
          })()}

          {/* Caption + engagement */}
          <div style={{ padding: '12px' }}>
            {/* Author */}
            {(() => {
              const d = selected()!.data;
              const a = d.author as any;
              if (a) {
                return (
                  <div style={{ display: 'flex', "align-items": 'center', gap: '8px', "margin-bottom": '8px' }}>
                    <Show when={s(a.avatar_url)} fallback={<div style={{ width: '28px', height: '28px', "border-radius": '50%', background: props.color + '20', "flex-shrink": '0' }} />}>
                      <img loading="lazy" decoding="async" src={s(a.avatar_url)} style={{ width: '28px', height: '28px', "border-radius": '50%', "object-fit": 'cover', "flex-shrink": '0' }} />
                    </Show>
                    <span style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{s(a.name) || s(a.handle)}</span>
                  </div>
                );
              }
              return null;
            })()}

            <p style={{ "font-size": 'var(--font-small)', "line-height": '1.5', color: 'var(--text-secondary)', "white-space": 'pre-wrap' }}>
              {s(selected()!.data.caption) || s(selected()!.data.body) || s(selected()!.data.label)}
            </p>

            {/* Stats row */}
            <div style={{ display: 'flex', gap: '16px', "margin-top": '10px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>
              <Show when={selected()!.data.likes !== undefined}><span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px' }}><HeartIcon size={15} /> {formatNumber(Number(selected()!.data.likes))}</span></Show>
              <Show when={selected()!.data.comments_count || selected()!.data.comments}><span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px' }}><MessageCircleIcon size={15} /> {formatNumber(Number(selected()!.data.comments_count || (selected()!.data.comments as any[])?.length || 0))}</span></Show>
              <Show when={selected()!.data.saves !== undefined}><span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px' }}><BookmarkIcon size={15} /> {formatNumber(Number(selected()!.data.saves))}</span></Show>
              <Show when={selected()!.data.views !== undefined}><span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px' }}><EyeIcon size={15} /> {formatNumber(Number(selected()!.data.views))}</span></Show>
            </div>

            {/* Comments */}
            <Show when={selected()!.data.comments}>
              {(() => {
                const comments = selected()!.data.comments as any[];
                if (!comments || comments.length === 0) return null;
                return (
                  <div style={{ "margin-top": '12px', "padding-top": '10px', "border-top": '1px solid var(--border-subtle)' }}>
                    <For each={comments.slice(0, 6)}>{(c: any) => (
                      <div style={{ display: 'flex', gap: '6px', padding: '4px 0' }}>
                        <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "flex-shrink": '0' }}>{s(c.author?.name) || s(c.author?.handle) || t('pulse.user')}</span>
                        <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-secondary)' }}>{s(c.body) || s(c.content) || s(c.text)}</span>
                      </div>
                    )}</For>
                  </div>
                );
              })()}
            </Show>
          </div>
        </div>
      </Show>

      {/* Feed/Grid view */}
      <Show when={!selected()}>
        <div style={{ flex: '1', overflow: 'auto' }}>
          {/* Vertical feed — like TikTok/Instagram scroll */}
          <For each={props.items}>{(item, i) => {
            const d = item.data;
            const img = s(d.image_url) || s(d.thumbnail_url) || '';
            const isVideo = d.media_type === 'video' || !!d.video_url;
            const author = (() => {
              const a = d.author as any;
              if (a) return { name: s(a.name) || s(a.handle) || '', avatar: s(a.avatar_url) || '' };
              return { name: '', avatar: '' };
            })();
            const caption = s(d.caption) || s(d.body) || s(d.label) || '';

            return (
              <div class="animate-fade-up" style={{
                "animation-delay": `${i() * 40}ms`,
                "border-bottom": '1px solid var(--border-subtle)',
              }}>
                {/* Author row */}
                <div style={{ display: 'flex', "align-items": 'center', gap: '8px', padding: '8px 10px' }}>
                  <Show when={author.avatar} fallback={
                    <div style={{ width: '26px', height: '26px', "border-radius": '50%', background: props.color + '20', "flex-shrink": '0' }} />
                  }>
                    <img loading="lazy" decoding="async" src={author.avatar} style={{ width: '26px', height: '26px', "border-radius": '50%', "object-fit": 'cover', "flex-shrink": '0' }} />
                  </Show>
                  <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{author.name}</span>
                  <Show when={isVideo}>
                    <span style={{ "font-size": '9px', color: 'var(--text-ghost)', padding: '1px 5px', "border-radius": '3px', background: 'var(--surface-2)' }}>{t('pulse.reel')}</span>
                  </Show>
                </div>

                {/* Media — click to open detail */}
                <div title={t('social.open_post')} style={{ position: 'relative', cursor: 'pointer', background: '#000' }} onClick={() => setSelectedId(item.id)}>
                  <Show when={img}>
                    <img decoding="async" src={img} style={{
                      width: '100%',
                      "aspect-ratio": isVideo ? '9/16' : '1',
                      "max-height": '500px',
                      "object-fit": 'cover', display: 'block',
                    }} loading="lazy" />
                  </Show>
                  <Show when={isVideo}>
                    <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.15)' }}>
                      <div style={{ width: '40px', height: '40px', "border-radius": '50%', background: 'rgba(255,255,255,0.9)', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                        <span style={{ "font-size": 'var(--font-h2)', color: '#000', "margin-left": '2px' }}>▶</span>
                      </div>
                    </div>
                  </Show>
                  <Show when={d.duration_seconds}>
                    <span class="mono" style={{ position: 'absolute', bottom: '6px', right: '6px', "font-size": '10px', padding: '2px 6px', "border-radius": '4px', background: 'rgba(0,0,0,0.75)', color: 'var(--text-primary)' }}>
                      {fmtDuration(Number(d.duration_seconds))}
                    </span>
                  </Show>
                </div>

                {/* Engagement + caption */}
                <div style={{ padding: '8px 10px' }}>
                  {/* Action buttons */}
                  <div style={{ display: 'flex', gap: '14px', "margin-bottom": '6px' }}>
                    <Show when={d.likes !== undefined}>
                      <span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px', "font-size": 'var(--font-small)', color: 'var(--text-muted)', cursor: 'pointer' }}><HeartIcon size={15} /> {Number(d.likes as number) > 1000 ? `${(Number(d.likes as number) / 1000).toFixed(1)}K` : String(d.likes)}</span>
                    </Show>
                    <Show when={d.comments_count || d.comments}>
                      <span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px', "font-size": 'var(--font-small)', color: 'var(--text-muted)', cursor: 'pointer' }}><MessageCircleIcon size={15} /> {String(d.comments_count || (d.comments as any[])?.length || 0)}</span>
                    </Show>
                    <Show when={d.saves !== undefined}>
                      <span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px', "font-size": 'var(--font-small)', color: 'var(--text-muted)', cursor: 'pointer' }}><BookmarkIcon size={15} /> {String(d.saves)}</span>
                    </Show>
                    <Show when={d.views !== undefined}>
                      <span style={{ display: 'inline-flex', "align-items": 'center', gap: '4px', "font-size": 'var(--font-small)', color: 'var(--text-ghost)' }}><EyeIcon size={15} /> {Number(d.views as number) > 1000 ? `${(Number(d.views as number) / 1000).toFixed(0)}K` : String(d.views)}</span>
                    </Show>
                  </div>

                  {/* Caption */}
                  <Show when={caption}>
                    <p style={{ "font-size": 'var(--font-small)', color: 'var(--text-secondary)', "line-height": '1.5' }}>
                      <Show when={author.name}><span style={{ "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{author.name} </span></Show>
                      {caption.length > 300 ? caption.slice(0, 300) + '...' : caption}
                    </p>
                  </Show>

                  {/* Tags */}
                  <Show when={d.tags && (d.tags as string[]).length > 0}>
                    <div style={{ display: 'flex', "flex-wrap": 'wrap', gap: '4px', "margin-top": '4px' }}>
                      <For each={(d.tags as string[]).slice(0, 6)}>{(tag) => (
                        <span style={{ "font-size": 'var(--font-caption)', color: props.color }}>{`#${tag}`}</span>
                      )}</For>
                    </div>
                  </Show>

                  {/* Location */}
                  <Show when={d.location}>
                    <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '4px' }}>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={{ display: 'inline', "vertical-align": 'middle', "margin-right": '3px' }}><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                      {s(d.location as unknown)}
                    </div>
                  </Show>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

// ============ PRODUCT LAYOUT — Grid cards ============
const ProductLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [imgIdx, setImgIdx] = createSignal(0);

  const selected = createMemo(() => {
    const id = selectedId();
    return id ? props.items.find(i => i.id === id) : null;
  });

  // Detail View
  const DetailView: Component<{ item: DataItem }> = (detailProps) => {
    const d = detailProps.item.data;
    const images = (): string[] => {
      const list: string[] = [];
      if (Array.isArray(d.images)) for (const img of d.images as string[]) { if (img) list.push(img); }
      const main = s(d.image_url) || s(d.thumbnail_url) || s(d.cover_url);
      if (main && !list.includes(main)) list.unshift(main);
      return list.length > 0 ? list : [];
    };
    const price = numVal(d.price);
    const rating = numVal(d.rating);
    const reviews = numVal(d.review_count || d.reviews_count);
    const brand = s(d.brand) || s(d.manufacturer) || s(d.seller);
    const desc = s(d.description) || s(d.summary) || s(d.details);
    const specs = d.specifications || d.specs || d.attributes;
    const inStock = d.in_stock !== false && d.availability !== 'out_of_stock';
    const category = s(d.category) || s(d.department);

    return (
      <div style={{ padding: '12px', overflow: 'auto', height: '100%' }}>
        {/* Back button */}
        <button
          onClick={() => { setSelectedId(null); setImgIdx(0); }}
          title={t('product.back_tip')}
          style={{ background: 'none', border: 'none', color: 'var(--accent-text)', cursor: 'pointer', "font-size": 'var(--font-small)', "margin-bottom": '8px', padding: '4px 0' }}
        >
          {t('product.back')}
        </button>

        {/* Image gallery */}
        <Show when={images().length > 0}>
          <div style={{ position: 'relative', "border-radius": '10px', overflow: 'hidden', background: '#fff', "margin-bottom": '12px' }}>
            <img loading="lazy" decoding="async"
              src={images()[imgIdx()] || images()[0]}
              style={{ width: '100%', height: '220px', "object-fit": 'contain', padding: '8px' }}
            />
            <Show when={images().length > 1}>
              <div style={{ display: 'flex', gap: '4px', padding: '6px', "justify-content": 'center', background: 'rgba(0,0,0,0.3)' }}>
                <For each={images()}>{(img, idx) => (
                  <div
                    onClick={() => setImgIdx(idx())}
                    title={t('product.view_image', { n: String(idx() + 1) })}
                    style={{
                      width: '36px', height: '36px', "border-radius": '4px', overflow: 'hidden', cursor: 'pointer',
                      border: imgIdx() === idx() ? `2px solid ${props.color}` : '2px solid transparent',
                    }}
                  >
                    <img loading="lazy" decoding="async" src={img} style={{ width: '100%', height: '100%', "object-fit": 'cover' }} />
                  </div>
                )}</For>
              </div>
            </Show>
          </div>
        </Show>

        {/* Category breadcrumb */}
        <Show when={category}>
          <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-bottom": '4px' }}>{category}</div>
        </Show>

        {/* Title */}
        <div style={{ "font-size": 'var(--font-h2)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "line-height": '1.3', "margin-bottom": '6px' }}>
          {s(d.title) || s(d.name)}
        </div>

        {/* Brand */}
        <Show when={brand}>
          <div style={{ "font-size": 'var(--font-caption)', color: 'var(--accent-text)', "margin-bottom": '6px' }}>{t('product.by', { brand })}</div>
        </Show>

        {/* Rating */}
        <Show when={rating > 0}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '8px' }}>
            <div style={{ display: 'flex', gap: '1px' }}>
              <For each={[1,2,3,4,5]}>{(star) => (
                <span style={{ color: star <= Math.round(rating) ? '#f59e0b' : 'var(--text-ghost)', display: 'inline-flex' }}><StarFilledIcon size={13} /></span>
              )}</For>
            </div>
            <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-secondary)' }}>{rating.toFixed(1)}</span>
            <Show when={reviews > 0}>
              <span style={{ "font-size": '10px', color: 'var(--text-muted)' }}>{t('product.reviews', { count: formatNumber(reviews) })}</span>
            </Show>
          </div>
        </Show>

        {/* Price */}
        <div style={{ display: 'flex', "align-items": 'baseline', gap: '8px', "margin-bottom": '12px' }}>
          <span class="mono" style={{ "font-size": '22px', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            ${formatNumber(price, MONEY_DIGITS)}
          </span>
          <Show when={d.original_price || d.compare_at_price}>
            <span class="mono" style={{ "font-size": 'var(--font-small)', color: 'var(--text-muted)', "text-decoration": 'line-through' }}>
              ${formatNumber(numVal(d.original_price || d.compare_at_price), MONEY_DIGITS)}
            </span>
          </Show>
        </div>

        {/* Stock status */}
        <div style={{ "font-size": 'var(--font-caption)', color: inStock ? 'var(--green)' : 'var(--red)', "margin-bottom": '12px', "font-weight": 'var(--font-weight-medium)' }}>
          {inStock ? t('product.in_stock') : t('product.out_of_stock')}
        </div>

        {/* Add to cart */}
        <button
          onClick={() => {
            cartStore.addToCart(d, detailProps.item.serviceId, detailProps.item.serviceId);
          }}
          disabled={!inStock}
          title={t(inStock ? 'product.add_to_cart_tip' : 'product.unavailable_tip')}
          style={{
            width: '100%', padding: '10px', "border-radius": '8px',
            background: inStock ? props.color : 'var(--surface-2)',
            color: inStock ? '#fff' : 'var(--text-muted)',
            border: 'none', cursor: inStock ? 'pointer' : 'not-allowed',
            "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)',
            transition: 'opacity 150ms',
          }}
        >
          {inStock ? t('product.add_to_cart') : t('product.unavailable')}
        </button>

        {/* Description */}
        <Show when={desc}>
          <div style={{ "margin-top": '16px', "border-top": '1px solid var(--border-subtle)', "padding-top": '12px' }}>
            <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "margin-bottom": '6px' }}>{t('product.about')}</div>
            <div style={{ "font-size": 'var(--font-caption)', color: 'var(--text-secondary)', "line-height": '1.6', "white-space": 'pre-wrap' }}>{desc}</div>
          </div>
        </Show>

        {/* Specs */}
        <Show when={specs && typeof specs === 'object'}>
          <div style={{ "margin-top": '12px', "border-top": '1px solid var(--border-subtle)', "padding-top": '12px' }}>
            <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "margin-bottom": '6px' }}>{t('product.specs')}</div>
            <div style={{ display: 'grid', "grid-template-columns": 'auto 1fr', gap: '4px 12px' }}>
              <For each={Object.entries(specs as Record<string, unknown>)}>{([key, val]) => (
                <>
                  <span style={{ "font-size": '10px', color: 'var(--text-muted)', "text-transform": 'capitalize' }}>{key.replace(/_/g, ' ')}</span>
                  <span style={{ "font-size": '10px', color: 'var(--text-secondary)' }}>{String(val)}</span>
                </>
              )}</For>
            </div>
          </div>
        </Show>
      </div>
    );
  };

  return (
    <div style={{ height: '100%', overflow: 'auto' }}>
      <Show when={selected()} fallback={
        <div style={{ display: 'grid', "grid-template-columns": 'repeat(auto-fill, minmax(160px, 1fr))', gap: '8px', padding: '8px' }}>
          <For each={props.items}>{(item) => {
            const d = item.data;
            const img = s(d.thumbnail_url) || s(d.image_url) || s(d.cover_url) || (Array.isArray(d.images) ? s((d.images as string[])[0]) : '');
            const price = numVal(d.price);
            const rating = numVal(d.rating);
            const brand = s(d.brand) || s(d.manufacturer);
            return (
              <div
                class="hover-lift"
                style={{
                  background: 'var(--surface-1)', "border-radius": '10px', overflow: 'hidden',
                  border: '1px solid var(--border-subtle)', cursor: 'pointer',
                }}
                onClick={() => { setSelectedId(item.id); setImgIdx(0); }}
                title={t('product.open_tip')}
              >
                {/* Product image */}
                <div style={{ position: 'relative', background: '#fff', height: '120px', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                  <Show when={img} fallback={
                    <div style={{ width: '100%', height: '100%', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'var(--surface-2)' }}>
                      <PackageIcon size={28} style={{ opacity: '0.3' }} />
                    </div>
                  }>
                    <img decoding="async" src={img} style={{ "max-width": '90%', "max-height": '100px', "object-fit": 'contain' }} loading="lazy" />
                  </Show>
                </div>

                {/* Product info */}
                <div style={{ padding: '8px 10px' }}>
                  {/* Title — 2 lines max */}
                  <div style={{
                    "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)', color: 'var(--text-primary)',
                    overflow: 'hidden', display: '-webkit-box',
                    "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical',
                    "line-height": '1.3', height: '28px',
                  }}>
                    {s(d.title) || s(d.name)}
                  </div>

                  {/* Brand */}
                  <Show when={brand}>
                    <div style={{ "font-size": '9px', color: 'var(--text-muted)', "margin-top": '2px' }}>{brand}</div>
                  </Show>

                  {/* Rating */}
                  <Show when={rating > 0}>
                    <div style={{ display: 'flex', "align-items": 'center', gap: '2px', "margin-top": '3px' }}>
                      <For each={[1,2,3,4,5]}>{(star) => (
                        <span style={{ color: star <= Math.round(rating) ? '#f59e0b' : 'var(--text-ghost)', display: 'inline-flex' }}><StarFilledIcon size={11} /></span>
                      )}</For>
                      <span style={{ "font-size": '9px', color: 'var(--text-muted)', "margin-left": '2px' }}>{rating.toFixed(1)}</span>
                    </div>
                  </Show>

                  {/* Price */}
                  <div style={{ display: 'flex', "align-items": 'baseline', gap: '4px', "margin-top": '4px' }}>
                    <span class="mono" style={{ "font-size": 'var(--font-body)', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
                      ${formatNumber(price, MONEY_DIGITS)}
                    </span>
                    <Show when={d.original_price || d.compare_at_price}>
                      <span class="mono" style={{ "font-size": '10px', color: 'var(--text-muted)', "text-decoration": 'line-through' }}>
                        ${formatNumber(numVal(d.original_price || d.compare_at_price), MONEY_DIGITS)}
                      </span>
                    </Show>
                  </div>

                  {/* Quick add to cart */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      cartStore.addToCart(d, item.serviceId, item.serviceId);
                    }}
                    title={t('product.quick_add_tip')}
                    style={{
                      width: '100%', padding: '5px', "margin-top": '6px', "border-radius": '6px',
                      background: `${props.color}20`, color: props.color,
                      border: `1px solid ${props.color}30`, cursor: 'pointer',
                      "font-size": '10px', "font-weight": 'var(--font-weight-semibold)',
                    }}
                  >
                    {t('product.quick_add')}
                  </button>
                </div>
              </div>
            );
          }}</For>
        </div>
      }>
        <DetailView item={selected()!} />
      </Show>
    </div>
  );
};

// ============ MUSIC LAYOUT — Music player with now playing + track list ============
const MusicLayout: Component<{ items: DataItem[]; color: string; panelId?: string }> = (props) => {
  const [playingIdx, setPlayingIdx] = createSignal<number | null>(null);

  const nowPlaying = () => playingIdx() !== null ? props.items[playingIdx()!] : null;
  const npData = () => nowPlaying()?.data || {};
  const npArtist = () => {
    const a = npData().artist;
    return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || '';
  };
  const npAlbum = () => {
    const a = npData().album;
    return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || '';
  };
  const npCover = () => {
    const al = npData().album;
    const cover = typeof al === 'object' && al ? s((al as any).cover_url) : '';
    return cover || s(npData().cover_url) || s(npData().thumbnail_url) || s(npData().image_url) || '';
  };
  const npSc = () => s(npData().soundcloud_url);

  const [shuffle, setShuffle] = createSignal(false);
  const [repeat, setRepeat] = createSignal<'off' | 'all' | 'one'>('off');
  const [paused, setPaused] = createSignal(false);
  const [elapsed, setElapsed] = createSignal(0);
  let progressTimer: ReturnType<typeof setInterval> | null = null;

  function startProgress() {
    stopProgress();
    setPaused(false);
    progressTimer = setInterval(() => setElapsed(e => e + 1), 1000);
  }
  function stopProgress() {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
  }
  function resumeProgress() {
    stopProgress();
    setPaused(false);
    progressTimer = setInterval(() => setElapsed(e => e + 1), 1000);
  }

  onCleanup(() => stopProgress());

  const isPlaying = () => playingIdx() !== null && !paused();
  const hasTrack = () => playingIdx() !== null;

  const progressPct = () => {
    const dur = Number(npData().duration_seconds || 0);
    if (!dur || !hasTrack()) return 0;
    return Math.min(100, (elapsed() / dur) * 100);
  };

  const elapsedFmt = () => fmtDuration(elapsed());

  // Astral's own player, as far as Rust's media referee is concerned: the OS
  // media keys reach it through `media:key`, and a streaming service starting
  // with sound pauses it (`store/streaming-media.ts`).
  const localPlayerId = `music:${props.panelId ?? createUniqueId()}`;
  const unregisterLocal = registerLocalPlayer(localPlayerId, {
    pause: () => { if (isPlaying()) togglePlay(); },
    play: () => { if (hasTrack() && !isPlaying()) togglePlay(); },
    toggle: () => { if (hasTrack()) togglePlay(); },
    next: () => next(),
    prev: () => prev(),
  });
  let ownNowPlaying: unknown = null;
  onCleanup(() => {
    unregisterLocal();
    // The panel is gone: so is its track, and the top bar must not keep a pill
    // whose buttons drive a component that no longer exists.
    if ((window as any).__astral_now_playing === ownNowPlaying && ownNowPlaying) {
      (window as any).__astral_now_playing = null;
      window.dispatchEvent(new CustomEvent('astral:nowplaying'));
    }
  });

  // Export now-playing info for the mini player in Topbar
  createEffect(() => {
    const duration = Number(npData().duration_seconds || 0);
    reportLocalPlayer(localPlayerId, hasTrack()
      ? {
          playing: isPlaying(),
          title: s(npData().title) || s(npData().name) || '',
          artist: npArtist(),
          ...(npCover() ? { artwork: npCover() } : {}),
          position: elapsed(),
          ...(duration > 0 ? { duration } : {}),
          present: true,
        }
      : { playing: false, present: false });
    if (hasTrack()) {
      ownNowPlaying = (window as any).__astral_now_playing = {
        title: s(npData().title) || s(npData().name) || '',
        artist: npArtist(),
        cover: npCover(),
        playing: isPlaying(),
        elapsed: elapsed(),
        duration: Number(npData().duration_seconds || 0),
        color: props.color,
        panelId: props.panelId,
        onToggle: () => togglePlay(),
        onNext: () => next(),
        onPrev: () => prev(),
      };
    } else if ((window as any).__astral_now_playing === ownNowPlaying) {
      (window as any).__astral_now_playing = ownNowPlaying = null;
    }
    // Dispatch event so Topbar can react
    window.dispatchEvent(new CustomEvent('astral:nowplaying'));
  });

  function play(idx: number) {
    if (playingIdx() === idx) {
      // Toggle pause/resume on same track
      togglePlay();
    } else {
      setPlayingIdx(idx);
      setElapsed(0);
      startProgress();
    }
  }

  function togglePlay() {
    if (paused()) {
      resumeProgress();
    } else {
      setPaused(true);
      stopProgress();
    }
  }
  function next() {
    const cur = playingIdx();
    if (cur === null) return;
    if (shuffle()) {
      setPlayingIdx(Math.floor(Math.random() * props.items.length));
    } else if (cur < props.items.length - 1) {
      setPlayingIdx(cur + 1);
    } else if (repeat() === 'all') {
      setPlayingIdx(0);
    }
    startProgress();
  }
  function prev() {
    const cur = playingIdx();
    if (cur !== null && cur > 0) { setPlayingIdx(cur - 1); startProgress(); }
  }
  function toggleRepeat() {
    setRepeat(r => r === 'off' ? 'all' : r === 'all' ? 'one' : 'off');
  }

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Now Playing card — shows when a track is selected (even if paused) */}
      <Show when={hasTrack() && nowPlaying()}>
        <div class="animate-scale-in" style={{
          margin: '8px', "border-radius": '14px', overflow: 'hidden',
          background: `linear-gradient(145deg, ${props.color}20, #0a0a12)`,
          border: `1px solid ${props.color}25`,
        }}>
          <div style={{ display: 'flex', gap: '12px', padding: '12px' }}>
            {/* Album art */}
            <div style={{ position: 'relative', width: '72px', height: '72px', "flex-shrink": '0' }}>
              <Show when={npCover()} fallback={
                <div style={{ width: '72px', height: '72px', "border-radius": '10px', background: `linear-gradient(135deg, ${props.color}40, ${props.color}15)`, display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                  <span style={{ "font-size": '28px', opacity: '0.6' }}>♫</span>
                </div>
              }>
                <img loading="lazy" decoding="async" src={npCover()} style={{ width: '72px', height: '72px', "border-radius": '10px', "object-fit": 'cover', "box-shadow": `0 4px 16px ${props.color}30` }} />
              </Show>
              {/* Spinning indicator when playing */}
              <div style={{
                position: 'absolute', inset: '-3px', "border-radius": '13px',
                border: `2px solid ${props.color}40`,
                "border-top-color": props.color,
                animation: isPlaying() ? 'spin 3s linear infinite' : 'none',
              }} />
            </div>

            {/* Track info */}
            <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', "justify-content": 'center' }}>
              <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                {s(npData().title) || s(npData().name)}
              </div>
              <div style={{ "font-size": 'var(--font-caption)', color: props.color, "margin-top": '2px' }}>{npArtist()}</div>
              <Show when={npAlbum()}><div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '1px' }}>{npAlbum()}</div></Show>

              {/* Controls */}
              <div style={{ display: 'flex', "align-items": 'center', gap: '4px', "margin-top": '8px' }}>
                <MusicBtn onClick={() => setShuffle(s => !s)} size={22} label={t(shuffle() ? 'music.shuffle_off' : 'music.shuffle_on')} active={shuffle()}>⇄</MusicBtn>
                <MusicBtn onClick={prev} size={24} label={t('player.prev')}>⏮</MusicBtn>
                <MusicBtn onClick={togglePlay} size={32} label={t(isPlaying() ? 'player.pause' : 'player.play')} accent={props.color}>
                  {isPlaying() ? '⏸' : '▶'}
                </MusicBtn>
                <MusicBtn onClick={next} size={24} label={t('player.next')}>⏭</MusicBtn>
                <MusicBtn onClick={toggleRepeat} size={22} label={t(repeat() === 'off' ? 'music.repeat_all' : repeat() === 'all' ? 'music.repeat_one' : 'music.repeat_off')} active={repeat() !== 'off'}>
                  <Dynamic component={repeat() === 'one' ? RepeatOneIcon : RepeatIcon} size={12} />
                </MusicBtn>
                <div style={{ flex: '1' }} />
                <Show when={npData().duration_seconds}>
                  <span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>{fmtDuration(Number(npData().duration_seconds))}</span>
                </Show>
              </div>
            </div>
          </div>

          {/* Progress bar + time */}
          <div style={{ padding: '0 12px 6px', display: 'flex', "align-items": 'center', gap: '8px' }}>
            <span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)', "min-width": '30px' }}>{elapsedFmt()}</span>
            <div title={t('music.seek')} style={{ flex: '1', height: '3px', background: 'var(--surface-2)', "border-radius": '2px', overflow: 'hidden', cursor: 'pointer' }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = (e.clientX - rect.left) / rect.width;
                const dur = Number(npData().duration_seconds || 0);
                if (dur) setElapsed(Math.floor(pct * dur));
              }}>
              <div style={{ height: '100%', width: `${progressPct()}%`, background: props.color, "border-radius": '2px', transition: 'width 1s linear' }} />
            </div>
            <span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)', "min-width": '30px', "text-align": 'right' }}>
              {npData().duration_seconds ? fmtDuration(Number(npData().duration_seconds)) : ''}
            </span>
          </div>

          {/* SoundCloud embed (hidden visual, plays audio) */}
          <Show when={npSc() && isPlaying()}>
            <iframe
              width="100%" height="0" scrolling="no" frameborder="no" allow="autoplay"
              src={`https://w.soundcloud.com/player/?url=${encodeURIComponent(npSc())}&color=%23${props.color.replace('#','')}&auto_play=true&hide_related=true&show_comments=false&show_user=false&show_reposts=false&visual=false`}
              style={{ border: 'none', height: '1px', opacity: '0', position: 'absolute' }}
            />
          </Show>
        </div>
      </Show>

      {/* Track list — responsive: list when narrow, album grid when wide */}
      <TrackList items={props.items} color={props.color} playingIdx={playingIdx()} onPlay={play} />
    </div>
  );
};

/** Responsive track list — list view when narrow, album card grid when wide */
const TrackList: Component<{ items: DataItem[]; color: string; playingIdx: number | null; onPlay: (idx: number) => void }> = (props) => {
  const [wide, setWide] = createSignal(false);
  const setup = (el: HTMLDivElement) => {
    setWide(el.clientWidth >= 500);
    new ResizeObserver((entries) => { for (const e of entries) setWide(e.contentRect.width >= 500); }).observe(el);
  };

  return (
    <div ref={setup} style={{ flex: '1', overflow: 'auto' }}>
      <Show when={wide()} fallback={
        /* NARROW — compact list */
        <For each={props.items}>{(item, i) => {
          const d = item.data;
          const artist = (() => { const a = d.artist; return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || ''; })();
          const album = (() => { const a = d.album; return typeof a === 'object' && a ? (a as any) : null; })();
          const cover = album?.cover_url || s(d.cover_url) || s(d.thumbnail_url) || '';
          const isActive = () => props.playingIdx === i();
          const hasSc = !!s(d.soundcloud_url);
          return (
            <div class="animate-fade-up" style={{
              "animation-delay": `${i() * 35}ms`,
              display: 'flex', "align-items": 'center', gap: '10px',
              padding: '6px 10px', cursor: 'pointer',
              background: isActive() ? `${props.color}10` : 'transparent',
              "border-left": isActive() ? `3px solid ${props.color}` : '3px solid transparent',
              transition: 'all 150ms ease',
            }} title={t('music.play_track')} onClick={() => props.onPlay(i())}
              onMouseEnter={(e) => { if (!isActive()) e.currentTarget.style.background = 'var(--surface-hover)'; }}
              onMouseLeave={(e) => { if (!isActive()) e.currentTarget.style.background = 'transparent'; }}
            >
              <div style={{ width: '20px', "text-align": 'center', "flex-shrink": '0' }}>
                <Show when={isActive()} fallback={<span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>{i() + 1}</span>}>
                  <span style={{ color: props.color, "font-size": 'var(--font-small)' }}>♫</span>
                </Show>
              </div>
              <Show when={cover} fallback={<div style={{ width: '36px', height: '36px', "border-radius": '6px', background: props.color + '15', "flex-shrink": '0', display: 'flex', "align-items": 'center', "justify-content": 'center' }}><span style={{ "font-size": 'var(--font-body)', opacity: '0.4' }}>♪</span></div>}>
                <img decoding="async" src={cover} style={{ width: '36px', height: '36px', "border-radius": '6px', "object-fit": 'cover', "flex-shrink": '0', "box-shadow": isActive() ? `0 2px 8px ${props.color}30` : 'none', transition: 'box-shadow 200ms ease' }} loading="lazy" />
              </Show>
              <div style={{ flex: '1', "min-width": '0' }}>
                <div style={{ "font-size": 'var(--font-small)', "font-weight": isActive() ? 'var(--font-weight-semibold)' : 'var(--font-weight-medium)', color: isActive() ? props.color : 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{s(d.title) || s(d.name)}</div>
                <div style={{ "font-size": '10px', color: 'var(--text-muted)' }}>{artist}{album ? ` · ${s(album.name)}` : ''}</div>
              </div>
              <Show when={hasSc}><span style={{ "font-size": '8px', padding: '1px 4px', "border-radius": '3px', background: '#ff550015', color: '#ff5500', "flex-shrink": '0' }}>SC</span></Show>
              <Show when={d.duration_seconds}><span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)', "flex-shrink": '0' }}>{fmtDuration(Number(d.duration_seconds))}</span></Show>
            </div>
          );
        }}</For>
      }>
        {/* WIDE — album art grid cards */}
        <div style={{ display: 'grid', "grid-template-columns": 'repeat(auto-fill, minmax(140px, 1fr))', gap: '8px', padding: '10px' }}>
          <For each={props.items}>{(item, i) => {
            const d = item.data;
            const artist = (() => { const a = d.artist; return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || ''; })();
            const album = (() => { const a = d.album; return typeof a === 'object' && a ? (a as any) : null; })();
            const cover = album?.cover_url || s(d.cover_url) || s(d.thumbnail_url) || '';
            const isActive = () => props.playingIdx === i();
            const hasSc = !!s(d.soundcloud_url);

            return (
              <div
                class="animate-fade-up hover-lift"
                title={t('music.play_track')}
                style={{
                  "animation-delay": `${i() * 40}ms`,
                  "border-radius": '10px', overflow: 'hidden', cursor: 'pointer',
                  background: isActive() ? `${props.color}12` : 'var(--surface-1)',
                  border: isActive() ? `2px solid ${props.color}` : '2px solid transparent',
                  transition: 'all 200ms ease',
                }}
                onClick={() => props.onPlay(i())}
              >
                {/* Cover art — large */}
                <div style={{ position: 'relative', "aspect-ratio": '1', background: '#111' }}>
                  <Show when={cover} fallback={
                    <div style={{ width: '100%', height: '100%', background: `linear-gradient(135deg, ${props.color}30, ${props.color}08)`, display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                      <span style={{ "font-size": '36px', opacity: '0.3' }}>♫</span>
                    </div>
                  }>
                    <img decoding="async" src={cover} style={{ width: '100%', height: '100%', "object-fit": 'cover' }} loading="lazy" />
                  </Show>

                  {/* Play overlay */}
                  <div style={{
                    position: 'absolute', inset: '0',
                    display: 'flex', "align-items": 'center', "justify-content": 'center',
                    background: isActive() ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0)',
                    transition: 'background 200ms ease',
                  }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(0,0,0,0.35)'}
                    onMouseLeave={(e) => { if (!isActive()) e.currentTarget.style.background = 'rgba(0,0,0,0)'; }}
                  >
                    <Show when={isActive()}>
                      <div style={{
                        width: '36px', height: '36px', "border-radius": '50%',
                        background: props.color, display: 'flex', "align-items": 'center', "justify-content": 'center',
                        "box-shadow": `0 4px 12px ${props.color}50`,
                        animation: 'spin 3s linear infinite',
                      }}>
                        <span style={{ color: 'var(--text-primary)', "font-size": 'var(--font-body)' }}>♫</span>
                      </div>
                    </Show>
                  </div>

                  {/* Duration badge */}
                  <Show when={d.duration_seconds}>
                    <span class="mono" style={{ position: 'absolute', bottom: '4px', right: '4px', "font-size": '9px', padding: '1px 5px', "border-radius": '3px', background: 'rgba(0,0,0,0.75)', color: 'var(--text-primary)' }}>
                      {fmtDuration(Number(d.duration_seconds))}
                    </span>
                  </Show>

                  {/* SC badge */}
                  <Show when={hasSc}>
                    <span style={{ position: 'absolute', top: '4px', right: '4px', "font-size": '7px', padding: '1px 4px', "border-radius": '3px', background: '#ff5500', color: 'var(--text-primary)', "font-weight": 'var(--font-weight-semibold)' }}>SC</span>
                  </Show>
                </div>

                {/* Track info */}
                <div style={{ padding: '8px' }}>
                  <div style={{
                    "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)',
                    color: isActive() ? props.color : 'var(--text-primary)',
                    overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
                  }}>{s(d.title) || s(d.name)}</div>
                  <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '2px', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                    {artist}
                  </div>
                  <Show when={album}>
                    <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '1px' }}>{s(album.name)}</div>
                  </Show>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

/** Music control button */
const MusicBtn: Component<{ onClick: () => void; size: number; label?: string; accent?: string; active?: boolean; children: any }> = (props) => (
  <button onClick={props.onClick} title={props.label} aria-label={props.label} style={{
    width: `${props.size}px`, height: `${props.size}px`, "border-radius": '50%',
    display: 'flex', "align-items": 'center', "justify-content": 'center',
    background: props.accent ? props.accent : props.active ? 'var(--accent)' : 'var(--surface-2)',
    border: 'none', cursor: 'pointer',
    color: props.accent || props.active ? '#fff' : 'var(--text-secondary)',
    "font-size": `${props.size * 0.4}px`, transition: 'transform 100ms ease, background 150ms ease',
  }}
    onMouseDown={(e) => e.currentTarget.style.transform = 'scale(0.9)'}
    onMouseUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
  >{props.children}</button>
);

// ============ ARTICLE LAYOUT — List + inline reader ============
// ============ CHAT INPUT — interactive message composer ============
const ChatInput: Component<{ color: string; onSend: (text: string) => void }> = (props) => {
  const [text, setText] = createSignal('');
  const send = () => {
    // NOTE: named `body`, not `t` — `t` is the translation function.
    const body = text().trim();
    if (!body) return;
    props.onSend(body);
    setText('');
  };
  return (
    <div style={{
      padding: '10px 12px 14px', display: 'flex', gap: '8px', "align-items": 'center',
      "border-top": '1px solid rgba(255,255,255,0.06)', "flex-shrink": '0',
    }}>
      <input
        type="text"
        placeholder={t('chatpanel.type_message')}
        value={text()}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }}
        style={{
          flex: '1', padding: '9px 16px', "border-radius": '22px',
          background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)',
          "font-size": 'var(--font-small)', color: 'var(--text-primary)', outline: 'none',
          "font-family": 'inherit',
        }}
      />
      <div
        onClick={send}
        title={t('chatlayout.send_tip')}
        style={{
          width: '34px', height: '34px', "border-radius": '50%',
          background: text().trim() ? props.color : 'rgba(255,255,255,0.08)',
          display: 'flex', "align-items": 'center', "justify-content": 'center',
          cursor: text().trim() ? 'pointer' : 'default', "flex-shrink": '0',
          "box-shadow": text().trim() ? `0 2px 8px ${props.color}40` : 'none',
          transition: 'all 150ms',
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill={text().trim() ? '#fff' : 'var(--text-ghost)'} stroke="none"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
      </div>
    </div>
  );
};

// ============ CHAT LAYOUT — WhatsApp-style conversations ============
const ChatLayout: Component<{ items: DataItem[]; filterQuery?: string; color: string }> = (props) => {
  const [openConvId, setOpenConvId] = createSignal<string | null>(null);
  const [messages, setMessages] = createSignal<any[]>([]);
  const [loadingMsgs, setLoadingMsgs] = createSignal(false);

  const sorted = createMemo(() =>
    [...props.items].sort((a, b) => Number(b.data.ts || 0) - Number(a.data.ts || 0))
  );

  const convName = (d: Record<string, unknown>) =>
    s(d.name) || s(d.conversation_name) || s(d.title) || t('chat.title');

  const lastMsg = (d: Record<string, unknown>) => {
    const lm = d.last_message;
    if (typeof lm === 'object' && lm) return s((lm as any).body) || s((lm as any).text) || '';
    return s(d.body) || s(d.text) || '';
  };

  // Filter conversations by search query — only affects the list, not the open conversation
  const filteredConvs = createMemo(() => {
    const q = (props.filterQuery || '').toLowerCase().trim();
    if (!q) return sorted();
    return sorted().filter(item => {
      const d = item.data;
      const text = [
        convName(d), lastMsg(d),
        typeof d.members === 'object' && Array.isArray(d.members)
          ? (d.members as any[]).map(m => typeof m === 'object' ? m.name : m).join(' ')
          : '',
      ].join(' ').toLowerCase();
      return text.includes(q);
    });
  });

  const openConv = () => props.items.find(i => i.id === openConvId());

  const timeAgo = (ts: unknown) => {
    const now = Date.now() / 1000;
    const diff = now - Number(ts || 0);
    if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))}m`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
    return `${Math.floor(diff / 86400)}d`;
  };

  const avatarColor = (name: string) => {
    const colors = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  };

  const openConversation = (item: DataItem) => {
    setOpenConvId(item.id);
    setLoadingMsgs(true);

    // Try to fetch messages from UADP endpoint
    const convId = s(item.data.id) || item.id;
    const serviceId = dataStore.panels.find(p => p.items.some(i => i.id === item.id))?.serviceId || 'echo';
    const uadpBase = (import.meta as any).env?.VITE_UADP_BASE_URL || 'https://uadp.perseusoft.tech';
    const url = `${uadpBase}/${serviceId}/uadp/v1/conversation/${encodeURIComponent(convId)}`;

    fetch(url)
      .then(r => r.json())
      .then((data: any) => {
        const msgs = data.messages || data.items || [];
        setMessages(msgs);
      })
      .catch(() => {
        // Fallback: if the item itself has messages
        const msgs = item.data.messages;
        setMessages(Array.isArray(msgs) ? msgs as any[] : []);
      })
      .finally(() => setLoadingMsgs(false));
  };

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* ─── Conversation messages ─── */}
      <Show when={openConv()}>
        {(() => {
          const d = openConv()!.data;
          const name = convName(d);

          return (
            <div style={{ flex: '1', display: 'flex', "flex-direction": 'column', overflow: 'hidden' }}>
              {/* Chat header */}
              <div style={{
                padding: '10px 12px', display: 'flex', "align-items": 'center', gap: '10px',
                "border-bottom": '1px solid rgba(255,255,255,0.06)',
                background: 'rgba(255,255,255,0.02)',
              }}>
                <button onClick={() => setOpenConvId(null)} title={t('chatlayout.back')} aria-label={t('chatlayout.back')} style={{
                  background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)',
                  padding: '4px', display: 'flex',
                }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
                </button>
                <div style={{
                  width: '28px', height: '28px', "border-radius": '50%',
                  background: avatarColor(name), display: 'flex',
                  "align-items": 'center', "justify-content": 'center',
                  "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-bold)', color: '#fff',
                }}>{name.charAt(0).toUpperCase()}</div>
                <div>
                  <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{name}</div>
                  <Show when={d.members}>
                    <div style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{t('chatpanel.members', { count: String((d.members as any[])?.length || 0) })}</div>
                  </Show>
                </div>
              </div>

              {/* Messages */}
              <div ref={(el) => {
                // Auto-scroll to bottom when messages load or new message sent
                createEffect(() => {
                  messages(); // track dependency
                  setTimeout(() => el.scrollTop = el.scrollHeight, 50);
                });
              }} style={{ flex: '1', overflow: 'auto', padding: '12px', display: 'flex', "flex-direction": 'column', gap: '4px' }}>
                <Show when={loadingMsgs()}>
                  <div style={{ "text-align": 'center', padding: '20px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('chatpanel.loading')}</div>
                </Show>
                <Show when={!loadingMsgs() && messages().length === 0}>
                  <div style={{ "text-align": 'center', padding: '20px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('chatpanel.no_messages')}</div>
                </Show>
                <For each={messages()}>{(msg, i) => {
                  const isMe = (msg.author?.id === 'jose_espana' || msg.author?.name === 'Jose Espana');
                  const msgAuthor = msg.author?.name || t('common.unknown');

                  return (
                    <div class="animate-fade-up" style={{
                      "animation-delay": `${Math.min(i(), 15) * 20}ms`,
                      display: 'flex', "flex-direction": 'column',
                      "align-items": isMe ? 'flex-end' : 'flex-start',
                      "max-width": '85%',
                      "align-self": isMe ? 'flex-end' : 'flex-start',
                    }}>
                      <Show when={!isMe}>
                        <span style={{ "font-size": '9px', color: avatarColor(msgAuthor), "font-weight": 'var(--font-weight-semibold)', "margin-bottom": '1px', "padding-left": '8px' }}>
                          {msgAuthor}
                        </span>
                      </Show>
                      <div style={{
                        padding: '8px 12px', "border-radius": isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                        background: isMe ? props.color : 'rgba(255,255,255,0.08)',
                        color: isMe ? '#fff' : 'var(--text-primary)',
                        "font-size": 'var(--font-small)', "line-height": '1.5',
                      }}>
                        {msg.body || msg.text || msg.content || ''}
                      </div>
                      <span style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '2px', padding: '0 8px' }}>
                        {timeAgo(msg.ts)}
                      </span>
                    </div>
                  );
                }}</For>
              </div>

              {/* Input bar — interactive, simulates sending */}
              <ChatInput color={props.color} onSend={(text) => {
                setMessages(prev => [...prev, {
                  uadp_type: 'uadp:message', id: `msg-${Date.now()}`,
                  body: text, author: { id: 'jose_espana', name: 'Jose Espana' },
                  ts: Date.now() / 1000, read: true,
                }]);
              }} />
            </div>
          );
        })()}
      </Show>

      {/* ─── Conversation list ─── */}
      <Show when={!openConv()}>
        <div style={{ flex: '1', overflow: 'auto' }}>
          <Show when={props.filterQuery && filteredConvs().length === 0}>
            <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', padding: '20px 16px', gap: '6px' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="1.5" style={{ opacity: '0.5' }}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
              <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('chatpanel.no_matches', { query: props.filterQuery ?? '' })}</span>
            </div>
          </Show>
          <For each={filteredConvs()}>{(item, i) => {
            const d = item.data;
            const name = convName(d);
            const unread = Number(d.unread_count || 0);
            const isMuted = !!d.muted;

            return (
              <div
                class="animate-fade-up"
                style={{
                  "animation-delay": `${Math.min(i(), 10) * 35}ms`,
                  display: 'flex', "align-items": 'center', gap: '10px',
                  padding: '10px 14px', cursor: 'pointer',
                  "border-bottom": '1px solid rgba(255,255,255,0.03)',
                  transition: 'background 150ms',
                }}
                title={t('chatlayout.open_conv')}
                onClick={() => openConversation(item)}
                onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.04)'}
                onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
              >
                {/* Avatar */}
                <div style={{
                  width: '40px', height: '40px', "border-radius": '50%',
                  background: avatarColor(name), display: 'flex',
                  "align-items": 'center', "justify-content": 'center',
                  "font-size": 'var(--font-h2)', "font-weight": 'var(--font-weight-bold)', color: '#fff',
                  "flex-shrink": '0',
                }}>{name.charAt(0).toUpperCase()}</div>

                {/* Info */}
                <div style={{ flex: '1', "min-width": '0' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '4px', "margin-bottom": '2px' }}>
                    <span style={{ "font-size": 'var(--font-small)', "font-weight": unread ? 'var(--font-weight-bold)' : 'var(--font-weight-medium)', color: 'var(--text-primary)', flex: '1', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                      {name}
                    </span>
                    <span style={{ "font-size": '10px', color: 'var(--text-ghost)', "flex-shrink": '0' }}>
                      {timeAgo(d.last_message && typeof d.last_message === 'object' ? (d.last_message as any).ts : d.ts)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
                    <span style={{
                      "font-size": 'var(--font-caption)', color: unread ? 'var(--text-secondary)' : 'var(--text-ghost)',
                      "font-weight": unread ? 'var(--font-weight-medium)' : 'var(--font-weight-regular)',
                      overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap', flex: '1',
                    }}>{lastMsg(d)}</span>
                    <Show when={unread > 0}>
                      <span style={{
                        "min-width": '18px', height: '18px', "border-radius": '9px',
                        background: isMuted ? 'var(--text-ghost)' : props.color,
                        color: '#fff', "font-size": '10px', "font-weight": 'var(--font-weight-bold)',
                        display: 'flex', "align-items": 'center', "justify-content": 'center',
                        padding: '0 5px', "flex-shrink": '0',
                      }}>{unread}</span>
                    </Show>
                  </div>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

// ============ EMAIL LAYOUT — Inbox + Reading view ============
// ============ RIDES LAYOUT — Uber style ride history + detail ============
const RidesLayout: Component<{ items: DataItem[]; filterQuery?: string; color: string }> = (props) => {
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const selected = () => props.items.find(i => i.id === selectedId());

  const sorted = createMemo(() => {
    const q = (props.filterQuery || '').toLowerCase().trim();
    const all = [...props.items].sort((a, b) => Number(b.data.ts || 0) - Number(a.data.ts || 0));
    if (!q) return all;
    return all.filter(i => {
      const d = i.data;
      const origin = typeof d.origin === 'object' ? (d.origin as any)?.name : '';
      const dest = typeof d.destination === 'object' ? (d.destination as any)?.name : '';
      const driver = typeof d.driver === 'object' ? (d.driver as any)?.name : '';
      return [origin, dest, driver, s(d.label), s(d.ride_type)]
        .join(' ').toLowerCase().includes(q);
    });
  });

  const locName = (loc: unknown) => typeof loc === 'object' && loc ? s((loc as any).name) || '' : '';
  const fmtFare = (fare: unknown) => {
    if (typeof fare === 'object' && fare) return `$${Number((fare as any).value || 0).toFixed(2)}`;
    return typeof fare === 'number' ? `$${fare.toFixed(2)}` : '';
  };
  const fmtDur = (min: unknown) => {
    const m = Number(min || 0); if (!m) return '';
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  };
  const statusColor = (st: string) => {
    if (st === 'completed') return '#22c55e';
    if (st === 'cancelled') return '#ef4444';
    if (st === 'in_progress' || st === 'arriving') return '#f59e0b';
    return 'var(--text-muted)';
  };
  const rideIcon = (type: string) => {
    if (type === 'premium' || type === 'black') return 'M12 2L4 7v6l8 5 8-5V7z'; // diamond
    if (type === 'pool' || type === 'shared') return 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75'; // people
    return 'M12 22c1 0 2-1 2-2H10c0 1 1 2 2 2zm7-5V11a7 7 0 00-5-6.71V3a2 2 0 00-4 0v1.29A7 7 0 005 11v6l-2 2v1h16v-1z'; // car
  };

  const timeAgo = (ts: unknown) => {
    const now = Date.now() / 1000;
    const diff = now - Number(ts || 0);
    if (diff < 3600) return t('time.ago_m', { n: String(Math.max(1, Math.floor(diff / 60))) });
    if (diff < 86400) return t('time.ago_h', { n: String(Math.floor(diff / 3600)) });
    if (diff < 604800) return t('time.ago_d', { n: String(Math.floor(diff / 86400)) });
    return formatDate(new Date(Number(ts || 0) * 1000), { month: 'short', day: 'numeric' });
  };

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* ─── Ride detail ─── */}
      <Show when={selected()}>
        {(() => {
          const d = selected()!.data;
          const origin = locName(d.origin);
          const dest = locName(d.destination);
          const driver = typeof d.driver === 'object' && d.driver ? d.driver as any : null;

          return (
            <div style={{ flex: '1', overflow: 'auto' }}>
              <button onClick={() => setSelectedId(null)} title={t('rides.back')} aria-label={t('rides.back')} style={{
                background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-text)',
                "font-size": 'var(--font-caption)', padding: '10px 14px', display: 'flex', "align-items": 'center', gap: '4px',
              }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
                {t('rides.back')}
              </button>

              {/* Map — OpenStreetMap embed */}
              {(() => {
                const oLat = typeof d.origin === 'object' ? (d.origin as any)?.lat : null;
                const oLng = typeof d.origin === 'object' ? (d.origin as any)?.lng : null;
                const dLat = typeof d.destination === 'object' ? (d.destination as any)?.lat : null;
                const dLng = typeof d.destination === 'object' ? (d.destination as any)?.lng : null;
                if (!oLat || !dLat) return null;

                const midLat = ((oLat as number) + (dLat as number)) / 2;
                const midLng = ((oLng as number) + (dLng as number)) / 2;
                // Zoom based on distance
                const dist = Math.sqrt(Math.pow((oLat as number) - (dLat as number), 2) + Math.pow((oLng as number) - (dLng as number), 2));
                const zoom = dist > 0.1 ? 11 : dist > 0.05 ? 12 : 13;

                const mapUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${Math.min(oLng as number, dLng as number) - 0.01},${Math.min(oLat as number, dLat as number) - 0.005},${Math.max(oLng as number, dLng as number) + 0.01},${Math.max(oLat as number, dLat as number) + 0.005}&layer=mapnik&marker=${oLat},${oLng}`;

                return (
                  <div style={{ position: 'relative', height: '150px', margin: '0 12px 12px', "border-radius": '12px', overflow: 'hidden', border: '1px solid rgba(255,255,255,0.06)' }}>
                    <iframe
                      src={mapUrl}
                      style={{ width: '100%', height: '100%', border: 'none', filter: 'invert(0.9) hue-rotate(180deg) saturate(0.3) brightness(0.8)' }}
                    />
                    {/* Origin/Destination pins overlay */}
                    <div style={{ position: 'absolute', top: '8px', left: '8px', display: 'flex', "flex-direction": 'column', gap: '4px' }}>
                      <div style={{ display: 'flex', "align-items": 'center', gap: '4px', padding: '3px 8px', "border-radius": '6px', background: 'rgba(0,0,0,0.7)', "backdrop-filter": 'blur(4px)' }}>
                        <div style={{ width: '6px', height: '6px', "border-radius": '50%', background: '#22c55e' }} />
                        <span style={{ "font-size": '9px', color: '#fff', "font-weight": 'var(--font-weight-medium)' }}>{origin}</span>
                      </div>
                      <div style={{ display: 'flex', "align-items": 'center', gap: '4px', padding: '3px 8px', "border-radius": '6px', background: 'rgba(0,0,0,0.7)', "backdrop-filter": 'blur(4px)' }}>
                        <div style={{ width: '6px', height: '6px', "border-radius": '50%', background: props.color }} />
                        <span style={{ "font-size": '9px', color: '#fff', "font-weight": 'var(--font-weight-medium)' }}>{dest}</span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Route visualization */}
              <div style={{ padding: '0 20px 16px', display: 'flex', gap: '12px' }}>
                <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', "padding-top": '4px' }}>
                  <div style={{ width: '10px', height: '10px', "border-radius": '50%', background: '#22c55e', "flex-shrink": '0' }} />
                  <div style={{ width: '2px', flex: '1', "min-height": '30px', background: `linear-gradient(to bottom, #22c55e, ${props.color})` }} />
                  <div style={{ width: '10px', height: '10px', "border-radius": '50%', background: props.color, "flex-shrink": '0' }} />
                </div>
                <div style={{ flex: '1' }}>
                  <div style={{ "margin-bottom": '20px' }}>
                    <div style={{ "font-size": '9px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: '#22c55e', "font-weight": 'var(--font-weight-semibold)' }}>{t('rides.pickup')}</div>
                    <div style={{ "font-size": 'var(--font-body)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{origin}</div>
                  </div>
                  <div>
                    <div style={{ "font-size": '9px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: props.color, "font-weight": 'var(--font-weight-semibold)' }}>{t('rides.dropoff')}</div>
                    <div style={{ "font-size": 'var(--font-body)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{dest}</div>
                  </div>
                </div>
              </div>

              {/* Stats row */}
              <div style={{ display: 'flex', gap: '1px', margin: '0 16px 16px', "border-radius": '12px', overflow: 'hidden' }}>
                {[
                  { label: t('rides.fare'), value: fmtFare(d.fare), icon: '12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6' },
                  { label: t('rides.distance'), value: d.distance_km ? `${Number(d.distance_km).toFixed(1)} km` : '', icon: 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z' },
                  { label: t('rides.duration'), value: fmtDur(d.duration_minutes), icon: 'M12 22c5.52 0 10-4.48 10-10S17.52 2 12 2 2 6.48 2 12s4.48 10 10 10z M12 6v6l4 2' },
                ].map(stat => (
                  <div style={{ flex: '1', padding: '12px 8px', background: 'rgba(255,255,255,0.03)', "text-align": 'center' }}>
                    <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "text-transform": 'uppercase', "letter-spacing": '0.06em', "margin-bottom": '4px' }}>{stat.label}</div>
                    <div style={{ "font-size": 'var(--font-h2)', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>{stat.value || '--'}</div>
                  </div>
                ))}
              </div>

              {/* Driver card */}
              <Show when={driver}>
                <div style={{ margin: '0 16px 16px', padding: '14px', "border-radius": '12px', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.05)' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '10px' }}>
                    <div style={{
                      width: '40px', height: '40px', "border-radius": '50%', background: `${props.color}20`,
                      display: 'flex', "align-items": 'center', "justify-content": 'center', "flex-shrink": '0',
                    }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={props.color} stroke-width="1.5">
                        <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/>
                      </svg>
                    </div>
                    <div style={{ flex: '1' }}>
                      <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{driver.name}</div>
                      <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '1px' }}>
                        {driver.vehicle || ''} {driver.plate ? `· ${driver.plate}` : ''}
                      </div>
                    </div>
                    <Show when={driver.rating}>
                      <div style={{ display: 'flex', "align-items": 'center', gap: '3px', padding: '3px 8px', "border-radius": '6px', background: 'rgba(255,255,255,0.06)' }}>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="#fbbf24" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                        <span style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{Number(driver.rating).toFixed(1)}</span>
                      </div>
                    </Show>
                  </div>
                </div>
              </Show>

              {/* Status + ride type */}
              <div style={{ display: 'flex', gap: '8px', padding: '0 16px', "margin-bottom": '8px' }}>
                <span style={{
                  padding: '4px 10px', "border-radius": '6px', "font-size": '10px', "font-weight": 'var(--font-weight-semibold)',
                  "text-transform": 'uppercase', "letter-spacing": '0.04em',
                  background: `${statusColor(s(d.status) || '')}15`, color: statusColor(s(d.status) || ''),
                }}>{s(d.status)}</span>
                <Show when={s(d.ride_type)}>
                  <span style={{
                    padding: '4px 10px', "border-radius": '6px', "font-size": '10px',
                    background: 'rgba(255,255,255,0.06)', color: 'var(--text-muted)',
                    "text-transform": 'capitalize',
                  }}>{s(d.ride_type)}</span>
                </Show>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* ─── Ride list ─── */}
      <Show when={!selected()}>
        <div style={{ flex: '1', overflow: 'auto', padding: '6px' }}>
          <Show when={props.filterQuery && sorted().length === 0}>
            <div style={{ "text-align": 'center', padding: '20px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>
              No rides matching "{props.filterQuery}"
            </div>
          </Show>
          <For each={sorted()}>{(item, i) => {
            const d = item.data;
            const origin = locName(d.origin);
            const dest = locName(d.destination);
            const st = s(d.status) || '';

            return (
              <div
                class="animate-fade-up"
                style={{
                  "animation-delay": `${Math.min(i(), 12) * 35}ms`,
                  display: 'flex', gap: '10px', padding: '12px', "margin-bottom": '4px',
                  "border-radius": '10px', background: 'rgba(255,255,255,0.02)',
                  border: '1px solid rgba(255,255,255,0.04)',
                  cursor: 'pointer', transition: 'all 150ms',
                }}
                title={t('rides.open_tip')}
                onClick={() => setSelectedId(item.id)}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; e.currentTarget.style.transform = 'translateX(2px)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.02)'; e.currentTarget.style.transform = 'translateX(0)'; }}
              >
                {/* Ride type icon */}
                <div style={{
                  width: '36px', height: '36px', "border-radius": '10px', "flex-shrink": '0',
                  background: `${props.color}12`, display: 'flex', "align-items": 'center', "justify-content": 'center',
                }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={props.color} stroke-width="1.5"><path d={rideIcon(s(d.ride_type) || '')}/></svg>
                </div>

                {/* Route info */}
                <div style={{ flex: '1', "min-width": '0' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '3px' }}>
                    <span style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap', flex: '1' }}>
                      {origin} <span style={{ color: 'var(--text-ghost)' }}>&rarr;</span> {dest}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', "font-size": '10px', color: 'var(--text-muted)' }}>
                    <span>{timeAgo(d.ts)}</span>
                    <Show when={d.distance_km}><span>{Number(d.distance_km).toFixed(1)} km</span></Show>
                    <Show when={d.duration_minutes}><span>{fmtDur(d.duration_minutes)}</span></Show>
                  </div>
                </div>

                {/* Fare + status */}
                <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'flex-end', gap: '3px', "flex-shrink": '0' }}>
                  <span style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>{fmtFare(d.fare)}</span>
                  <span style={{
                    "font-size": '8px', "text-transform": 'uppercase', "letter-spacing": '0.04em',
                    padding: '2px 6px', "border-radius": '4px',
                    background: `${statusColor(st)}15`, color: statusColor(st), "font-weight": 'var(--font-weight-semibold)',
                  }}>{st}</span>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

// ============ FOOD LAYOUT — Uber Eats style restaurants + menu + cart ============
const FoodLayout: Component<{ items: DataItem[]; filterQuery?: string; color: string }> = (props) => {
  const [selectedRestId, setSelectedRestId] = createSignal<string | null>(null);
  const [menuItems, setMenuItems] = createSignal<any[]>([]);
  const [loadingMenu, setLoadingMenu] = createSignal(false);
  const [tab, setTab] = createSignal<'restaurants' | 'orders'>('restaurants');

  // Separate restaurants from orders
  const restaurants = createMemo(() => {
    const q = (props.filterQuery || '').toLowerCase().trim();
    const all = props.items.filter(i => i.data.cuisine || i.data.menu || (!i.data.status && !i.data.total));
    if (!q) return all;
    return all.filter(i => {
      const d = i.data;
      return [s(d.name), s(d.cuisine), s(d.label)].join(' ').toLowerCase().includes(q);
    });
  });

  const orders = createMemo(() =>
    props.items.filter(i => i.data.status || i.data.total || i.uadpType === 'uadp:food_order')
      .sort((a, b) => Number(b.data.ts || 0) - Number(a.data.ts || 0))
  );

  const selectedRest = () => props.items.find(i => (s(i.data.id) || i.id) === selectedRestId());

  const openRestaurant = (item: DataItem) => {
    const restId = s(item.data.id) || item.id;
    setSelectedRestId(restId);
    setLoadingMenu(true);
    setMenuItems([]);

    const panel = dataStore.panels.find(p => p.items.some(i => i.id === item.id));
    const serviceId = panel?.serviceId || 'flame';
    const uadpBase = (import.meta as any).env?.VITE_UADP_BASE_URL || 'https://uadp.perseusoft.tech';

    fetch(`${uadpBase}/${serviceId}/uadp/v1/restaurants/${encodeURIComponent(restId)}/menu`)
      .then(r => r.json())
      .then((data: any) => {
        const items = data.items || data.menu || data.categories?.flatMap((c: any) => c.items || []) || [];
        setMenuItems(items);
      })
      .catch(() => setMenuItems([]))
      .finally(() => setLoadingMenu(false));
  };

  const fmtPrice = (p: unknown) => {
    const n = Number(p || 0);
    return n > 0 ? `$${n.toFixed(2)}` : '';
  };

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* ─── Restaurant detail + menu ─── */}
      <Show when={selectedRest()}>
        {(() => {
          const d = selectedRest()!.data;
          const img = s(d.image_url) || s(d.cover_url) || '';

          return (
            <div style={{ flex: '1', overflow: 'auto' }}>
              {/* Hero */}
              <div style={{ position: 'relative', height: '140px', background: '#111' }}>
                <Show when={img}>
                  <img loading="lazy" decoding="async" src={img} style={{ width: '100%', height: '100%', "object-fit": 'cover', display: 'block', filter: 'brightness(0.6)' }} />
                </Show>
                <button onClick={() => setSelectedRestId(null)} title={t('food.back')} aria-label={t('food.back')} style={{
                  position: 'absolute', top: '8px', left: '8px',
                  background: 'rgba(0,0,0,0.5)', "backdrop-filter": 'blur(8px)',
                  border: '1px solid rgba(255,255,255,0.1)', "border-radius": '20px',
                  cursor: 'pointer', color: '#fff', "font-size": 'var(--font-caption)', padding: '5px 14px',
                  display: 'flex', "align-items": 'center', gap: '4px',
                }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
                  {t('common.back')}
                </button>
                <div style={{ position: 'absolute', bottom: '12px', left: '14px', right: '14px' }}>
                  <h2 style={{ "font-size": '18px', "font-weight": '800', color: '#fff', "margin-bottom": '4px' }}>{s(d.name) || s(d.label)}</h2>
                  <div style={{ display: 'flex', gap: '8px', "font-size": 'var(--font-caption)', color: 'rgba(255,255,255,0.7)' }}>
                    <Show when={d.cuisine}><span>{s(d.cuisine)}</span></Show>
                    <Show when={d.rating}><span style={{ display: 'inline-flex', "align-items": 'center', gap: '3px' }}><StarFilledIcon size={13} style={{ color: '#f59e0b' }} /> {Number(d.rating).toFixed(1)}</span></Show>
                    <Show when={d.delivery_time}><span>{s(d.delivery_time)}</span></Show>
                  </div>
                </div>
              </div>

              {/* Menu items */}
              <div style={{ padding: '8px' }}>
                <Show when={loadingMenu()}>
                  <div style={{ "text-align": 'center', padding: '20px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('food.loading_menu')}</div>
                </Show>
                <Show when={!loadingMenu() && menuItems().length === 0}>
                  <div style={{ "text-align": 'center', padding: '20px', "font-size": 'var(--font-caption)', color: 'var(--text-ghost)' }}>{t('food.no_menu')}</div>
                </Show>
                <For each={menuItems()}>{(item, i) => (
                  <div class="animate-fade-up" style={{
                    "animation-delay": `${Math.min(i(), 10) * 40}ms`,
                    display: 'flex', gap: '10px', padding: '10px', "margin-bottom": '4px',
                    "border-radius": '10px', background: 'rgba(255,255,255,0.02)',
                    border: '1px solid rgba(255,255,255,0.04)',
                    transition: 'background 150ms', cursor: 'pointer',
                  }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.05)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.02)'}
                  >
                    <Show when={item.image_url}>
                      <img decoding="async" src={item.image_url} style={{ width: '60px', height: '60px', "border-radius": '8px', "object-fit": 'cover', "flex-shrink": '0' }} loading="lazy" />
                    </Show>
                    <div style={{ flex: '1', "min-width": '0' }}>
                      <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{item.name}</div>
                      <Show when={item.description}>
                        <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '2px', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{item.description}</div>
                      </Show>
                      <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)', color: props.color, "margin-top": '4px' }}>{fmtPrice(item.price)}</div>
                    </div>
                    <button
                      title={t('food.add_dish', { dish: item.name })}
                      aria-label={t('food.add_dish', { dish: item.name })}
                      onClick={(e) => {
                        e.stopPropagation();
                        cartStore.addToCart({
                          title: item.name, price: Number(item.price || 0),
                          image_url: item.image_url, description: item.description,
                          restaurant: s(d.name),
                        }, 'flame', 'flame');
                      }}
                      style={{
                        width: '30px', height: '30px', "border-radius": '50%',
                        background: `${props.color}15`, border: `1px solid ${props.color}30`,
                        cursor: 'pointer', display: 'flex', "align-items": 'center', "justify-content": 'center',
                        "align-self": 'center', "flex-shrink": '0', transition: 'all 150ms',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = props.color; (e.currentTarget.firstChild as any).style.stroke = '#fff'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = `${props.color}15`; (e.currentTarget.firstChild as any).style.stroke = props.color; }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={props.color} stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
                    </button>
                  </div>
                )}</For>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* ─── Restaurant list / Orders ─── */}
      <Show when={!selectedRest()}>
        {/* Tabs */}
        <div style={{ display: 'flex', gap: '4px', padding: '8px 10px', "flex-shrink": '0', "border-bottom": '1px solid rgba(255,255,255,0.04)' }}>
          <button onClick={() => setTab('restaurants')} title={t('food.tab.restaurants_tip')} style={{
            padding: '5px 12px', "border-radius": '6px', border: 'none', cursor: 'pointer',
            "font-size": 'var(--font-caption)', "font-weight": tab() === 'restaurants' ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
            background: tab() === 'restaurants' ? `${props.color}20` : 'transparent',
            color: tab() === 'restaurants' ? props.color : 'var(--text-muted)',
          }}>{t('food.tab.restaurants')} {restaurants().length > 0 ? `(${restaurants().length})` : ''}</button>
          <button onClick={() => setTab('orders')} title={t('food.tab.orders_tip')} style={{
            padding: '5px 12px', "border-radius": '6px', border: 'none', cursor: 'pointer',
            "font-size": 'var(--font-caption)', "font-weight": tab() === 'orders' ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
            background: tab() === 'orders' ? `${props.color}20` : 'transparent',
            color: tab() === 'orders' ? props.color : 'var(--text-muted)',
          }}>{t('food.tab.orders')} {orders().length > 0 ? `(${orders().length})` : ''}</button>
        </div>

        <div style={{ flex: '1', overflow: 'auto', padding: '6px' }}>
          {/* Restaurant grid */}
          <Show when={tab() === 'restaurants'}>
            <div style={{ display: 'grid', "grid-template-columns": 'repeat(auto-fill, minmax(140px, 1fr))', gap: '8px' }}>
              <For each={restaurants()}>{(item, i) => {
                const d = item.data;
                const img = s(d.image_url) || s(d.cover_url) || '';
                return (
                  <div
                    class="animate-fade-up"
                    style={{
                      "animation-delay": `${Math.min(i(), 12) * 40}ms`,
                      "border-radius": '10px', overflow: 'hidden', cursor: 'pointer',
                      background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.04)',
                      transition: 'all 150ms',
                    }}
                    title={t('food.open_tip')}
                    onClick={() => openRestaurant(item)}
                    onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 4px 16px rgba(0,0,0,0.3)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = 'none'; }}
                  >
                    <Show when={img} fallback={
                      <div style={{ height: '80px', background: `linear-gradient(135deg, ${props.color}15, #111)`, display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="1.5"><path d="M18 8h1a4 4 0 010 8h-1M2 8h16v9a4 4 0 01-4 4H6a4 4 0 01-4-4V8zM6 1v3M10 1v3M14 1v3"/></svg>
                      </div>
                    }>
                      <img decoding="async" src={img} style={{ width: '100%', height: '80px', "object-fit": 'cover', display: 'block' }} loading="lazy" />
                    </Show>
                    <div style={{ padding: '8px' }}>
                      <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                        {s(d.name) || s(d.label)}
                      </div>
                      <div style={{ display: 'flex', gap: '6px', "font-size": '10px', color: 'var(--text-muted)', "margin-top": '2px' }}>
                        <Show when={d.cuisine}><span>{s(d.cuisine)}</span></Show>
                        <Show when={d.rating}><span style={{ display: 'inline-flex', "align-items": 'center', gap: '3px' }}><StarFilledIcon size={13} style={{ color: '#f59e0b' }} /> {Number(d.rating).toFixed(1)}</span></Show>
                      </div>
                    </div>
                  </div>
                );
              }}</For>
            </div>
            <Show when={props.filterQuery && restaurants().length === 0}>
              <div style={{ "text-align": 'center', padding: '20px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>
                {t('food.no_matches', { query: props.filterQuery ?? '' })}
              </div>
            </Show>
          </Show>

          {/* Orders list */}
          <Show when={tab() === 'orders'}>
            <For each={orders()}>{(item, i) => {
              const d = item.data;
              const rest = typeof d.restaurant === 'object' && d.restaurant ? d.restaurant as any : null;
              const statusColor = s(d.status) === 'delivered' ? '#22c55e' : s(d.status) === 'cancelled' ? '#ef4444' : '#f59e0b';
              return (
                <div class="animate-fade-up" style={{
                  "animation-delay": `${Math.min(i(), 10) * 40}ms`,
                  display: 'flex', gap: '10px', padding: '10px', "margin-bottom": '4px',
                  "border-radius": '10px', background: 'rgba(255,255,255,0.02)',
                  border: '1px solid rgba(255,255,255,0.04)',
                }}>
                  <Show when={rest?.image_url}>
                    <img loading="lazy" decoding="async" src={rest.image_url} style={{ width: '44px', height: '44px', "border-radius": '8px', "object-fit": 'cover', "flex-shrink": '0' }} />
                  </Show>
                  <div style={{ flex: '1', "min-width": '0' }}>
                    <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{rest?.name || s(d.label)}</div>
                    <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '2px' }}>
                      {s(d.total) ? `$${Number(d.total).toFixed(2)}` : ''} · {rest?.cuisine || ''}
                    </div>
                  </div>
                  <span style={{
                    "font-size": '9px', "text-transform": 'uppercase', "letter-spacing": '0.04em',
                    padding: '3px 8px', "border-radius": '4px', "align-self": 'center',
                    background: `${statusColor}15`, color: statusColor, "font-weight": 'var(--font-weight-semibold)',
                  }}>{s(d.status)}</span>
                </div>
              );
            }}</For>
            <Show when={orders().length === 0}>
              <div style={{ "text-align": 'center', padding: '20px', "font-size": 'var(--font-caption)', color: 'var(--text-ghost)' }}>{t('food.no_orders')}</div>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
};

// ============ CALENDAR LAYOUT — Day/Week/Month views + event list ============
const CalendarLayout: Component<{ items: DataItem[]; filterQuery?: string; color: string }> = (props) => {
  const [view, setView] = createSignal<'list' | 'day' | 'week' | 'month'>('month');
  const [selectedDate, setSelectedDate] = createSignal(new Date());

  const events = createMemo(() => {
    const q = (props.filterQuery || '').toLowerCase().trim();
    const all = [...props.items].sort((a, b) => Number(a.data.start_ts || a.data.ts || 0) - Number(b.data.start_ts || b.data.ts || 0));
    if (!q) return all;
    return all.filter(item => {
      const d = item.data;
      return [s(d.title), s(d.label), s(d.location), s(d.description)]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  });

  const eventDate = (item: DataItem) => {
    const ts = Number(item.data.start_ts || item.data.ts || 0);
    return new Date(ts * 1000);
  };

  const fmtTime = (ts: unknown) => {
    const d = new Date(Number(ts || 0) * 1000);
    // No `hour12`: whether a clock carries an AM/PM is the locale's answer.
    return formatDateTime(d, { hour: 'numeric', minute: '2-digit' });
  };

  const fmtDate = (d: Date) => formatDate(d, { weekday: 'short', month: 'short', day: 'numeric' });

  const isToday = (d: Date) => {
    const now = new Date();
    return d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  };

  const isSameDay = (a: Date, b: Date) =>
    a.getDate() === b.getDate() && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear();

  // Events for the selected date
  const dayEvents = createMemo(() =>
    events().filter(e => isSameDay(eventDate(e), selectedDate()))
  );

  // Build month grid
  const monthDays = createMemo(() => {
    const d = selectedDate();
    const year = d.getFullYear(); const month = d.getMonth();
    const first = new Date(year, month, 1);
    const startDay = first.getDay(); // 0=Sun
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const days: { date: Date; inMonth: boolean; eventCount: number }[] = [];

    // Previous month padding
    for (let i = startDay - 1; i >= 0; i--) {
      const dd = new Date(year, month, -i);
      days.push({ date: dd, inMonth: false, eventCount: events().filter(e => isSameDay(eventDate(e), dd)).length });
    }
    // Current month
    for (let i = 1; i <= daysInMonth; i++) {
      const dd = new Date(year, month, i);
      days.push({ date: dd, inMonth: true, eventCount: events().filter(e => isSameDay(eventDate(e), dd)).length });
    }
    // Next month padding to fill 6 rows
    while (days.length < 42) {
      const dd = new Date(year, month + 1, days.length - daysInMonth - startDay + 1);
      days.push({ date: dd, inMonth: false, eventCount: events().filter(e => isSameDay(eventDate(e), dd)).length });
    }
    return days;
  });

  const prevMonth = () => setSelectedDate(d => new Date(d.getFullYear(), d.getMonth() - 1, 1));
  const nextMonth = () => setSelectedDate(d => new Date(d.getFullYear(), d.getMonth() + 1, 1));
  const goToday = () => setSelectedDate(new Date());

  const eventColor = (d: Record<string, unknown>) => {
    const cat = s(d.category) || s(d.type) || '';
    if (cat.includes('work') || cat.includes('meeting')) return '#3b82f6';
    if (cat.includes('personal') || cat.includes('birthday')) return '#22c55e';
    if (cat.includes('deadline')) return '#ef4444';
    if (cat.includes('social')) return '#f59e0b';
    return props.color;
  };

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* View switcher */}
      <div style={{
        display: 'flex', "align-items": 'center', gap: '4px', padding: '8px 12px',
        "border-bottom": '1px solid rgba(255,255,255,0.06)', "flex-shrink": '0',
      }}>
        <For each={(['month', 'week', 'day', 'list'] as const)}>{(v) => (
          <button onClick={() => setView(v)} title={t(`calendar.view.${v}_tip`)} style={{
            padding: '4px 10px', "border-radius": '6px', "font-size": '10px', "font-weight": 'var(--font-weight-semibold)',
            "text-transform": 'uppercase', "letter-spacing": '0.04em', cursor: 'pointer',
            background: view() === v ? `${props.color}20` : 'transparent',
            color: view() === v ? props.color : 'var(--text-muted)',
            border: view() === v ? `1px solid ${props.color}30` : '1px solid transparent',
            transition: 'all 150ms',
          }}>{t(`calendar.view.${v}`)}</button>
        )}</For>
        <div style={{ flex: '1' }} />
        <button onClick={goToday} title={t('calendar.today_tip')} style={{
          padding: '3px 8px', "border-radius": '4px', "font-size": '9px',
          background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)',
          color: 'var(--text-muted)', cursor: 'pointer',
        }}>{t('calendar.today')}</button>
      </div>

      {/* ─── MONTH VIEW ─── */}
      <Show when={view() === 'month'}>
        <div style={{ "flex-shrink": '0', padding: '6px 12px' }}>
          {/* Month nav */}
          <div style={{ display: 'flex', "align-items": 'center', "margin-bottom": '8px' }}>
            <button onClick={prevMonth} title={t('calendar.prev_month')} aria-label={t('calendar.prev_month')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '4px' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
            </button>
            <span style={{ flex: '1', "text-align": 'center', "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
              {formatDate(selectedDate(), { month: 'long', year: 'numeric' })}
            </span>
            <button onClick={nextMonth} title={t('calendar.next_month')} aria-label={t('calendar.next_month')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '4px' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg>
            </button>
          </div>
          {/* Day headers */}
          <div style={{ display: 'grid', "grid-template-columns": 'repeat(7, 1fr)', gap: '1px', "margin-bottom": '2px' }}>
            <For each={['su','mo','tu','we','th','fr','sa']}>{(d) => (
              <div style={{ "text-align": 'center', "font-size": '9px', color: 'var(--text-ghost)', "font-weight": 'var(--font-weight-semibold)', padding: '2px' }}>{t(`calendar.dow.${d}`)}</div>
            )}</For>
          </div>
          {/* Day grid */}
          <div style={{ display: 'grid', "grid-template-columns": 'repeat(7, 1fr)', gap: '1px' }}>
            <For each={monthDays()}>{(day) => {
              const selected = () => isSameDay(day.date, selectedDate());
              const today = isToday(day.date);
              return (
                <div
                  onClick={() => { setSelectedDate(day.date); setView('day'); }}
                  title={t('calendar.open_day')}
                  style={{
                    "aspect-ratio": '1', display: 'flex', "flex-direction": 'column',
                    "align-items": 'center', "justify-content": 'center', gap: '1px',
                    cursor: 'pointer', "border-radius": '6px',
                    background: selected() ? `${props.color}20` : today ? 'rgba(255,255,255,0.04)' : 'transparent',
                    border: today ? `1px solid ${props.color}40` : '1px solid transparent',
                    color: day.inMonth ? 'var(--text-primary)' : 'var(--text-ghost)',
                    transition: 'background 100ms',
                  }}
                  onMouseEnter={(e) => { if (!selected()) e.currentTarget.style.background = 'rgba(255,255,255,0.06)'; }}
                  onMouseLeave={(e) => { if (!selected()) e.currentTarget.style.background = today ? 'rgba(255,255,255,0.04)' : 'transparent'; }}
                >
                  <span style={{ "font-size": 'var(--font-caption)', "font-weight": today ? 'var(--font-weight-bold)' : 'var(--font-weight-regular)' }}>{day.date.getDate()}</span>
                  <Show when={day.eventCount > 0}>
                    <div style={{ display: 'flex', gap: '1px' }}>
                      <For each={Array.from({ length: Math.min(day.eventCount, 3) })}>{() => (
                        <div style={{ width: '3px', height: '3px', "border-radius": '50%', background: props.color }} />
                      )}</For>
                    </div>
                  </Show>
                </div>
              );
            }}</For>
          </div>
        </div>
        {/* Events for selected date below the grid */}
        <div style={{ flex: '1', overflow: 'auto', padding: '4px 12px', "border-top": '1px solid rgba(255,255,255,0.04)' }}>
          <div style={{ "font-size": '10px', color: 'var(--text-muted)', "font-weight": 'var(--font-weight-semibold)', padding: '4px 0', "margin-bottom": '4px' }}>
            {fmtDate(selectedDate())} {isToday(selectedDate()) ? '(Today)' : ''}
          </div>
          <Show when={dayEvents().length === 0}>
            <div style={{ "font-size": 'var(--font-caption)', color: 'var(--text-ghost)', padding: '8px 0' }}>{t('calendar.no_events')}</div>
          </Show>
          <For each={dayEvents()}>{(item) => (
            <EventRow item={item} color={props.color} eventColor={eventColor(item.data)} fmtTime={fmtTime} />
          )}</For>
        </div>
      </Show>

      {/* ─── DAY VIEW ─── */}
      <Show when={view() === 'day'}>
        <div style={{ "flex-shrink": '0', padding: '8px 12px', display: 'flex', "align-items": 'center', gap: '8px', "border-bottom": '1px solid rgba(255,255,255,0.04)' }}>
          <button onClick={() => setSelectedDate(d => new Date(d.getTime() - 86400000))} title={t('calendar.prev_day')} aria-label={t('calendar.prev_day')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
          </button>
          <span style={{ flex: '1', "text-align": 'center', "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {formatDate(selectedDate(), { weekday: 'long', month: 'long', day: 'numeric' })}
            {isToday(selectedDate()) ? ' (Today)' : ''}
          </span>
          <button onClick={() => setSelectedDate(d => new Date(d.getTime() + 86400000))} title={t('calendar.next_day')} aria-label={t('calendar.next_day')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg>
          </button>
        </div>
        <div style={{ flex: '1', overflow: 'auto', padding: '8px 12px' }}>
          <Show when={dayEvents().length === 0}>
            <div style={{ "text-align": 'center', padding: '30px', "font-size": 'var(--font-caption)', color: 'var(--text-ghost)' }}>{t('calendar.no_events_day')}</div>
          </Show>
          <For each={dayEvents()}>{(item) => (
            <EventRow item={item} color={props.color} eventColor={eventColor(item.data)} fmtTime={fmtTime} expanded />
          )}</For>
        </div>
      </Show>

      {/* ─── WEEK VIEW ─── */}
      <Show when={view() === 'week'}>
        <div style={{ flex: '1', overflow: 'auto', padding: '8px' }}>
          <For each={Array.from({ length: 7 })}>{(_, dayIdx) => {
            const dayDate = () => {
              const start = new Date(selectedDate());
              start.setDate(start.getDate() - start.getDay() + dayIdx());
              return start;
            };
            const dayEvts = () => events().filter(e => isSameDay(eventDate(e), dayDate()));
            const today = () => isToday(dayDate());

            return (
              <div style={{ "margin-bottom": '4px' }}>
                <div style={{
                  "font-size": '10px', "font-weight": 'var(--font-weight-semibold)', padding: '4px 8px',
                  color: today() ? props.color : 'var(--text-muted)',
                  background: today() ? `${props.color}10` : 'transparent',
                  "border-radius": '4px',
                }}>
                  {formatDate(dayDate(), { weekday: 'short', month: 'short', day: 'numeric' })}
                  {today() ? ' (Today)' : ''}
                </div>
                <Show when={dayEvts().length === 0}>
                  <div style={{ "font-size": '10px', color: 'var(--text-ghost)', padding: '2px 8px' }}>--</div>
                </Show>
                <For each={dayEvts()}>{(item) => (
                  <EventRow item={item} color={props.color} eventColor={eventColor(item.data)} fmtTime={fmtTime} compact />
                )}</For>
              </div>
            );
          }}</For>
        </div>
      </Show>

      {/* ─── LIST VIEW ─── */}
      <Show when={view() === 'list'}>
        <div style={{ flex: '1', overflow: 'auto', padding: '8px 12px' }}>
          <Show when={events().length === 0}>
            <div style={{ "text-align": 'center', padding: '30px', "font-size": 'var(--font-caption)', color: 'var(--text-ghost)' }}>{t('calendar.no_events_found')}</div>
          </Show>
          <For each={events()}>{(item, i) => (
            <div class="animate-fade-up" style={{ "animation-delay": `${Math.min(i(), 15) * 30}ms` }}>
              <EventRow item={item} color={props.color} eventColor={eventColor(item.data)} fmtTime={fmtTime} showDate />
            </div>
          )}</For>
        </div>
      </Show>
    </div>
  );
};

/** Event row — used across all calendar views */
const EventRow: Component<{
  item: DataItem; color: string; eventColor: string;
  fmtTime: (ts: unknown) => string;
  compact?: boolean; expanded?: boolean; showDate?: boolean;
}> = (props) => {
  const d = props.item.data;
  return (
    <div style={{
      display: 'flex', gap: '8px', padding: props.compact ? '4px 8px' : '8px',
      "margin-bottom": '3px', "border-radius": '8px',
      background: 'rgba(255,255,255,0.02)',
      "border-left": `3px solid ${props.eventColor}`,
      transition: 'background 150ms', cursor: 'pointer',
    }}
      onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.05)'}
      onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.02)'}
    >
      {/* Time column */}
      <div style={{ "min-width": '50px', "flex-shrink": '0' }}>
        <div style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>
          {props.fmtTime(d.start_ts || d.ts)}
        </div>
        <Show when={d.end_ts}>
          <div style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{props.fmtTime(d.end_ts)}</div>
        </Show>
      </div>
      {/* Event info */}
      <div style={{ flex: '1', "min-width": '0' }}>
        <div style={{ "font-size": props.compact ? '11px' : '12px', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
          {s(d.title) || s(d.label)}
        </div>
        <Show when={!props.compact && (s(d.location) || s(d.organizer))}>
          <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '1px', display: 'flex', gap: '6px', "align-items": 'center' }}>
            <Show when={s(d.location)}>
              <span style={{ display: 'flex', "align-items": 'center', gap: '3px' }}>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>
                {s(d.location)}
              </span>
            </Show>
            <Show when={s(d.organizer)}>
              <span>{s(d.organizer)}</span>
            </Show>
          </div>
        </Show>
        <Show when={props.expanded && s(d.description)}>
          <div style={{ "font-size": 'var(--font-caption)', color: 'var(--text-secondary)', "margin-top": '6px', "line-height": '1.5' }}>{s(d.description)}</div>
        </Show>
        <Show when={props.showDate}>
          <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '2px' }}>
            {formatDate(new Date(Number(d.start_ts || d.ts || 0) * 1000), { weekday: 'short', month: 'short', day: 'numeric' })}
          </div>
        </Show>
      </div>
      {/* Category badge */}
      <Show when={s(d.category) || s(d.type)}>
        <span style={{ "font-size": '8px', "text-transform": 'uppercase', "letter-spacing": '0.05em', padding: '2px 5px', "border-radius": '3px', background: `${props.eventColor}15`, color: props.eventColor, "flex-shrink": '0', "align-self": 'flex-start', "margin-top": '2px' }}>
          {s(d.category) || s(d.type)}
        </span>
      </Show>
    </div>
  );
};

const EmailLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [readingId, setReadingId] = createSignal<string | null>(null);
  const readingItem = () => props.items.find(i => i.id === readingId());

  const sorted = createMemo(() =>
    [...props.items].sort((a, b) => Number(b.data.ts || 0) - Number(a.data.ts || 0))
  );

  const timeAgo = (ts: unknown) => {
    const now = Date.now() / 1000;
    const diff = now - Number(ts || 0);
    if (diff < 3600) return `${Math.floor(diff / 60)}m`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d`;
    return formatDate(new Date(Number(ts || 0) * 1000), { month: 'short', day: 'numeric' });
  };

  const senderName = (d: Record<string, unknown>) => {
    const from = d.from;
    if (typeof from === 'object' && from) return s((from as any).name) || s((from as any).address) || '';
    return s(from) || '';
  };

  const senderInitial = (d: Record<string, unknown>) => {
    const name = senderName(d);
    return name ? name.charAt(0).toUpperCase() : '?';
  };

  // Deterministic color from sender name
  const avatarColor = (name: string) => {
    const colors = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316'];
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  };

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* ─── Reading view ─── */}
      <Show when={readingItem()}>
        {(() => {
          const d = readingItem()!.data;
          const sender = senderName(d);
          const senderAddr = typeof d.from === 'object' && d.from ? s((d.from as any).address) || '' : '';

          return (
            <div class="animate-slide-right" style={{ flex: '1', overflow: 'auto' }}>
              {/* Header bar */}
              <div style={{
                padding: '10px 14px', display: 'flex', "align-items": 'center', gap: '10px',
                "border-bottom": '1px solid rgba(255,255,255,0.06)',
                background: 'rgba(255,255,255,0.02)',
              }}>
                <button onClick={() => setReadingId(null)} title={t('email.back_tip')} style={{
                  background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)',
                  "border-radius": '8px', cursor: 'pointer', color: 'var(--text-primary)',
                  padding: '5px 12px', "font-size": 'var(--font-caption)', display: 'flex', "align-items": 'center', gap: '4px',
                  transition: 'background 150ms',
                }}
                  onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                  onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
                  {t('email.inbox')}
                </button>
                <div style={{ flex: '1' }} />
                <Show when={d.starred}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="#fbbf24" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                </Show>
              </div>

              {/* Email content */}
              <div style={{ padding: '20px' }}>
                {/* Subject */}
                <h2 style={{ "font-size": '18px', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)', "line-height": '1.3', "margin-bottom": '16px' }}>
                  {s(d.subject) || s(d.label)}
                </h2>

                {/* Sender row */}
                <div style={{ display: 'flex', "align-items": 'center', gap: '10px', "margin-bottom": '20px' }}>
                  <div style={{
                    width: '36px', height: '36px', "border-radius": '50%',
                    background: avatarColor(sender), display: 'flex',
                    "align-items": 'center', "justify-content": 'center',
                    "font-size": 'var(--font-body)', "font-weight": 'var(--font-weight-bold)', color: '#fff',
                    "flex-shrink": '0',
                  }}>{senderInitial(d)}</div>
                  <div style={{ flex: '1', "min-width": '0' }}>
                    <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{sender}</div>
                    <div style={{ "font-size": '10px', color: 'var(--text-muted)' }}>
                      {senderAddr} · {timeAgo(d.ts)}
                    </div>
                  </div>
                </div>

                {/* Body */}
                <div style={{
                  "font-size": 'var(--font-small)', color: 'var(--text-secondary)', "line-height": '1.8',
                  "white-space": 'pre-wrap', "word-break": 'break-word',
                  "padding-bottom": '24px',
                  "border-bottom": '1px solid rgba(255,255,255,0.04)',
                }}>
                  {s(d.body_text) || s(d.body) || s(d.content) || t('email.no_content')}
                </div>

                {/* Reply actions */}
                <div style={{ display: 'flex', gap: '8px', "margin-top": '16px' }}>
                  <button title={t('email.reply_tip')} style={{
                    flex: '1', padding: '9px', "border-radius": '8px',
                    background: 'rgba(255,255,255,0.06)', color: 'var(--text-primary)',
                    border: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer',
                    "font-size": 'var(--font-small)', display: 'flex', "align-items": 'center', "justify-content": 'center', gap: '6px',
                    transition: 'background 150ms',
                  }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>
                    {t('email.reply')}
                  </button>
                  <button title={t('email.forward_tip')} style={{
                    padding: '9px 14px', "border-radius": '8px',
                    background: 'rgba(255,255,255,0.06)', color: 'var(--text-muted)',
                    border: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer',
                    "font-size": 'var(--font-small)', display: 'flex', "align-items": 'center', gap: '6px',
                    transition: 'background 150ms',
                  }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 17 20 12 15 7"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>
                    {t('email.forward')}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* ─── Inbox list ─── */}
      <Show when={!readingItem()}>
        <div style={{ flex: '1', overflow: 'auto' }}>
          <For each={sorted()}>{(item, i) => {
            const d = item.data;
            const sender = senderName(d);
            const isUnread = d.read === false || d.unread === true;

            return (
              <div
                class="animate-fade-up"
                style={{
                  "animation-delay": `${Math.min(i(), 10) * 35}ms`,
                  display: 'flex', "align-items": 'flex-start', gap: '10px',
                  padding: '12px 14px', cursor: 'pointer',
                  "border-bottom": '1px solid rgba(255,255,255,0.04)',
                  background: isUnread ? 'rgba(255,255,255,0.03)' : 'transparent',
                  "border-left": isUnread ? `3px solid ${props.color}` : '3px solid transparent',
                  transition: 'background 150ms ease',
                }}
                title={t('email.open_tip')}
                onClick={() => setReadingId(item.id)}
                onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.05)'}
                onMouseLeave={(e) => e.currentTarget.style.background = isUnread ? 'rgba(255,255,255,0.03)' : 'transparent'}
              >
                {/* Avatar */}
                <div style={{
                  width: '32px', height: '32px', "border-radius": '50%',
                  background: avatarColor(sender), display: 'flex',
                  "align-items": 'center', "justify-content": 'center',
                  "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)', color: '#fff',
                  "flex-shrink": '0', "margin-top": '2px',
                }}>{senderInitial(d)}</div>

                {/* Content */}
                <div style={{ flex: '1', "min-width": '0' }}>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '2px' }}>
                    <span style={{
                      "font-size": 'var(--font-small)', color: 'var(--text-primary)',
                      "font-weight": isUnread ? 'var(--font-weight-bold)' : 'var(--font-weight-medium)',
                      overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap', flex: '1',
                    }}>{sender}</span>
                    <span style={{ "font-size": '10px', color: 'var(--text-ghost)', "flex-shrink": '0' }}>{timeAgo(d.ts)}</span>
                  </div>
                  <div style={{
                    "font-size": 'var(--font-small)', color: isUnread ? 'var(--text-primary)' : 'var(--text-secondary)',
                    "font-weight": isUnread ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
                    overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
                    "margin-bottom": '2px',
                  }}>{s(d.subject) || s(d.label)}</div>
                  <div style={{
                    "font-size": 'var(--font-caption)', color: 'var(--text-ghost)',
                    overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
                  }}>{(s(d.body_text) || s(d.body) || '').slice(0, 80)}</div>
                </div>

                {/* Starred */}
                <Show when={d.starred}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="#fbbf24" stroke="none" style={{ "flex-shrink": '0', "margin-top": '4px' }}>
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                  </svg>
                </Show>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

// ============ VOD LAYOUT — Cinematic poster wall + immersive detail ============
const VodLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [hoveredId, setHoveredId] = createSignal<string | null>(null);
  const selected = createMemo(() => {
    const id = selectedId();
    return id ? props.items.find(i => i.id === id) : null;
  });

  const fmtDur = (min: unknown) => {
    const m = Number(min || 0); if (!m) return '';
    return m >= 60 ? `${Math.floor(m/60)}h ${m%60}m` : `${m}m`;
  };

  const ratingColor = (r: number) => r >= 8 ? '#22c55e' : r >= 6 ? '#eab308' : '#ef4444';

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%', background: '#08080c' }}>
      {/* ─── DETAIL VIEW — immersive backdrop ─── */}
      <Show when={selected()}>
        {(() => {
          const d = selected()!.data;
          const poster = s(d.poster_url) || s(d.backdrop_url) || s(d.image_url) || s(d.thumbnail_url) || '';
          const backdrop = s(d.backdrop_url) || poster;
          const rating = Number(d.rating || 0);
          const genres = s(d.genre) ? (s(d.genre) as string).split(/[,/]/).map(g => g.trim()) : [];

          return (
            <div style={{ flex: '1', overflow: 'auto' }}>
              {/* Backdrop with gradient overlay */}
              <div style={{ position: 'relative', height: '280px', overflow: 'hidden' }}>
                <Show when={backdrop}>
                  <img loading="lazy" decoding="async" src={backdrop} style={{
                    width: '100%', height: '100%', "object-fit": 'cover', display: 'block',
                    filter: 'brightness(0.5) saturate(1.2)',
                  }} />
                </Show>
                <div style={{ position: 'absolute', inset: '0', background: 'linear-gradient(to top, #08080c 0%, rgba(8,8,12,0.6) 50%, rgba(8,8,12,0.3) 100%)' }} />

                {/* Back button overlay */}
                <button onClick={() => setSelectedId(null)} title={t('media.back_tip')} style={{
                  position: 'absolute', top: '10px', left: '10px',
                  background: 'rgba(0,0,0,0.5)', "backdrop-filter": 'blur(8px)',
                  border: '1px solid rgba(255,255,255,0.1)', "border-radius": '20px',
                  cursor: 'pointer', color: '#fff', "font-size": 'var(--font-caption)',
                  padding: '5px 14px', display: 'flex', "align-items": 'center', gap: '4px',
                  transition: 'background 150ms',
                }}
                  onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.15)'}
                  onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(0,0,0,0.5)'}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>
                  Back
                </button>

                {/* Title overlay at bottom of backdrop */}
                <div style={{ position: 'absolute', bottom: '0', left: '0', right: '0', padding: '0 20px 16px' }}>
                  <h2 style={{ "font-size": '22px', "font-weight": '800', color: '#fff', "margin-bottom": '8px', "line-height": '1.2', "letter-spacing": '-0.02em' }}>
                    {s(d.title) || s(d.label)}
                  </h2>
                  <div style={{ display: 'flex', gap: '6px', "align-items": 'center', "flex-wrap": 'wrap' }}>
                    <Show when={rating}>
                      <span style={{
                        padding: '2px 8px', "border-radius": '4px', "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-bold)',
                        background: ratingColor(rating), color: '#fff',
                      }}>{rating.toFixed(1)}</span>
                    </Show>
                    <Show when={d.year}><span style={{ "font-size": 'var(--font-caption)', color: 'rgba(255,255,255,0.6)' }}>{String(d.year)}</span></Show>
                    <Show when={d.type}>
                      <span style={{ "font-size": '9px', "text-transform": 'uppercase', "letter-spacing": '0.06em', padding: '2px 6px', "border-radius": '3px', border: '1px solid rgba(255,255,255,0.2)', color: 'rgba(255,255,255,0.7)' }}>
                        {s(d.type)}
                      </span>
                    </Show>
                    <Show when={d.duration_minutes}>
                      <span style={{ "font-size": 'var(--font-caption)', color: 'rgba(255,255,255,0.5)' }}>{fmtDur(d.duration_minutes)}</span>
                    </Show>
                  </div>
                </div>
              </div>

              <div style={{ padding: '16px 20px' }}>
                {/* Genre pills */}
                <Show when={genres.length > 0}>
                  <div style={{ display: 'flex', gap: '6px', "margin-bottom": '14px', "flex-wrap": 'wrap' }}>
                    <For each={genres}>{(genre) => (
                      <span style={{
                        padding: '3px 10px', "border-radius": '12px', "font-size": '10px',
                        background: `${props.color}15`, color: props.color, border: `1px solid ${props.color}30`,
                      }}>{genre}</span>
                    )}</For>
                  </div>
                </Show>

                {/* Synopsis */}
                <Show when={s(d.synopsis) || s(d.description)}>
                  <p style={{ "font-size": 'var(--font-small)', color: 'rgba(255,255,255,0.65)', "line-height": '1.8', "margin-bottom": '20px' }}>
                    {s(d.synopsis) || s(d.description)}
                  </p>
                </Show>

                {/* Action buttons */}
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button title={t('media.play_tip')} style={{
                    flex: '1', padding: '11px', "border-radius": '10px',
                    background: '#fff', color: '#000', border: 'none',
                    cursor: 'pointer', "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)',
                    display: 'flex', "align-items": 'center', "justify-content": 'center', gap: '8px',
                    transition: 'opacity 150ms',
                  }}
                    onMouseEnter={(e) => e.currentTarget.style.opacity = '0.85'}
                    onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="#000" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                    {t('media.play')}
                  </button>
                  <button title={t('media.my_list_tip')} style={{
                    padding: '11px 16px', "border-radius": '10px',
                    background: 'rgba(255,255,255,0.08)', color: '#fff',
                    border: '1px solid rgba(255,255,255,0.12)', cursor: 'pointer',
                    "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-medium)',
                    display: 'flex', "align-items": 'center', gap: '6px',
                    transition: 'background 150ms',
                  }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.15)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.08)'}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>
                    {t('media.my_list')}
                  </button>
                </div>

                {/* ─── More Like This ─── */}
                {(() => {
                  const currentGenre = s(d.genre) || '';
                  const mainGenre = currentGenre.split(/[,/]/)[0]?.trim() || '';
                  const similar = mainGenre
                    ? props.items.filter(i => i.id !== selected()!.id && (s(i.data.genre) || '').includes(mainGenre)).slice(0, 6)
                    : [];
                  const otherTitles = similar.length >= 3 ? similar : props.items.filter(i => i.id !== selected()!.id).slice(0, 6);

                  return (
                    <div style={{ "margin-top": '28px', "border-top": '1px solid rgba(255,255,255,0.06)', "padding-top": '18px' }}>
                      <h3 style={{ "font-size": 'var(--font-h2)', "font-weight": 'var(--font-weight-bold)', color: 'rgba(255,255,255,0.85)', "margin-bottom": '14px' }}>
                        {similar.length >= 3 ? t('media.more_genre', { genre: mainGenre }) : t('media.more_like_this')}
                      </h3>
                      <div style={{ display: 'grid', "grid-template-columns": 'repeat(3, 1fr)', gap: '8px' }}>
                        <For each={otherTitles}>{(item) => {
                          const td = item.data;
                          const p = s(td.poster_url) || s(td.image_url) || s(td.thumbnail_url) || '';
                          const r = Number(td.rating || 0);
                          return (
                            <div
                              title={t('media.open_tip')}
                              style={{ cursor: 'pointer', "border-radius": '8px', overflow: 'hidden', position: 'relative', transition: 'transform 150ms' }}
                              onClick={() => setSelectedId(item.id)}
                              onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.04)'}
                              onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}
                            >
                              <Show when={p} fallback={
                                <div style={{ "aspect-ratio": '2/3', background: `linear-gradient(135deg, ${props.color}15, #111)`, display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="1.5"><rect x="2" y="2" width="20" height="20" rx="2"/><path d="m10 8 6 4-6 4z"/></svg>
                                </div>
                              }>
                                <img decoding="async" src={p} style={{ width: '100%', "aspect-ratio": '2/3', "object-fit": 'cover', display: 'block' }} loading="lazy" />
                              </Show>
                              <div style={{ position: 'absolute', bottom: '0', left: '0', right: '0', padding: '6px 8px', background: 'linear-gradient(to top, rgba(0,0,0,0.9), transparent)' }}>
                                <div style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)', color: '#fff', "line-height": '1.2' }}>{s(td.title) || s(td.label)}</div>
                                <div style={{ "font-size": '9px', color: 'rgba(255,255,255,0.5)', "margin-top": '1px' }}>{String(td.year || '')}</div>
                              </div>
                              <Show when={r}>
                                <span style={{ position: 'absolute', top: '4px', left: '4px', padding: '2px 5px', "border-radius": '4px', "font-size": '9px', "font-weight": 'var(--font-weight-bold)', background: ratingColor(r), color: '#fff' }}>{r.toFixed(1)}</span>
                              </Show>
                            </div>
                          );
                        }}</For>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          );
        })()}
      </Show>

      {/* ─── POSTER WALL — cinematic grid ─── */}
      <Show when={!selected()}>
        <div style={{ flex: '1', overflow: 'auto', padding: '8px' }}>
          <div style={{ display: 'grid', "grid-template-columns": 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px' }}>
            <For each={props.items}>{(item, i) => {
              const d = item.data;
              const poster = s(d.poster_url) || s(d.image_url) || s(d.thumbnail_url) || '';
              const rating = Number(d.rating || 0);
              const isHovered = () => hoveredId() === item.id;

              return (
                <div
                  class="animate-fade-up"
                  title={t('media.open_tip')}
                  style={{
                    "animation-delay": `${Math.min(i(), 15) * 30}ms`,
                    cursor: 'pointer', "border-radius": '8px', overflow: 'hidden',
                    position: 'relative',
                    transform: isHovered() ? 'scale(1.05)' : 'scale(1)',
                    "z-index": isHovered() ? '10' : '1',
                    "box-shadow": isHovered() ? `0 8px 30px rgba(0,0,0,0.6), 0 0 0 1px ${props.color}40` : '0 2px 8px rgba(0,0,0,0.3)',
                    transition: 'transform 200ms cubic-bezier(0.4, 0, 0.2, 1), box-shadow 200ms ease',
                  }}
                  onClick={() => setSelectedId(item.id)}
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                >
                  <Show when={poster} fallback={
                    <div style={{
                      "aspect-ratio": '2/3', display: 'flex', "flex-direction": 'column',
                      "align-items": 'center', "justify-content": 'center', gap: '6px',
                      background: `linear-gradient(160deg, ${props.color}18, #0f0f15 60%)`,
                    }}>
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="1.5"><rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/><path d="m10 8 6 4-6 4z"/></svg>
                      <span style={{ "font-size": '9px', color: 'rgba(255,255,255,0.25)', "text-align": 'center', padding: '0 8px' }}>
                        {s(d.title) || s(d.label)}
                      </span>
                    </div>
                  }>
                    <img decoding="async" src={poster} style={{ width: '100%', "aspect-ratio": '2/3', "object-fit": 'cover', display: 'block' }} loading="lazy" />
                  </Show>

                  {/* Hover overlay with info */}
                  <div style={{
                    position: 'absolute', inset: '0',
                    background: isHovered() ? 'linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.3) 40%, transparent 70%)' : 'linear-gradient(to top, rgba(0,0,0,0.7) 0%, transparent 40%)',
                    transition: 'background 200ms ease',
                    display: 'flex', "flex-direction": 'column', "justify-content": 'flex-end',
                    padding: '10px 12px',
                  }}>
                    {/* Rating badge */}
                    <Show when={rating}>
                      <span style={{
                        position: 'absolute', top: '8px', left: '8px',
                        padding: '3px 8px', "border-radius": '6px', "font-size": 'var(--font-small)', "font-weight": '800',
                        background: ratingColor(rating), color: '#fff',
                        "box-shadow": '0 2px 8px rgba(0,0,0,0.4)',
                      }}>{rating.toFixed(1)}</span>
                    </Show>

                    {/* Title + meta */}
                    <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)', color: '#fff', "line-height": '1.25', "margin-bottom": '3px', "letter-spacing": '-0.01em' }}>
                      {s(d.title) || s(d.label)}
                    </div>
                    <div style={{ "font-size": '10px', color: 'rgba(255,255,255,0.55)', display: 'flex', gap: '5px', "align-items": 'center' }}>
                      <Show when={d.year}><span>{String(d.year)}</span></Show>
                      <Show when={d.year && d.genre}><span>·</span></Show>
                      <Show when={d.genre}><span style={{ overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{s(d.genre)}</span></Show>
                    </div>

                    {/* Play icon on hover */}
                    <Show when={isHovered()}>
                      <div style={{
                        position: 'absolute', top: '50%', left: '50%',
                        transform: 'translate(-50%, -50%)',
                        width: '44px', height: '44px', "border-radius": '50%',
                        background: 'rgba(255,255,255,0.95)', display: 'flex',
                        "align-items": 'center', "justify-content": 'center',
                        "box-shadow": '0 4px 16px rgba(0,0,0,0.5)',
                      }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="#000" stroke="none"><polygon points="6 3 20 12 6 21 6 3"/></svg>
                      </div>
                    </Show>
                  </div>
                </div>
              );
            }}</For>
          </div>
        </div>
      </Show>
    </div>
  );
};

// ============ NOTE EDITOR — Editable note/todo with inline AI ============
const NoteEditorBody: Component<{ panel: PanelType; color: string }> = (props) => {
  const noteData = () => props.panel.items[0]?.data as any;
  const noteId = () => noteData()?.noteId as string;
  const note = () => notesStore.items.find(n => n.id === noteId());
  const [editing, setEditing] = createSignal(false);
  const [editText, setEditText] = createSignal('');
  const [aiInput, setAiInput] = createSignal('');
  const [aiLoading, setAiLoading] = createSignal(false);
  const [aiResponse, setAiResponse] = createSignal('');

  function startEdit() {
    setEditText(note()?.content ?? noteData()?.body ?? '');
    setEditing(true);
  }

  function saveEdit() {
    const n = note();
    if (n) {
      notesStore.updateContent(n.id, editText(), editText().slice(0, 60));
    }
    setEditing(false);
  }

  function gatewayUrl(): string {
    // Tauri serves the app at tauri://localhost so window.location.hostname is
    // 'localhost' in BOTH dev and prod. import.meta.env.DEV is the correct flag.
    return (import.meta as any).env.VITE_GATEWAY_URL
      || (import.meta.env.DEV ? 'http://localhost:47893' : 'https://astral-gateway.perseusoft.tech');
  }

  async function askAI() {
    const prompt = aiInput().trim();
    if (!prompt || aiLoading()) return;
    setAiInput('');
    setAiLoading(true);
    setAiResponse('');

    try {
      const body = note()?.content ?? noteData()?.body ?? '';
      const res = await gatewayFetch(`${gatewayUrl()}/v1/agent/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'summarize',
          items: [{ id: noteId(), title: note()?.title ?? '', body: body.slice(0, 11000) }],
          custom_prompt: prompt,
          // Note assistant answers in the user's chosen language too.
          language: language(),
        }),
      });
      if (!res.ok || !res.body) {
        setAiResponse((await gatewayRefusalMessage(res)) ?? t('noteeditor.ai_unreachable'));
        return;
      }

      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() ?? '';
        for (const frame of frames) {
          const line = frame.split('\n').find(l => l.startsWith('data:'));
          if (!line) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const json = JSON.parse(payload);
            const chunk = json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content ?? '';
            if (chunk) setAiResponse(prev => prev + chunk);
          } catch {}
        }
      }
    } catch (e) {
      setAiResponse(t('error.prefixed', { detail: (e as Error).message }));
    } finally {
      setAiLoading(false);
    }
  }

  function currentContent(): string {
    return note()?.content ?? noteData()?.body ?? '';
  }

  function currentId(): string {
    return note()?.id ?? noteId() ?? '';
  }

  /** Replace the note content with the AI response. */
  function handleReplace() {
    const id = currentId();
    const newContent = aiResponse();
    if (!newContent) return;
    if (id && note()) {
      notesStore.updateContent(id, newContent, newContent.slice(0, 60));
    } else {
      // Note doesn't exist in store yet — create it
      notesStore.addNote(newContent, { title: newContent.slice(0, 60), sourceTitle: noteData()?.sourceTitle });
    }
    // Also update the panel's item data so it renders immediately
    dataStore.panels.forEach((p, i) => {
      if (p.id === props.panel.id && p.items[0]) {
        (p.items[0].data as any).body = newContent;
        (p.items[0].data as any).title = newContent.slice(0, 60);
      }
    });
    setAiResponse('');
  }

  /** Append AI response to note. */
  function handleAppend() {
    const id = currentId();
    const existing = currentContent();
    const merged = existing + '\n\n---\n\n' + aiResponse();
    if (id && note()) {
      notesStore.updateContent(id, merged);
    } else {
      notesStore.addNote(merged, { sourceTitle: noteData()?.sourceTitle });
    }
    dataStore.panels.forEach((p) => {
      if (p.id === props.panel.id && p.items[0]) {
        (p.items[0].data as any).body = merged;
      }
    });
    setAiResponse('');
  }

  function handleDelete() {
    const n = note();
    if (n) notesStore.removeItem(n.id);
    dataStore.closePanel(props.panel.id);
  }

  return (
    <div style={{ flex: '1', display: 'flex', "flex-direction": 'column', overflow: 'hidden' }}>
      {/* Type badge + actions */}
      <div style={{
        display: 'flex', "align-items": 'center', gap: '8px',
        padding: '10px 14px',
        background: `${props.color}08`,
        "border-bottom": '1px solid var(--border-subtle)',
      }}>
        <span style={{
          "font-size": '9px', "text-transform": 'uppercase', "font-weight": 'var(--font-weight-bold)',
          "letter-spacing": '0.06em', color: props.color,
          padding: '2px 8px', "border-radius": '4px',
          background: `${props.color}15`,
        }}>
          {note()?.type === 'todo' ? t('noteeditor.badge.todo') : t('noteeditor.badge.note')}
        </span>
        <Show when={note()?.sourceTitle}>
          <span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{t('note.from', { source: note()!.sourceTitle ?? '' })}</span>
        </Show>
        <div style={{ flex: '1' }} />
        <Show when={note()?.type === 'todo'}>
          <button
            onClick={() => { const n = note(); if (n) notesStore.toggleDone(n.id); }}
            title={t(note()?.done ? 'workspace.todo_reopen' : 'workspace.todo_complete')}
            style={{
              padding: '3px 8px', "border-radius": '999px',
              background: note()?.done ? '#22c55e22' : 'transparent',
              border: `1px solid ${note()?.done ? '#22c55e' : 'var(--border-subtle)'}`,
              color: note()?.done ? '#22c55e' : 'var(--text-muted)',
              cursor: 'pointer', "font-size": '10px', "font-weight": 'var(--font-weight-medium)',
              display: 'inline-flex', "align-items": 'center', gap: '4px',
            }}
          >
            <Show when={note()?.done}><CheckIcon size={12} /></Show>
            {note()?.done ? t('noteeditor.done') : t('noteeditor.mark_done')}
          </button>
        </Show>
        <button
          onClick={() => editing() ? saveEdit() : startEdit()}
          title={t(editing() ? 'noteeditor.save_tip' : 'noteeditor.edit_tip')}
          style={{
            padding: '3px 8px', "border-radius": '999px',
            background: editing() ? `${props.color}20` : 'transparent',
            border: `1px solid ${editing() ? props.color : 'var(--border-subtle)'}`,
            color: editing() ? props.color : 'var(--text-muted)',
            cursor: 'pointer', "font-size": '10px', "font-weight": 'var(--font-weight-medium)',
          }}
        >
          {editing() ? t('common.save') : t('common.edit')}
        </button>
        <button
          onClick={async () => {
            const { exportPDF } = await import('../../lib/export-doc');
            exportPDF(note()?.title ?? t('noteeditor.badge.note'), currentContent());
          }}
          title={t('noteeditor.export_pdf')}
          aria-label={t('noteeditor.export_pdf')}
          style={{
            padding: '3px 8px', "border-radius": '999px',
            background: 'transparent', border: '1px solid var(--border-subtle)',
            color: 'var(--text-muted)', cursor: 'pointer', "font-size": '10px', "font-weight": 'var(--font-weight-medium)',
          }}
        >PDF</button>
        <button
          onClick={async () => {
            const { exportDOCX } = await import('../../lib/export-doc');
            exportDOCX(note()?.title ?? t('noteeditor.badge.note'), currentContent());
          }}
          title={t('noteeditor.export_docx')}
          aria-label={t('noteeditor.export_docx')}
          style={{
            padding: '3px 8px', "border-radius": '999px',
            background: 'transparent', border: '1px solid var(--border-subtle)',
            color: 'var(--text-muted)', cursor: 'pointer', "font-size": '10px', "font-weight": 'var(--font-weight-medium)',
          }}
        >DOCX</button>
        <button onClick={handleDelete} title={t('noteeditor.delete_tip')} aria-label={t('noteeditor.delete_tip')} style={{
          background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-ghost)', display: 'flex',
        }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" />
          </svg>
        </button>
      </div>

      {/* Scrollable content area */}
      <div style={{ flex: '1', overflow: 'auto' }}>
        {/* Note content — editable or read-only */}
        <div style={{ padding: '14px 16px' }}>
          <Show when={editing()} fallback={
            <div style={{
              "font-size": 'var(--font-small)', "line-height": '1.7', color: 'var(--text-primary)',
              "white-space": 'pre-wrap', "word-break": 'break-word',
            }}>
              {note()?.content ?? noteData()?.body ?? t('noteeditor.empty')}
            </div>
          }>
            <textarea
              value={editText()}
              onInput={(e) => setEditText(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); if (e.key === 'Enter' && e.metaKey) saveEdit(); }}
              style={{
                width: '100%', "min-height": '120px',
                background: 'transparent', border: '1px solid var(--border-subtle)',
                "border-radius": '8px', padding: '10px',
                color: 'var(--text-primary)', "font-size": 'var(--font-small)', "line-height": '1.7',
                "font-family": 'inherit', resize: 'vertical', outline: 'none',
              }}
              autofocus
            />
          </Show>
        </div>

        {/* AI response area — shows inline below the note */}
        <Show when={aiResponse() || aiLoading()}>
          <div style={{
            margin: '0 16px 14px 16px',
            "border-top": '1px solid var(--border-subtle)',
            "padding-top": '12px',
          }}>
            <div style={{
              display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '8px',
            }}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={props.color} stroke-width="2">
                <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />
              </svg>
              <span style={{ "font-size": '10px', "font-weight": 'var(--font-weight-semibold)', color: props.color }}>{t('noteeditor.ai_response')}</span>
              <Show when={aiLoading()}>
                <span style={{
                  width: '5px', height: '5px', "border-radius": '50%',
                  background: props.color, animation: 'pulse 1.1s ease-in-out infinite',
                }} />
              </Show>
            </div>

            {/* Response text */}
            <div style={{
              "font-size": 'var(--font-small)', "line-height": '1.6', color: 'var(--text-secondary)',
              "white-space": 'pre-wrap', "word-break": 'break-word',
              padding: '10px 12px', "border-radius": '8px',
              background: `${props.color}06`, border: `1px solid ${props.color}15`,
            }}>
              {aiResponse() || '...'}
            </div>

            {/* Action buttons — what to do with the AI response */}
            <Show when={aiResponse() && !aiLoading()}>
              <div style={{
                display: 'flex', gap: '6px', "margin-top": '8px', "flex-wrap": 'wrap',
              }}>
                <NoteActionBtn label={t('noteeditor.replace')} tip={t('noteeditor.replace_tip')} color={props.color} onClick={handleReplace}
                  icon={<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 014-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 01-4 4H3"/></svg>} />
                <NoteActionBtn label={t('noteeditor.append')} tip={t('noteeditor.append_tip')} color={props.color} onClick={handleAppend}
                  icon={<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>} />
                <NoteActionBtn label={t('selection.copy')} tip={t('noteeditor.copy_tip')} color={props.color} onClick={() => { navigator.clipboard.writeText(aiResponse()); }}
                  icon={<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>} />
                <NoteActionBtn label={t('common.dismiss')} tip={t('noteeditor.dismiss_tip')} color="var(--text-ghost)" onClick={() => setAiResponse('')}
                  icon={<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>} />
              </div>
            </Show>
          </div>
        </Show>
      </div>

      {/* AI mini-chat input */}
      <div style={{
        display: 'flex', "align-items": 'center', gap: '8px',
        padding: '8px 14px',
        "border-top": '1px solid var(--border-subtle)',
        background: 'var(--surface-1)',
      }}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={props.color} stroke-width="2" style={{ "flex-shrink": '0' }}>
          <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />
        </svg>
        <input
          type="text"
          placeholder={aiLoading() ? t('noteeditor.ai_thinking') : t('noteeditor.ai_placeholder')}
          value={aiInput()}
          onInput={(e) => setAiInput(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') askAI(); }}
          disabled={aiLoading()}
          style={{
            flex: '1', background: 'transparent', border: 'none', outline: 'none',
            color: 'var(--text-primary)', "font-size": 'var(--font-caption)',
          }}
        />
        <Show when={aiInput().trim() && !aiLoading()}>
          <button onClick={askAI} title={t('note.ask')} aria-label={t('note.ask')} style={{
            width: '22px', height: '22px', "border-radius": '50%',
            background: props.color, border: 'none', color: '#fff',
            cursor: 'pointer', display: 'flex', "align-items": 'center', "justify-content": 'center',
          }}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M22 2L11 13M22 2l-7 20-4-9-9-4z" />
            </svg>
          </button>
        </Show>
      </div>
    </div>
  );
};

const NoteActionBtn: Component<{ label: string; tip?: string; color: string; icon: any; onClick: () => void }> = (props) => (
  <button
    onClick={props.onClick}
    title={props.tip ?? props.label}
    style={{
      display: 'flex', "align-items": 'center', gap: '4px',
      padding: '4px 10px', "border-radius": '999px',
      background: 'transparent',
      border: `1px solid ${props.color}40`,
      color: props.color, cursor: 'pointer',
      "font-size": '10px', "font-weight": 'var(--font-weight-medium)',
      transition: 'all 120ms ease',
    }}
    onMouseEnter={(e) => { e.currentTarget.style.background = `${props.color}15`; }}
    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
  >
    {props.icon}
    {props.label}
  </button>
);

const hasArticleBody = (d: any): boolean =>
  !!(d?.body_md || d?.body_markdown || d?.body || d?.content || d?.summary);

const ReaderToolbar: Component<{
  item: DataItem; color: string; panelId: string;
  showBack: boolean; onBack: () => void;
}> = (props) => {
  const [running, setRunning] = createSignal<string | null>(null);
  const [speaking, setSpeaking] = createSignal(false);
  const [loadingAudio, setLoadingAudio] = createSignal(false);
  const [progress, setProgress] = createSignal(0);
  const selected = () => selectionStore.isSelected(props.item.id);

  function getReadableText(): string {
    const d = props.item.data as any;
    const raw = d.body_md ?? d.body_markdown ?? d.body ?? d.content ?? d.summary ?? d.description ?? '';
    const title = d.title ?? d.label ?? d.headline ?? '';
    const head = title ? `${title}.\n\n` : '';
    return (head + raw)
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/[*_~>|]+/g, '')
      .replace(/^\s*-\s+/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Read the article aloud.
   *
   * No voice argument, deliberately: this reader used to call
   * `createEdgeTTS(text)` with none, which meant it always used the gateway's
   * default voice — English — however the user had set Astral up. Omitting it
   * now means "resolve it the way the store does": the user's chosen voice,
   * else the default for the language they are reading in.
   */
  async function speakInline() {
    const text = getReadableText();
    if (!text) return;
    setLoadingAudio(true); setProgress(0);
    setSpeaking(true);
    await speakAloud(text, {
      onProgress: (r) => { setLoadingAudio(false); setProgress(r); },
      onEnd: () => { setSpeaking(false); setLoadingAudio(false); setProgress(1); },
    });
    setLoadingAudio(false);
  }
  function stopInline() {
    stopSpeaking();
    setSpeaking(false); setLoadingAudio(false);
  }
  onCleanup(() => {
    if (speaking()) stopSpeaking();
  });

  async function summarize() {
    if (running()) return;
    setRunning('summarize');
    try {
      const { runAgentAction } = await import('../../lib/agent-action');
      await runAgentAction('summarize', [props.item]);
    } finally { setRunning(null); }
  }

  return (
    <div style={{
      "border-bottom": '1px solid var(--border-subtle)',
      background: 'var(--surface-1)',
    }}>
      <div style={{
        padding: '8px 12px',
        display: 'flex', "align-items": 'center', gap: '6px',
      }}>
        <Show when={props.showBack}>
          <button onClick={props.onBack} title={t('detail.back_tip')} style={{
            background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--text-secondary)', "font-size": 'var(--font-caption)',
            display: 'flex', "align-items": 'center', gap: '4px',
          }}>{t('common.back_arrow')}</button>
        </Show>
        <div style={{ flex: '1' }} />

        <ToolbarBtn
          label={t('action.summarize')} tip={t('detail.summarize_tip')} busy={running() === 'summarize'} color={props.color}
          onClick={summarize}
          icon={<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></svg>}
        />
        <ToolbarBtn
          label={loadingAudio() ? t('common.loading') : speaking() ? t('player.pause') : t('synthesis.listen')}
          tip={t(speaking() ? 'synthesis.stop_tip' : 'synthesis.listen_tip')}
          busy={loadingAudio()}
          color={props.color}
          onClick={() => loadingAudio() ? undefined : speaking() ? stopInline() : speakInline()}
          icon={loadingAudio()
            ? <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={{ animation: 'spin 0.9s linear infinite' }}><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
            : speaking()
              ? <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
              : <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5 6 9H2v6h4l5 4zM15 9a3 3 0 010 6M19 5a8 8 0 010 14"/></svg>}
        />
        <button
          title={selected() ? t('selection.deselect') : t('selection.add')}
          aria-label={selected() ? t('selection.deselect') : t('selection.add')}
          onClick={() => selectionStore.toggle(props.panelId, props.item)}
          style={{
            display: 'flex', "align-items": 'center', gap: '5px',
            background: selected() ? props.color : 'transparent',
            border: `1px solid ${selected() ? props.color : `${props.color}55`}`,
            color: selected() ? '#fff' : props.color,
            cursor: 'pointer', "font-size": '10px', "font-weight": 'var(--font-weight-semibold)',
            padding: '4px 10px', "border-radius": '999px',
          }}
        >
          <Show when={selected()} fallback={<span style={{ "font-size": 'var(--font-small)', "line-height": '1' }}>+</span>}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="m5 12 5 5L20 7"/></svg>
          </Show>
          {selected() ? t('selection.selected') : t('selection.select')}
        </button>
      </div>
      {/* Inline speech progress bar */}
      <Show when={speaking() || progress() > 0}>
        <div style={{ height: '2px', background: 'var(--border-subtle)', overflow: 'hidden' }}>
          <div style={{
            height: '100%',
            width: `${Math.round(progress() * 100)}%`,
            background: props.color,
            transition: 'width 160ms linear',
          }} />
        </div>
      </Show>
    </div>
  );
};

const ToolbarBtn: Component<{
  label: string; tip?: string; icon: any; busy?: boolean; color: string; onClick: () => void;
}> = (props) => (
  <button
    onClick={props.onClick}
    disabled={props.busy}
    title={props.tip ?? props.label}
    aria-label={props.label}
    style={{
      display: 'flex', "align-items": 'center', gap: '5px',
      padding: '4px 10px', "border-radius": '999px',
      background: props.busy ? `${props.color}25` : 'transparent',
      border: `1px solid ${props.busy ? `${props.color}80` : 'var(--border-subtle)'}`,
      color: props.busy ? props.color : 'var(--text-secondary)',
      cursor: props.busy ? 'wait' : 'pointer',
      "font-size": '10px', "font-weight": 'var(--font-weight-medium)',
      transition: 'all 150ms ease',
    }}
    onMouseEnter={(e) => {
      if (!props.busy) {
        e.currentTarget.style.background = `${props.color}18`;
        e.currentTarget.style.color = props.color;
        e.currentTarget.style.borderColor = `${props.color}55`;
      }
    }}
    onMouseLeave={(e) => {
      if (!props.busy) {
        e.currentTarget.style.background = 'transparent';
        e.currentTarget.style.color = 'var(--text-secondary)';
        e.currentTarget.style.borderColor = 'var(--border-subtle)';
      }
    }}
  >
    <span style={props.busy ? { animation: 'spin 0.9s linear infinite' } as any : {}}>{props.icon}</span>
    {props.label}
  </button>
);

const ArticleLayout: Component<{ items: DataItem[]; color: string; panelId?: string }> = (props) => {
  // If panel opens with a single readable item (detail drill-down), boot straight into reading mode.
  const initial = props.items.length === 1 && hasArticleBody(props.items[0].data)
    ? props.items[0].id : null;
  const [readingId, setReadingId] = createSignal<string | null>(initial);
  const readingItem = () => props.items.find(i => i.id === readingId());

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Reading mode — full article */}
      <Show when={readingItem()}>
        <div class="animate-slide-right" style={{ flex: '1', overflow: 'auto' }}>
          {/* Reader toolbar — back + agentic actions on this single item */}
          <ReaderToolbar
            item={readingItem()!}
            color={props.color}
            panelId={props.panelId ?? ''}
            showBack={props.items.length > 1}
            onBack={() => setReadingId(null)}
          />

          {/* Article hero image (og:image or image field) */}
          <Show when={s(readingItem()!.data.image_url) || s(readingItem()!.data.image)}>
            <img decoding="async"
              src={s(readingItem()!.data.image_url) || s(readingItem()!.data.image)}
              style={{ width: '100%', height: '180px', "object-fit": 'cover' }}
              loading="lazy"
            />
          </Show>

          {/* Article content */}
          <div style={{ padding: '16px 20px', "max-width": '640px', margin: '0 auto' }}>
            {/* Source domain badge (for agentic-read articles) */}
            <Show when={s(readingItem()!.data.source_domain)}>
              <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '8px' }}>
                <Show when={s(readingItem()!.data.favicon_url)}>
                  <img loading="lazy" decoding="async" src={s(readingItem()!.data.favicon_url)} style={{ width: '14px', height: '14px', "border-radius": '3px' }} />
                </Show>
                <span style={{ "font-size": '10px', color: 'var(--text-muted)', "font-weight": 'var(--font-weight-medium)' }}>
                  {s(readingItem()!.data.source_domain)}
                </span>
                <Show when={s(readingItem()!.data.source_url)}>
                  <a
                    href={s(readingItem()!.data.source_url)}
                    title={t('article.source_tip')}
                    onClick={(e) => {
                      e.preventDefault();
                      /* Was `openUrl` — the OS handler, from inside the one
                         panel that proves Astral does not need it. Now it
                         opens in Astral's own browser.

                         `readable: false` on purpose: the panel this link sits
                         in IS the UADP read of that URL. Resolving it to
                         `read` would spend a fetch redrawing what the user is
                         looking at, and "open the original" would be the one
                         control in the app that appears to do nothing. So
                         there is no question to ask here — one honest offer,
                         made without a dialog. Alt-click still reaches the OS
                         for the cases where that is genuinely wanted. */
                      routeLink({
                        url: s(readingItem()!.data.source_url),
                        title: s(readingItem()!.data.title) || s(readingItem()!.data.headline),
                        domain: s(readingItem()!.data.source_domain),
                        favicon: s(readingItem()!.data.favicon_url),
                        readable: false,
                        modifiers: { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey },
                        returnFocus: e.currentTarget as HTMLElement,
                      });
                    }}
                    style={{ "font-size": '9px', color: props.color, "text-decoration": 'none' }}
                  >
                    {t('article.open_original')}
                  </a>
                </Show>
              </div>
            </Show>

            {/* Category badge */}
            <Show when={s(readingItem()!.data.category)}>
              <span style={{ "font-size": '9px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: props.color, "font-weight": 'var(--font-weight-semibold)' }}>
                {s(readingItem()!.data.category)}
              </span>
            </Show>

            {/* Title */}
            <h1 style={{ "font-size": '18px', "font-weight": 'var(--font-weight-bold)', color: 'var(--text-primary)', "line-height": '1.3', "margin-top": '6px', "margin-bottom": '8px' }}>
              {s(readingItem()!.data.title) || s(readingItem()!.data.headline)}
            </h1>

            {/* Author + read time */}
            <div style={{ display: 'flex', "align-items": 'center', gap: '8px', "margin-bottom": '16px', "font-size": 'var(--font-caption)', color: 'var(--text-muted)' }}>
              <Show when={s(readingItem()!.data.author_name) || (readingItem()!.data.author as any)?.name}>
                <span>By {s(readingItem()!.data.author_name) || (readingItem()!.data.author as any)?.name}</span>
              </Show>
              <Show when={readingItem()!.data.read_time_min || readingItem()!.data.read_time_s}>
                <span>· {readingItem()!.data.read_time_min ? `${readingItem()!.data.read_time_min} min` : `${readingItem()!.data.read_time_s}s`} read</span>
              </Show>
            </div>

            {/* Body — prefer body_html (preserves images + formatting from Readability) */}
            <Show when={s(readingItem()!.data.body_html)} fallback={
              <div style={{ "font-size": 'var(--font-small)', "line-height": '1.75', color: 'var(--text-secondary)', "white-space": 'pre-wrap', "word-break": 'break-word' }}>
                {renderMarkdown(s(readingItem()!.data.body_md) || s(readingItem()!.data.body_markdown) || s(readingItem()!.data.body) || s(readingItem()!.data.content) || s(readingItem()!.data.summary))}
              </div>
            }>
              <div
                class="agentic-article-body"
                /* The publisher's markup, with the publisher's live anchors in
                   it. Un-intercepted, a press on one navigated the APP's
                   webview to their page and Astral stopped existing — see
                   `interceptEmbeddedLinks`. Every link in an article body now
                   goes through the same chooser as every other link. */
                ref={(el: HTMLDivElement) => onCleanup(interceptEmbeddedLinks(el))}
                innerHTML={sanitizeArticleHtml(s(readingItem()!.data.body_html))}
              />
            </Show>
          </div>
        </div>
      </Show>

      {/* Article list with staggered entrance + hover effects */}
      <Show when={!readingItem()}>
        <div style={{ flex: '1', overflow: 'auto', padding: '6px' }}>
          <For each={props.items}>{(item, i) => {
            const d = item.data;
            const img = s(d.image_url) || s(d.thumbnail_url) || s(d.cover_url) || '';
            const hasBody = hasArticleBody(d);

            const selected = () => selectionStore.isSelected(item.id);
            return (
              <div
                class="animate-fade-up astral-article-card"
                onMouseDown={(e: MouseEvent) => {
                  if (!hasBody) return;
                  if ((e.target as HTMLElement).closest('[data-article-action]')) return;
                  e.preventDefault(); // prevent text selection while dragging
                  const startX = e.clientX, startY = e.clientY;
                  const cardEl = e.currentTarget as HTMLElement; // capture before Solid clears it
                  let ghost: HTMLElement | null = null;
                  let hasMoved = false;

                  const onMove = (ev: MouseEvent) => {
                    ev.preventDefault();
                    const dx = ev.clientX - startX, dy = ev.clientY - startY;
                    if (!hasMoved && Math.abs(dx) + Math.abs(dy) < 8) return;
                    hasMoved = true;

                    if (!ghost) {
                      ghost = document.createElement('div');
                      ghost.style.cssText = `
                        position:fixed; z-index:99999; pointer-events:none;
                        width:220px; padding:10px 14px; border-radius:10px;
                        background:var(--surface-1); border:1px solid ${props.color}60;
                        box-shadow:0 12px 40px rgba(0,0,0,0.5);
                        font-size:12px; font-weight:600; color:var(--text-primary);
                        white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
                        opacity:0.92; user-select:none;
                      `;
                      ghost.textContent = s(d.title) || s(d.headline) || t('article.untitled');
                      document.body.appendChild(ghost);
                    }
                    ghost.style.left = `${ev.clientX - 110}px`;
                    ghost.style.top = `${ev.clientY - 20}px`;
                  };

                  const onUp = (ev: MouseEvent) => {
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                    if (ghost) {
                      ghost.style.transition = 'transform 200ms ease, opacity 200ms ease';
                      ghost.style.transform = 'scale(1.1)';
                      ghost.style.opacity = '0';
                      setTimeout(() => ghost?.remove(), 200);

                      // Check if dropped outside the panel
                      const panelEl = cardEl.closest('.astral-floating-panel');
                      if (panelEl) {
                        const rect = panelEl.getBoundingClientRect();
                        const outside = ev.clientX < rect.left || ev.clientX > rect.right
                          || ev.clientY < rect.top || ev.clientY > rect.bottom;
                        if (outside) {
                          dataStore.spawnDetailPanel(item, props.panelId);
                        }
                      } else {
                        // No parent panel found — always spawn
                        dataStore.spawnDetailPanel(item, props.panelId);
                      }
                    } else if (!hasMoved) {
                      setReadingId(item.id);
                    }
                  };

                  window.addEventListener('mousemove', onMove);
                  window.addEventListener('mouseup', onUp);
                }}
                style={{
                  "animation-delay": `${i() * 70}ms`,
                  position: 'relative',
                  display: 'flex', gap: '10px', padding: '10px', "margin-bottom": '6px',
                  background: selected() ? `${props.color}10` : 'var(--surface-1)',
                  "border-radius": '10px',
                  border: `1px solid ${selected() ? `${props.color}60` : 'var(--border-subtle)'}`,
                  cursor: hasBody ? 'grab' : 'default',
                  transition: 'transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease, background 150ms ease',
                }}
                onMouseEnter={(e) => {
                  if (hasBody) {
                    e.currentTarget.style.transform = 'translateY(-1px)';
                    if (!selected()) e.currentTarget.style.borderColor = `${props.color}30`;
                    e.currentTarget.style.boxShadow = `0 4px 12px rgba(0,0,0,0.2)`;
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  if (!selected()) e.currentTarget.style.borderColor = 'var(--border-subtle)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <Show when={img}>
                  <img decoding="async" src={img} style={{
                    width: '90px', height: '65px', "border-radius": '8px',
                    "object-fit": 'cover', "flex-shrink": '0',
                    transition: 'transform 200ms ease',
                  }} loading="lazy" />
                </Show>
                <div style={{ flex: '1', "min-width": '0' }}>
                  <div style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "line-height": '1.35', "margin-bottom": '4px' }}>
                    {s(d.title) || s(d.headline) || s(d.subject)}
                  </div>
                  <Show when={s(d.summary)}>
                    <div style={{ "font-size": '10px', color: 'var(--text-muted)', "line-height": '1.4', overflow: 'hidden', "text-overflow": 'ellipsis', display: '-webkit-box', "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical' }}>
                      {s(d.summary)}
                    </div>
                  </Show>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-top": '5px' }}>
                    <Show when={s(d.author_name)}><span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{s(d.author_name)}</span></Show>
                    <Show when={s(d.category)}><span style={{ "font-size": '9px', padding: '2px 6px', "border-radius": '4px', background: props.color + '15', color: props.color, "font-weight": 'var(--font-weight-medium)' }}>{s(d.category)}</span></Show>
                    <Show when={d.read_time_s}><span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{String(d.read_time_s)}s</span></Show>
                    <Show when={hasBody}><span style={{ "font-size": '9px', color: 'var(--accent-text)', "font-weight": 'var(--font-weight-medium)' }}>Read →</span></Show>
                    <div style={{ flex: '1' }} />
                    {/* Inline action buttons — select + open in panel */}
                    <button
                      data-article-action
                      title={selected() ? t('selection.deselect') : t('selection.select_for_ai')}
                      aria-label={selected() ? t('selection.deselect') : t('selection.select_for_ai')}
                      onClick={(e) => { e.stopPropagation(); selectionStore.toggle(props.panelId ?? '', item); }}
                      style={{
                        width: '18px', height: '18px', "border-radius": '4px',
                        display: 'flex', "align-items": 'center', "justify-content": 'center',
                        background: selected() ? props.color : 'transparent',
                        border: `1px solid ${selected() ? props.color : 'var(--border-subtle)'}`,
                        color: selected() ? '#fff' : 'var(--text-ghost)',
                        cursor: 'pointer', "flex-shrink": '0',
                        transition: 'all 120ms ease',
                      }}
                    >
                      <Show when={selected()} fallback={
                        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="3"/></svg>
                      }>
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="m5 12 5 5L20 7"/></svg>
                      </Show>
                    </button>
                    <Show when={hasBody}>
                      <button
                        data-article-action
                        title={t('panel.open_in_new')}
                        aria-label={t('panel.open_in_new')}
                        onClick={(e) => { e.stopPropagation(); dataStore.spawnDetailPanel(item, props.panelId); }}
                        style={{
                          width: '18px', height: '18px', "border-radius": '4px',
                          display: 'flex', "align-items": 'center', "justify-content": 'center',
                          background: 'transparent',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-ghost)',
                          cursor: 'pointer', "flex-shrink": '0',
                          transition: 'all 120ms ease',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.color = props.color; e.currentTarget.style.borderColor = props.color; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-ghost)'; e.currentTarget.style.borderColor = 'var(--border-subtle)'; }}
                      >
                        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
                      </button>
                    </Show>
                  </div>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

/** Basic markdown to text renderer — strips # headers, keeps paragraphs */
function renderMarkdown(md: string): string {
  if (!md) return '';
  return md
    .replace(/^#{1,6}\s+/gm, '')  // strip header markers
    .replace(/\*\*(.*?)\*\*/g, '$1')  // bold
    .replace(/\*(.*?)\*/g, '$1')  // italic
    .replace(/`(.*?)`/g, '$1')  // inline code
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')  // links → text only
    .trim();
}

/**
 * Find a balanced JSON object starting from `startIdx` (must point at '{').
 * Handles nested braces, strings, and escaped chars. Returns end index
 * (exclusive) or -1 if unbalanced.
 */
function findJsonEnd(s: string, startIdx: number): number {
  if (s[startIdx] !== '{') return -1;
  let depth = 0;
  let inStr = false;
  let escape = false;
  for (let i = startIdx; i < s.length; i++) {
    const c = s[i];
    if (escape) { escape = false; continue; }
    if (c === '\\') { escape = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i + 1; }
  }
  return -1;
}

function parseChartBlock(md: string): { title: string; chart: ChartSpec; insight: string } | null {
  // Scan for a '{' that opens a chart-shaped JSON. Walk each candidate,
  // extract a BALANCED JSON object (regex alone fails on nested arrays like
  // datasets=[{...,"data":[1]}]), then validate shape.
  let searchIdx = 0;
  while (searchIdx < md.length) {
    const openIdx = md.indexOf('{', searchIdx);
    if (openIdx < 0) return null;
    const endIdx = findJsonEnd(md, openIdx);
    if (endIdx < 0) { searchIdx = openIdx + 1; continue; }
    const jsonStr = md.slice(openIdx, endIdx);

    if (!/"type"\s*:\s*"(bar|line|pie|doughnut)"/.test(jsonStr)) {
      searchIdx = endIdx;
      continue;
    }

    let chart: ChartSpec;
    try {
      chart = JSON.parse(jsonStr) as ChartSpec;
    } catch {
      searchIdx = endIdx;
      continue;
    }
    if (!chart.type || !Array.isArray(chart.labels) || !Array.isArray(chart.datasets)) {
      searchIdx = endIdx;
      continue;
    }

    const before = md.slice(0, openIdx).replace(/```\w*\s*$/, '').replace(/`+\s*$/, '').trim();
    const after = md.slice(endIdx).replace(/^`+/, '').replace(/^```\s*/, '').trim();
    const title = before.split('\n').pop()?.trim() || t('chart.untitled');
    const insight = after.split('\n').find(l => l.trim().length > 10)?.trim() || '';

    return { title, chart, insight };
  }
  return null;
}

interface ChartSpec {
  type: 'bar' | 'line' | 'pie' | 'doughnut';
  labels: string[];
  datasets: {
    label: string;
    data: number[];
    /** Optional per-bar/per-slice colors. Hex strings or CSS names. */
    colors?: string[];
    /** Optional single color (used by line chart for stroke). */
    color?: string;
  }[];
}

/**
 * Pick the color for index `i` in a chart. Priority:
 *   dataset.colors[i] > dataset.color > CHART_COLORS[i]
 */
function pickColor(ds: ChartSpec['datasets'][number] | undefined, i: number): string {
  if (ds?.colors?.[i]) return ds.colors[i];
  if (ds?.color) return ds.color;
  return CHART_COLORS[i % CHART_COLORS.length];
}

const CHART_COLORS = ['#FFB84D', '#00C9DB', '#FF7A3D', '#a855f7', '#22c55e', '#3b82f6', '#ec4899', '#f97316'];

type ChartKind = 'bar' | 'line' | 'pie' | 'doughnut';

const ChartView: Component<{ parsed: { title: string; chart: ChartSpec; insight: string }; color: string; panelId: string }> = (props) => {
  const [spec, setSpec] = createSignal<ChartSpec>(props.parsed.chart);
  const [title, setTitle] = createSignal(props.parsed.title);
  const [insight, setInsight] = createSignal(props.parsed.insight);
  const [chartType, setChartType] = createSignal<ChartKind>(props.parsed.chart.type);
  const [chatOpen, setChatOpen] = createSignal(false);
  const [chatInput, setChatInput] = createSignal('');
  const [chatHistory, setChatHistory] = createSignal<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const [sending, setSending] = createSignal(false);
  const [exportOpen, setExportOpen] = createSignal(false);
  let chartContainerRef!: HTMLDivElement;

  // Hydrate chat history from persisted synthesis if available
  onMount(() => {
    const panel = dataStore.panels.find(p => p.id === props.panelId);
    const persistedChat = (panel?.synthesis as any)?.chatHistory;
    if (Array.isArray(persistedChat) && persistedChat.length > 0) {
      setChatHistory(persistedChat);
    }
  });

  /**
   * Persist the current chart state back into the panel's synthesis.markdown
   * so it survives page reloads (the persist layer auto-saves panels).
   * Format: "Title\n\n<json>\n\nInsight" — matches parseChartBlock().
   */
  function persistToPanel() {
    const s = { ...spec(), type: chartType() };
    const md = `${title()}\n\n${JSON.stringify(s)}\n\n${insight()}`;
    dataStore.updateSynthesis(props.panelId, {
      markdown: md,
      // stash chat history on the synthesis object so it restores too
      chatHistory: chatHistory(),
    } as any);
  }

  // Auto-persist whenever any chart state changes
  createEffect(() => {
    // Track dependencies
    spec(); title(); insight(); chartType(); chatHistory();
    persistToPanel();
  });

  const specOverride = () => ({ ...spec(), type: chartType() });

  // ── Chat: modify chart via natural language ────────────────────────
  async function sendChat(includeSelection: boolean) {
    const prompt = chatInput().trim();
    if (!prompt && !includeSelection) return;
    if (sending()) return;
    setSending(true);

    const effectivePrompt = prompt || t('chart.prompt.add_selected');
    setChatHistory(h => [...h, { role: 'user', content: includeSelection ? `${effectivePrompt} (+${selectionStore.count} selected)` : effectivePrompt }]);
    setChatInput('');

    const gw = (import.meta as any).env.VITE_GATEWAY_URL ||
      (import.meta.env.DEV ? 'http://localhost:4030' : 'https://astral-gateway.perseusoft.tech');

    const newItems = includeSelection ? selectionStore.items.map(s => {
      const d = s.item.data as any;
      const title = d.title ?? d.label ?? d.headline ?? t('common.untitled');
      const body = (d.body_md ?? d.body_markdown ?? d.body ?? d.content ?? d.summary ?? d.description ?? '').slice(0, 5000);
      return { id: s.item.id, title, body, source: s.item.serviceId };
    }) : undefined;

    try {
      const res = await gatewayFetch(`${gw}/v1/agent/chart-modify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_spec: specOverride(),
          current_title: title(),
          current_insight: insight(),
          prompt: effectivePrompt,
          new_items: newItems,
        }),
      });
      const refusal = await gatewayRefusalMessage(res);
      if (refusal) {
        setChatHistory(h => [...h, { role: 'assistant', content: t('chart.failed', { detail: refusal }) }]);
        return;
      }
      const json = await res.json();
      if (!json.success || !json.data) {
        setChatHistory(h => [...h, { role: 'assistant', content: t('chart.failed', { detail: json.error ?? t('common.unknown_error') }) }]);
        return;
      }
      const { response, modified, type, labels, datasets, title: newTitle, insight: newInsight, needs_search } = json.data;

      // If the LLM still asked for a search after the gateway already did one,
      // surface a helpful message instead of silently leaving the chat empty.
      if (needs_search && !response && !modified) {
        setChatHistory(h => [...h, {
          role: 'assistant',
          content: t('chart.not_enough_data', { query: String(needs_search) }),
        }]);
        return;
      }

      // Only update the chart if the LLM flagged it as modified
      if (modified && type && labels && datasets) {
        setSpec({ type, labels, datasets });
        setChartType(type);
        if (newTitle) setTitle(newTitle);
        if (newInsight) setInsight(newInsight);
      }

      // Always show the conversational response in chat history
      const msg = response ?? (modified
        ? t('chart.updated')
        : needs_search ? t('chart.got_it_searched', { query: String(needs_search) }) : t('chart.got_it'));
      setChatHistory(h => [...h, { role: 'assistant', content: msg.trim() }]);
      if (includeSelection) selectionStore.clear();
    } catch (e: any) {
      setChatHistory(h => [...h, { role: 'assistant', content: t('error.prefixed', { detail: e.message ?? String(e) }) }]);
    } finally {
      setSending(false);
    }
  }

  // ── Export helpers ─────────────────────────────────────────────────
  function download(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
  }
  function exportJson() {
    download(`chart-${Date.now()}.json`, JSON.stringify({ title: title(), insight: insight(), ...specOverride() }, null, 2), 'application/json');
    setExportOpen(false);
  }
  function exportCsv() {
    const s = specOverride();
    const header = [t('chart.csv_label_column'), ...s.datasets.map(d => d.label)].join(',');
    const rows = s.labels.map((l, i) => [l, ...s.datasets.map(d => d.data[i] ?? '')].join(','));
    download(`chart-${Date.now()}.csv`, [header, ...rows].join('\n'), 'text/csv');
    setExportOpen(false);
  }
  function exportSvg() {
    const svg = chartContainerRef?.querySelector('svg');
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    download(`chart-${Date.now()}.svg`, new XMLSerializer().serializeToString(clone), 'image/svg+xml');
    setExportOpen(false);
  }
  async function exportPng() {
    const svg = chartContainerRef?.querySelector('svg');
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // Ensure width/height are set explicitly so the rasterizer knows the size
    const vbW = svg.viewBox.baseVal.width || svg.clientWidth || 400;
    const vbH = svg.viewBox.baseVal.height || svg.clientHeight || 300;
    clone.setAttribute('width', String(vbW));
    clone.setAttribute('height', String(vbH));
    const svgStr = new XMLSerializer().serializeToString(clone);
    // Use a data: URL — blob: URLs are blocked by strict CSP (img-src)
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgStr)}`;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    try {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('SVG-to-image load failed'));
        img.src = dataUrl;
      });
    } catch (e) {
      console.error('[chart] PNG export failed:', e);
      setExportOpen(false);
      return;
    }
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = vbW * scale; canvas.height = vbH * scale;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0a0a14'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = png; a.download = `chart-${Date.now()}.png`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
    }
    setExportOpen(false);
  }

  const TypeBtn: Component<{ kind: ChartKind; icon: string; title: string }> = (btn) => (
    <button
      onClick={() => setChartType(btn.kind)}
      title={btn.title}
      aria-label={btn.title}
      style={{
        display: 'flex', 'align-items': 'center', 'justify-content': 'center',
        width: '26px', height: '26px', border: 'none', 'border-radius': '5px',
        background: chartType() === btn.kind ? `${props.color}25` : 'transparent',
        color: chartType() === btn.kind ? props.color : 'var(--text-muted)',
        cursor: 'pointer', transition: 'all 150ms ease',
      }}
      onMouseEnter={(e) => { if (chartType() !== btn.kind) e.currentTarget.style.background = 'var(--surface-2)'; }}
      onMouseLeave={(e) => { if (chartType() !== btn.kind) e.currentTarget.style.background = 'transparent'; }}
    >
      <span innerHTML={btn.icon} />
    </button>
  );

  const ICONS = {
    bar: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="12" width="4" height="9" rx="1"/><rect x="10" y="7" width="4" height="14" rx="1"/><rect x="17" y="3" width="4" height="18" rx="1"/></svg>',
    line: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 17 9 11 13 15 21 7"/><polyline points="14 7 21 7 21 14"/></svg>',
    pie: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.21 15.89A10 10 0 118 2.83"/><path d="M22 12A10 10 0 0012 2v10z"/></svg>',
    doughnut: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/></svg>',
  };

  return (
    <div>
      {/* Header: title + type switcher + export */}
      <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '10px', 'margin-bottom': '14px', 'flex-wrap': 'wrap' }}>
        <div style={{ 'font-size': '15px', 'font-weight': '600', color: 'var(--text-primary)', flex: '1', 'min-width': '100px' }}>
          {title()}
        </div>
        <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
          <div style={{
            display: 'flex', gap: '2px', padding: '2px',
            background: 'var(--surface-1)', 'border-radius': '7px',
            border: '1px solid var(--border-subtle)',
          }}>
            <TypeBtn kind="bar" icon={ICONS.bar} title={t('chart.type.bar')} />
            <TypeBtn kind="line" icon={ICONS.line} title={t('chart.type.line')} />
            <TypeBtn kind="pie" icon={ICONS.pie} title={t('chart.type.pie')} />
            <TypeBtn kind="doughnut" icon={ICONS.doughnut} title={t('chart.type.doughnut')} />
          </div>

          {/* Export dropdown */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setExportOpen(v => !v)}
              title={t('chart.export')}
              aria-label={t('chart.export')}
              style={{
                display: 'flex', 'align-items': 'center', 'justify-content': 'center',
                width: '28px', height: '30px', border: '1px solid var(--border-subtle)',
                'border-radius': '7px', background: 'var(--surface-1)',
                color: 'var(--text-secondary)', cursor: 'pointer',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>
              </svg>
            </button>
            <Show when={exportOpen()}>
              <div style={{
                position: 'absolute', top: '36px', right: '0',
                background: 'var(--surface-2)', border: '1px solid var(--border-default)',
                'border-radius': '8px', 'min-width': '140px',
                'box-shadow': '0 8px 24px rgba(0,0,0,0.35)',
                'z-index': '100', padding: '4px',
              }}>
                {[
                  { label: 'PNG', fn: exportPng },
                  { label: 'SVG', fn: exportSvg },
                  { label: 'JSON', fn: exportJson },
                  { label: 'CSV', fn: exportCsv },
                ].map(o => (
                  <button
                    onClick={o.fn}
                    title={t('chart.export_as', { format: o.label })}
                    style={{
                      display: 'block', width: '100%', 'text-align': 'left',
                      padding: '7px 10px', border: 'none', background: 'transparent',
                      color: 'var(--text-primary)', cursor: 'pointer',
                      'font-size': 'var(--font-small)', 'border-radius': '5px',
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--border-subtle)'; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                  >
                    {t('chart.export_as', { format: o.label })}
                  </button>
                ))}
              </div>
            </Show>
          </div>
        </div>
      </div>

      {/* Chart — each inner component watches spec/type for changes and
          replays its entry animation via createEffect. */}
      <div ref={chartContainerRef} style={{ 'min-height': '180px', position: 'relative' }}>
        <Show when={chartType() === 'bar'}>
          <SvgBarChart spec={specOverride()} color={props.color} />
        </Show>
        <Show when={chartType() === 'line'}>
          <SvgLineChart spec={specOverride()} color={props.color} />
        </Show>
        <Show when={chartType() === 'pie' || chartType() === 'doughnut'}>
          <SvgPieChart spec={specOverride()} color={props.color} />
        </Show>
      </div>

      {/* Insight */}
      <Show when={insight()}>
        <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', 'margin-top': '16px', 'line-height': '1.6' }}>
          {insight()}
        </div>
      </Show>

      {/* Chat toggle + history */}
      <div style={{ 'margin-top': '20px', 'border-top': '1px solid var(--border-subtle)', 'padding-top': '12px' }}>
        <Show when={chatHistory().length > 0 || sending()}>
          <div style={{
            display: 'flex', 'flex-direction': 'column', gap: '6px',
            'margin-bottom': '10px', 'max-height': '180px', overflow: 'auto',
          }}>
            <For each={chatHistory()}>{(msg) => (
              <div
                class="animate-fade-up"
                style={{
                  padding: '6px 10px', 'border-radius': '10px',
                  'font-size': 'var(--font-caption)', 'line-height': '1.5',
                  'align-self': msg.role === 'user' ? 'flex-end' : 'flex-start',
                  'max-width': '85%',
                  background: msg.role === 'user' ? `${props.color}25` : 'var(--surface-1)',
                  color: msg.role === 'user' ? props.color : 'var(--text-secondary)',
                }}>
                {msg.content}
              </div>
            )}</For>

            {/* AI typing indicator */}
            <Show when={sending()}>
              <div
                class="animate-fade-up"
                style={{
                  padding: '8px 12px', 'border-radius': '10px',
                  'align-self': 'flex-start',
                  background: 'var(--surface-1)',
                  display: 'flex', 'align-items': 'center', gap: '8px',
                }}
              >
                <div style={{ display: 'flex', gap: '3px' }}>
                  <span style={{
                    width: '5px', height: '5px', 'border-radius': '50%', background: props.color,
                    animation: 'pulse 1.1s ease-in-out infinite', 'animation-delay': '0s',
                  }} />
                  <span style={{
                    width: '5px', height: '5px', 'border-radius': '50%', background: props.color,
                    animation: 'pulse 1.1s ease-in-out infinite', 'animation-delay': '0.18s',
                  }} />
                  <span style={{
                    width: '5px', height: '5px', 'border-radius': '50%', background: props.color,
                    animation: 'pulse 1.1s ease-in-out infinite', 'animation-delay': '0.36s',
                  }} />
                </div>
                <span style={{ 'font-size': '10px', color: 'var(--text-muted)', 'font-style': 'italic' }}>
                  {t('chart.thinking')}
                </span>
              </div>
            </Show>
          </div>
        </Show>

        {/* Chat input row */}
        <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
          <input
            value={chatInput()}
            onInput={(e) => setChatInput(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(false); } }}
            placeholder={sending() ? t('chart.updating') : t('chart.chat_placeholder')}
            disabled={sending()}
            style={{
              flex: '1', padding: '8px 12px', 'border-radius': '8px',
              border: '1px solid var(--border-default)',
              background: 'var(--surface-1)', color: 'var(--text-primary)',
              'font-size': 'var(--font-small)', outline: 'none',
            }}
          />
          <Show when={selectionStore.count > 0}>
            <button
              onClick={() => sendChat(true)}
              title={t('chart.add_selected', { count: String(selectionStore.count) })}
              aria-label={t('chart.add_selected', { count: String(selectionStore.count) })}
              disabled={sending()}
              style={{
                padding: '8px 10px', 'border-radius': '8px', border: 'none',
                background: `${props.color}25`, color: props.color,
                cursor: sending() ? 'wait' : 'pointer', 'font-size': 'var(--font-caption)', 'font-weight': '600',
                'flex-shrink': '0', display: 'flex', 'align-items': 'center', gap: '4px',
              }}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                <path d="M12 5v14M5 12h14"/>
              </svg>
              {t('chart.add_n', { count: String(selectionStore.count) })}
            </button>
          </Show>
          <button
            onClick={() => sendChat(false)}
            disabled={sending() || !chatInput().trim()}
            title={t('chart.send_tip')}
            style={{
              padding: '8px 12px', 'border-radius': '8px', border: 'none',
              background: props.color, color: '#fff',
              cursor: sending() || !chatInput().trim() ? 'not-allowed' : 'pointer',
              'font-size': 'var(--font-caption)', 'font-weight': '600',
              opacity: sending() || !chatInput().trim() ? '0.4' : '1',
            }}
          >
            {t('common.send')}
          </button>
        </div>
      </div>
    </div>
  );
};

/** Format a number compactly for axis/label display. */
function fmtCompact(v: number): string {
  if (!isFinite(v)) return '';
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  if (Number.isInteger(v)) return String(v);
  return v.toFixed(abs < 10 ? 2 : 1);
}

/** Nice round step for a scale range (1/2/5 × 10^n). */
function niceStep(range: number, maxTicks = 5): number {
  if (range <= 0) return 1;
  const rough = range / maxTicks;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / pow;
  const nice = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return nice * pow;
}

const SvgBarChart: Component<{ spec: ChartSpec; color: string }> = (props) => {
  const [mounted, setMounted] = createSignal(false);
  const [hover, setHover] = createSignal<{ label: string; series: string; value: number; color: string; x: number; y: number } | null>(null);

  createEffect(() => {
    JSON.stringify(props.spec);
    setMounted(false);
    requestAnimationFrame(() => requestAnimationFrame(() => setMounted(true)));
  });

  const datasets = () => props.spec.datasets;
  const labels = () => props.spec.labels;
  const isMulti = () => datasets().length > 1;
  const allValues = () => datasets().flatMap(d => d.data);
  const maxVal = () => Math.max(...allValues(), 1);

  // Build Y-axis ticks
  const ticks = () => {
    const step = niceStep(maxVal(), 5);
    const arr: number[] = [];
    for (let v = 0; v <= maxVal() * 1.05; v += step) arr.push(v);
    return arr;
  };

  const axisMax = () => Math.max(...ticks(), maxVal());

  const seriesColor = (seriesIdx: number, itemIdx: number) => {
    if (isMulti()) {
      return datasets()[seriesIdx]?.colors?.[itemIdx] ?? datasets()[seriesIdx]?.color ?? CHART_COLORS[seriesIdx % CHART_COLORS.length];
    }
    return pickColor(datasets()[0], itemIdx);
  };

  const CHART_H = 180;
  const PAD_L = 32;

  return (
    <div style={{ padding: '8px 0', position: 'relative' }}>
      <div style={{ display: 'flex', height: `${CHART_H}px`, padding: '0 8px' }}>
        {/* Y-axis */}
        <div style={{
          width: `${PAD_L}px`, position: 'relative', 'flex-shrink': '0',
          'border-right': '1px solid var(--border-subtle)',
        }}>
          <For each={ticks()}>{(v) => {
            const topPct = 100 - (v / axisMax()) * 100;
            return (
              <>
                <span style={{
                  position: 'absolute', right: '6px', top: `${topPct}%`,
                  transform: 'translateY(-50%)',
                  'font-size': '9px', color: 'var(--text-muted)',
                  'font-variant-numeric': 'tabular-nums',
                }}>{fmtCompact(v)}</span>
              </>
            );
          }}</For>
        </div>

        {/* Bars area with gridlines */}
        <div style={{ flex: '1', position: 'relative', display: 'flex', 'align-items': 'flex-end', gap: '8px', padding: '0 4px' }}>
          {/* Gridlines */}
          <For each={ticks()}>{(v) => {
            if (v === 0) return null;
            const topPct = 100 - (v / axisMax()) * 100;
            return (
              <div style={{
                position: 'absolute', left: '0', right: '0', top: `${topPct}%`,
                height: '1px', background: 'var(--border-subtle)', opacity: '0.4',
                'pointer-events': 'none',
              }} />
            );
          }}</For>

          {/* Groups */}
          {labels().map((label, labelIdx) => (
            <div style={{
              display: 'flex', 'align-items': 'flex-end', 'justify-content': 'center',
              gap: '2px', flex: '1', height: '100%', position: 'relative',
            }}>
              {datasets().map((ds, seriesIdx) => {
                const v = ds.data[labelIdx] ?? 0;
                const heightPct = (v / axisMax()) * 100;
                const c = seriesColor(seriesIdx, labelIdx);
                const delay = (labelIdx * datasets().length + seriesIdx) * 50;
                return (
                  <div
                    style={{
                      display: 'flex', 'flex-direction': 'column', 'align-items': 'center',
                      height: '100%', 'justify-content': 'flex-end', 'min-width': '0', flex: '1',
                      position: 'relative', cursor: 'pointer',
                    }}
                    onMouseEnter={(e) => {
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      const parent = (e.currentTarget.closest('[data-bar-chart-root]') as HTMLElement)?.getBoundingClientRect();
                      if (!parent) return;
                      setHover({
                        label, series: ds.label, value: v, color: c,
                        x: rect.left + rect.width / 2 - parent.left,
                        y: rect.top - parent.top - 8,
                      });
                    }}
                    onMouseLeave={() => setHover(null)}
                  >
                    {/* Value label on top of bar */}
                    <span style={{
                      'font-size': isMulti() ? '8px' : '9px',
                      color: c, 'font-weight': '600',
                      'margin-bottom': '3px',
                      'font-variant-numeric': 'tabular-nums',
                      opacity: mounted() ? (isMulti() ? '0.75' : '1') : '0',
                      transition: `opacity 400ms ease ${delay + 300}ms`,
                      'white-space': 'nowrap',
                      'pointer-events': 'none',
                    }}>
                      {fmtCompact(v)}
                    </span>
                    <div style={{
                      width: '80%', 'max-width': '40px',
                      height: `${mounted() ? heightPct : 0}%`,
                      background: `linear-gradient(180deg, ${c}, ${c}cc)`,
                      'border-radius': '3px 3px 0 0',
                      transition: `height 800ms cubic-bezier(0.34, 1.26, 0.64, 1) ${delay}ms`,
                      'box-shadow': mounted() ? `0 2px 6px ${c}40` : 'none',
                    }} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* X-axis labels */}
      <div style={{ display: 'flex', gap: '8px', padding: `6px 8px 0 ${PAD_L + 12}px` }}>
        {labels().map((l) => (
          <div style={{ flex: '1', 'text-align': 'center', 'font-size': '9px', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {l}
          </div>
        ))}
      </div>

      {/* Multi-series legend */}
      <Show when={isMulti()}>
        <div style={{
          display: 'flex', 'flex-wrap': 'wrap', 'justify-content': 'center', gap: '10px',
          'margin-top': '10px', padding: '0 8px',
        }}>
          <For each={datasets()}>{(ds, i) => (
            <div style={{
              display: 'flex', 'align-items': 'center', gap: '5px',
              opacity: mounted() ? '1' : '0',
              transition: `opacity 400ms ease ${i() * 60 + 800}ms`,
            }}>
              <div style={{
                width: '10px', height: '10px', 'border-radius': '2px',
                background: ds.color ?? CHART_COLORS[i() % CHART_COLORS.length],
              }} />
              <span style={{ 'font-size': '10px', color: 'var(--text-secondary)' }}>{ds.label}</span>
            </div>
          )}</For>
        </div>
      </Show>

      <Show when={!isMulti() && datasets()[0]?.label}>
        <div style={{ 'text-align': 'center', 'font-size': '9px', color: 'var(--text-ghost)', 'margin-top': '8px' }}>
          {datasets()[0].label}
        </div>
      </Show>

      {/* Hover tooltip */}
      <div data-bar-chart-root style={{ position: 'absolute', inset: '0', 'pointer-events': 'none' }}>
        <Show when={hover()}>
          <div style={{
            position: 'absolute',
            left: `${hover()!.x}px`, top: `${Math.max(4, hover()!.y - 40)}px`,
            transform: 'translateX(-50%)',
            background: 'var(--surface-2)',
            border: `1px solid ${hover()!.color}66`,
            'border-radius': '8px', padding: '5px 9px',
            'box-shadow': '0 4px 12px rgba(0,0,0,0.4)',
            'font-size': '10px', 'white-space': 'nowrap',
            'pointer-events': 'none',
            'z-index': '10',
          }}>
            <div style={{ color: 'var(--text-muted)', 'font-size': '9px' }}>{hover()!.label}</div>
            <div style={{ display: 'flex', 'align-items': 'center', gap: '5px' }}>
              <span style={{ width: '7px', height: '7px', 'border-radius': '2px', background: hover()!.color }} />
              <span style={{ color: 'var(--text-primary)', 'font-weight': '600' }}>{hover()!.series}:</span>
              <span style={{ color: hover()!.color, 'font-weight': '700', 'font-variant-numeric': 'tabular-nums' }}>
                {fmtCompact(hover()!.value)}
              </span>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
};

const SvgLineChart: Component<{ spec: ChartSpec; color: string }> = (props) => {
  const [mounted, setMounted] = createSignal(false);
  const [pathLens, setPathLens] = createSignal<number[]>([]);

  createEffect(() => {
    JSON.stringify(props.spec);
    setMounted(false);
    setPathLens([]);
    requestAnimationFrame(() => requestAnimationFrame(() => setMounted(true)));
  });

  const datasets = () => props.spec.datasets;
  const labels = () => props.spec.labels;

  // Global min/max across ALL datasets so scales align
  const allValues = () => datasets().flatMap(d => d.data);
  const maxVal = () => Math.max(...allValues(), 1);
  const minVal = () => Math.min(...allValues(), 0);

  const W = 360, H = 160, PAD_L = 24, PAD_R = 12, PAD_T = 12, PAD_B = 24;

  const seriesColor = (i: number) => datasets()[i]?.color ?? CHART_COLORS[i % CHART_COLORS.length];

  const pointsFor = (data: number[]) => {
    const n = data.length;
    if (n === 0) return [];
    const range = maxVal() - minVal() || 1;
    return data.map((v, i) => ({
      x: PAD_L + (i / Math.max(n - 1, 1)) * (W - PAD_L - PAD_R),
      y: PAD_T + (1 - (v - minVal()) / range) * (H - PAD_T - PAD_B),
      v,
    }));
  };

  const pathDFor = (data: number[]) =>
    pointsFor(data).map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  const areaDFor = (data: number[]) => {
    const pts = pointsFor(data);
    if (pts.length === 0) return '';
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    return `${line} L${pts[pts.length - 1].x},${H - PAD_B} L${pts[0].x},${H - PAD_B} Z`;
  };

  const setPathRef = (idx: number) => (el: SVGPathElement) => {
    if (el) requestAnimationFrame(() => {
      const l = el.getTotalLength();
      setPathLens(prev => { const next = [...prev]; next[idx] = l; return next; });
    });
  };

  const singleSeries = () => datasets().length === 1;

  return (
    <div style={{ padding: '8px 8px 16px' }}>
      <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <For each={datasets()}>{(_, i) => (
            <linearGradient id={`line-grad-${i()}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color={seriesColor(i())} stop-opacity={singleSeries() ? '0.4' : '0.18'} />
              <stop offset="100%" stop-color={seriesColor(i())} stop-opacity="0" />
            </linearGradient>
          )}</For>
        </defs>

        {/* Area fills — only for single series to avoid visual mess */}
        <Show when={singleSeries()}>
          <path
            d={areaDFor(datasets()[0].data)}
            fill={`url(#line-grad-0)`}
            opacity={mounted() ? '1' : '0'}
            style={{ transition: 'opacity 600ms ease 400ms' }}
          />
        </Show>

        {/* Lines */}
        <For each={datasets()}>{(ds, i) => {
          const color = seriesColor(i());
          const len = () => pathLens()[i()] ?? 0;
          return (
            <>
              <path
                ref={setPathRef(i())}
                d={pathDFor(ds.data)}
                fill="none"
                stroke={color}
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-dasharray={String(len())}
                stroke-dashoffset={String(mounted() ? 0 : len())}
                style={{ transition: `stroke-dashoffset 1000ms cubic-bezier(0.65, 0, 0.35, 1) ${i() * 200}ms` }}
              />
              {pointsFor(ds.data).map((p, j) => (
                <circle
                  cx={p.x} cy={p.y} r={mounted() ? 3 : 0}
                  fill={color}
                  stroke="var(--bg, #0a0a14)"
                  stroke-width="1.5"
                  style={{ transition: `r 300ms ease ${j * 60 + 800 + i() * 200}ms` }}
                />
              ))}
            </>
          );
        }}</For>
      </svg>

      {/* X-axis labels */}
      <div style={{ display: 'flex', gap: '4px', padding: '4px 8px 0', 'margin-left': `${PAD_L}px`, 'margin-right': `${PAD_R}px` }}>
        {labels().map((l) => (
          <div style={{ flex: '1', 'text-align': 'center', 'font-size': '8px', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
            {l}
          </div>
        ))}
      </div>

      {/* Multi-series legend */}
      <Show when={!singleSeries()}>
        <div style={{
          display: 'flex', 'flex-wrap': 'wrap', 'justify-content': 'center', gap: '10px',
          'margin-top': '10px', padding: '0 8px',
        }}>
          <For each={datasets()}>{(ds, i) => (
            <div style={{
              display: 'flex', 'align-items': 'center', gap: '5px',
              opacity: mounted() ? '1' : '0',
              transition: `opacity 400ms ease ${i() * 60 + 1200}ms`,
            }}>
              <div style={{ width: '10px', height: '2px', background: seriesColor(i()), 'border-radius': '1px' }} />
              <span style={{ 'font-size': '10px', color: 'var(--text-secondary)' }}>{ds.label}</span>
            </div>
          )}</For>
        </div>
      </Show>

      {/* Single-series label */}
      <Show when={singleSeries() && datasets()[0]?.label}>
        <div style={{ 'text-align': 'center', 'font-size': '9px', color: 'var(--text-ghost)', 'margin-top': '8px' }}>
          {datasets()[0].label}
        </div>
      </Show>
    </div>
  );
};

const SvgPieChart: Component<{ spec: ChartSpec; color: string }> = (props) => {
  const [mounted, setMounted] = createSignal(false);
  createEffect(() => {
    JSON.stringify(props.spec);
    setMounted(false);
    requestAnimationFrame(() => requestAnimationFrame(() => setMounted(true)));
  });

  const data = () => props.spec.datasets[0]?.data ?? [];
  const labels = () => props.spec.labels;
  const total = () => data().reduce((a, b) => a + b, 0) || 1;
  const isDoughnut = () => props.spec.type === 'doughnut';

  const slices = () => {
    let cumulative = 0;
    return data().map((v, i) => {
      const start = cumulative;
      cumulative += (v / total()) * 360;
      return { value: v, start, end: cumulative, color: pickColor(props.spec.datasets[0], i), label: labels()[i] ?? '' };
    });
  };

  const describeArc = (startAngle: number, endAngle: number, outerR: number, innerR: number) => {
    const cx = 80, cy = 80;
    const s = (startAngle - 90) * Math.PI / 180;
    const e = (endAngle - 90) * Math.PI / 180;
    const largeArc = endAngle - startAngle > 180 ? 1 : 0;
    if (innerR === 0) {
      return `M${cx},${cy} L${cx + outerR * Math.cos(s)},${cy + outerR * Math.sin(s)} A${outerR},${outerR} 0 ${largeArc} 1 ${cx + outerR * Math.cos(e)},${cy + outerR * Math.sin(e)} Z`;
    }
    return `M${cx + outerR * Math.cos(s)},${cy + outerR * Math.sin(s)} A${outerR},${outerR} 0 ${largeArc} 1 ${cx + outerR * Math.cos(e)},${cy + outerR * Math.sin(e)} L${cx + innerR * Math.cos(e)},${cy + innerR * Math.sin(e)} A${innerR},${innerR} 0 ${largeArc} 0 ${cx + innerR * Math.cos(s)},${cy + innerR * Math.sin(s)} Z`;
  };

  return (
    <div style={{ display: 'flex', 'align-items': 'center', gap: '16px', padding: '8px' }}>
      <svg width="160" height="160" viewBox="0 0 160 160" style={{
        transform: mounted() ? 'scale(1) rotate(0deg)' : 'scale(0.6) rotate(-180deg)',
        transition: 'transform 800ms cubic-bezier(0.34, 1.26, 0.64, 1)',
        opacity: mounted() ? '1' : '0',
      }}>
        {slices().map((sl, i) => (
          <path
            d={describeArc(sl.start, Math.min(sl.end, sl.start + 359.9), 70, isDoughnut() ? 35 : 0)}
            fill={sl.color}
            opacity={mounted() ? '0.9' : '0'}
            style={{ transition: `opacity 400ms ease ${i * 80 + 300}ms` }}
          />
        ))}
      </svg>
      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
        {slices().map((sl, i) => (
          <div style={{
            display: 'flex', 'align-items': 'center', gap: '6px',
            opacity: mounted() ? '1' : '0',
            transform: mounted() ? 'translateX(0)' : 'translateX(-8px)',
            transition: `all 400ms ease ${i * 60 + 500}ms`,
          }}>
            <div style={{ width: '8px', height: '8px', 'border-radius': '2px', background: sl.color, 'flex-shrink': '0' }} />
            <span style={{ 'font-size': '10px', color: 'var(--text-secondary)' }}>
              {sl.label} ({Math.round(sl.value / total() * 100)}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

// ============ GENERIC LAYOUT ============
const GenericLayout: Component<{ items: DataItem[]; color: string }> = (props) => (
  <div style={{ padding: '8px' }}>
    <For each={props.items}>{(item) => (
      <div style={{ padding: '6px 8px', "border-bottom": '1px solid var(--border-subtle)' }}>
        <div style={{ "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>{s(item.data.title) || s(item.data.name) || s(item.data.label) || t('common.item')}</div>
        <Show when={s(item.data.description) || s(item.data.body)}><div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '2px', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{s(item.data.description) || s(item.data.body)}</div></Show>
      </div>
    )}</For>
  </div>
);

// ============ NAV BUTTON ============
const NavBtn: Component<{ onClick: () => void; disabled: boolean; children: any }> = (props) => (
  <button onClick={props.onClick} disabled={props.disabled} style={{
    width: '26px', height: '26px', "border-radius": '50%', display: 'flex', "align-items": 'center', "justify-content": 'center',
    background: props.disabled ? 'transparent' : 'var(--surface-2)', border: 'none',
    cursor: props.disabled ? 'default' : 'pointer', color: props.disabled ? 'var(--text-ghost)' : 'var(--text-secondary)',
    "font-size": 'var(--font-small)', opacity: props.disabled ? '0.3' : '1',
  }}>{props.children}</button>
);

// ============ HELPERS ============
function s(v: unknown): string { return typeof v === 'string' && v.length > 0 ? v : ''; }
function numVal(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v !== null) { const o = v as Record<string, unknown>; return Number(o.value ?? o.amount ?? 0) || 0; }
  return Number(v) || 0;
}
function fmtDuration(secs: number): string {
  const m = Math.floor(secs / 60); const s = secs % 60;
  return m >= 60 ? `${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`;
}

export default FloatingPanel;
