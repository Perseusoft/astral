import { type Component, Show, Suspense, lazy, onMount, onCleanup, createEffect, createSignal, on } from 'solid-js';
import { t } from '../../i18n';
import { browserStore, browserOverlays } from '../../store/browser';
import { isDetached } from '../../store/tabwin-state';
import { draggingPanelId, isPanelExiting, panelDropTargetId, resizingPanelId } from '../../store/selection';
import { dataStore } from '../../store/data';
import { nativeOcclusion } from '../../store/native-occlusion';
import { nativeLayers } from '../../store/native-layers';
import { occlusionLog, occluderKind, type HideReason } from '../../store/occlusion-log';
import { type TabProfile } from '../../lib/commands';
import { followPanelMotion, isPanelTransformAnimating, panelFrameOf, type PanelMotion } from '../../lib/panel-motion';
import { DevtoolsButton } from '../dev/DevtoolsButton';
import { OpenApiOffer } from '../dev/OpenApiOffer';
import { drawerHeight, forgetTab, isDrawerOpen } from '../../store/devtools-activity';
import { BookmarkStar } from '../bookmarks/BookmarkStar';
import { ZoomDial } from './ZoomDial';
import { AdblockShield } from './AdblockShield';
import { FindStrip } from './FindStrip';
import { FindRail, FIND_RAIL_WIDTH } from './FindRail';
import { forgetTabFind, isFindOpen } from '../../store/browser-find';
import { adoptZoomFocus, forgetTabZoom } from '../../store/browser-zoom';
import { ReaderButton, ReaderView } from './ReaderView';
import { isReaderCandidateUrl, readerDetect, readerExtract, readerShowsImages, type ReaderArticle } from '../../lib/reader';
import { listen } from '@tauri-apps/api/event';
import { PasswordsKey } from '../passwords/PasswordsKey';
import { PasswordOfferBanner } from '../passwords/PasswordOfferBanner';
import { PasswordCopyBanner } from '../passwords/PasswordCopyBanner';
import { PasswordSuggest } from '../passwords/PasswordSuggest';
import { searchUrlFor } from '../../store/search-engine';
import { SearchSuggestList, createSearchSuggest } from './SearchSuggest';
import { noteTypedAddress } from '../../lib/history-suggest';
import { PrivateIcon } from '../../lib/icons';
import { dismissPrivateHint, isPrivateProfile, privateHintDismissed } from '../../lib/private-browsing';
import { activeTabOf } from '../../lib/browser-tabs';

// The drawer (Network, Console, Performance) loads when first opened.
const DevtoolsDrawer = lazy(() => import('../dev/DevtoolsDrawer'));

interface Props {
  /** The tab this body draws: its webview's id. A one-tab panel's id. */
  panelId: string;
  /**
   * The canvas panel the tab is in (#214), for stacking, drag and exit checks.
   * Defaults to `panelId`, which is right for a panel that never had a second tab.
   */
  hostId?: string;
  /**
   * Another tab of the panel is shown (#214): this one's webview is parked
   * off-screen, alive (state, scroll and logins kept), and its chrome is not drawn.
   */
  inactive?: boolean;
  initialUrl: string;
  minimized: boolean;
  /**
   * Draws a "+" (new tab) in the toolbar, for a panel with one tab: with more,
   * the tab strip above has its own (#214).
   */
  onNewTab?: () => void;
  /** FloatingPanel resize start handler — passed down so we can render our own
   * resize grip on top of the placeholder area. The native FloatingPanel grips
   * sit underneath the OS-level webview and become unclickable. */
  onResizeStart: (e: MouseEvent) => void;
  /**
   * The data store the webview is created on (`FloatingPanel.browserProfile`).
   * Read once, when the webview is first created: a profile cannot change for
   * a live tab.
   */
  profile?: TabProfile;
}

/**
 * BrowserPanelBody — the content area rendered inside a FloatingPanel whose
 * kind === 'browser'. It owns the address bar + nav buttons, and a transparent
 * placeholder div that Rust overlays with the native webview at the exact
 * screen-space bounds of that div.
 *
 * Minimize strategy: when minimized=true we call browserStore.hide() which
 * sets bounds 0×0 via browser_tab_hide. The component stays mounted so the
 * webview is NOT destroyed — the user can un-minimize and continue browsing.
 * When the panel is truly closed (onCleanup), browserStore.close() destroys
 * the underlying webview.
 */
export const BrowserPanelBody: Component<Props> = (props) => {
  let placeholderRef: HTMLDivElement | undefined;
  let observer: ResizeObserver | undefined;
  let mounted = false;
  let motion: PanelMotion | undefined;
  /** This webview in `store/native-occlusion.ts`'s registry. */
  const surfaceKey = () => `panel:${props.panelId}`;
  /** The canvas panel this tab is in. */
  const hostId = () => props.hostId ?? props.panelId;
  /** Not drawn: the panel is minimised, or another of its tabs is shown. */
  const folded = () => props.minimized || props.inactive === true;
  // Tracks whether the native webview is currently hidden (occluded by a
  // sibling panel, clipped by a sidebar, minimized, or blocked by an overlay)
  // so the placeholder can show something more intentional than a blank box.
  const [isHidden, setIsHidden] = createSignal(false);

  // Reader view (#119). `readable` is the cheap check, run once after a load;
  // the article is only extracted when the user asks for it.
  const [readable, setReadable] = createSignal(false);
  const [article, setArticle] = createSignal<ReaderArticle | null>(null);
  const [readerBusy, setReaderBusy] = createSignal(false);
  // The button stays when the extraction fails: the user is told, not left guessing.
  const [readerFailed, setReaderFailed] = createSignal(false);
  const readerOpen = () => article() !== null;
  let detectTimer: ReturnType<typeof setTimeout> | undefined;
  let readerGen = 0;

  function hideWebview(reason: HideReason, occluder?: string) {
    occlusionLog.recordHide(props.panelId, reason, occluder);
    setIsHidden(true);
    nativeOcclusion.reportSurface(surfaceKey(), null);
    nativeLayers.report(props.panelId, null);
    browserStore.hide(props.panelId);
  }

  /** Parked under an open popup that crosses it; its rect stays registered. */
  function hideUnderPopup(popupId: string) {
    occlusionLog.recordHide(props.panelId, 'popup', occluderKind(popupId));
    setIsHidden(true);
    nativeLayers.report(props.panelId, null);
    browserStore.hide(props.panelId);
  }

  /** Cached canvas-wrap rect query — the canvas area excludes side panels
   *  (chat sidebar, workspace sidebar) and is the only area where browser
   *  webviews should be visible. We clip the placeholder rect to this. */
  function getCanvasRect(): DOMRect | null {
    const el = document.querySelector('.astral-canvas-wrap');
    return el ? el.getBoundingClientRect() : null;
  }

  /**
   * Is some OTHER panel currently stacked above this one and overlapping it
   * on screen? Native webviews always paint above HTML regardless of CSS
   * z-index, so a panel dragged/brought-to-front over this one would
   * otherwise stay hidden behind the browser's webview instead of covering it.
   */
  function isOccludedBySiblingPanel(rect: DOMRect): boolean {
    const own = dataStore.panels.find(p => p.id === hostId());
    if (!own) return false;
    for (const p of dataStore.panels) {
      if (p.id === hostId() || p.hidden || p.minimized || p.zIndex <= own.zIndex || isDetached(activeTabOf(p))) continue;
      const el = document.querySelector(`[data-panel-id="${p.id}"]`) as HTMLElement | null;
      if (!el) continue;
      const other = el.getBoundingClientRect();
      const overlaps = rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top;
      if (overlaps) return true;
    }
    return false;
  }

  function syncBounds() {
    if (!placeholderRef) return;
    // The page is in a window of its own (#165): nothing of it is on this canvas,
    // and the panel is not drawn. No bounds, no hide: Rust leaves it alone.
    if (isDetached(props.panelId)) {
      nativeOcclusion.reportSurface(surfaceKey(), null);
      // Restored after a restart: Rust redirects the open to the panel's window
      // (`browser_tab_open`), so the tab is registered without a canvas frame.
      if (!mounted) {
        mounted = true;
        if (!browserStore.isOpen(props.panelId)) void browserStore.mountHidden(props.panelId, props.initialUrl, undefined, props.profile);
      }
      return;
    }
    // The panel's exit animation (close to sidebar, minimize) has begun: a
    // native webview cannot follow it, so the page goes now, not when it ends.
    if (isPanelExiting(hostId())) {
      hideWebview('closing');
      return;
    }
    // Another tab of the panel is shown (#214). Its webview is created now,
    // parked, if it does not exist yet, so an agent's `list_tabs` sees every tab
    // of the panel and showing it later is instant.
    if (props.inactive) {
      hideWebview('inactive');
      if (!mounted) {
        mounted = true;
        if (!browserStore.isOpen(props.panelId)) void browserStore.mountHidden(props.panelId, props.initialUrl, undefined, props.profile);
      }
      return;
    }
    // Minimized, or a full-screen sheet is up: stay hidden. Every caller —
    // the ResizeObserver, the panels effect, the first frame — goes through
    // here, and without this a panel created while the Settings sheet was
    // open (say, a tab an agent opened in Developer mode) put its webview on
    // top of the sheet.
    if (props.minimized || browserOverlays.isBlocked()) {
      hideWebview(props.minimized ? 'minimized' : 'global');
      return;
    }
    // Another panel is held over this one: the page steps aside so the drop hint drawn in the panel shows.
    if (panelDropTargetId() === hostId()) {
      hideWebview('drop');
      return;
    }
    // The reader view is drawn by Astral over the page area: the native
    // webview would paint above it, so it stays parked while the view is open.
    if (readerOpen()) {
      hideWebview('reader');
      return;
    }
    // Never send a mid-transform rect (entrance keyframes scale the panel to
    // 0.94 and shift it 40px) — see lib/panel-motion.ts. Hold and resync when
    // the panel settles.
    const frame = panelFrameOf(placeholderRef);
    if (frame && isPanelTransformAnimating(frame)) {
      motion?.follow();
      return;
    }
    const phRect = placeholderRef.getBoundingClientRect();
    // Where covered webviews stay live (#166, `store/native-layers.ts`), a
    // panel in front or a popup does not hide this one: Rust stacks the
    // webviews in canvas order and masks this one where that HTML must show.
    const live = nativeLayers.masks();
    if (!live && isOccludedBySiblingPanel(phRect)) {
      hideWebview('sibling', 'panel');
      return;
    }
    // Where the platform masks webviews (#185), the page keeps the placeholder's
    // full rect on both axes: nothing narrows, so nothing reflows, and what
    // the sidebars, the top bar, the input bar, a notice or a popup cover is cut
    // out of it instead (`store/native-layers.ts`: the shell surfaces and
    // everything outside the canvas become holes). Only a panel with nothing of
    // it left over the canvas is parked.
    //
    // Elsewhere, clip the webview's frame to the canvas area, treating the two
    // axes differently:
    //   • HORIZONTAL clip (left/right, i.e. a sidebar covering it) — narrowing
    //     a native webview reflows the embedded page to a squished layout,
    //     which looks broken. So if a sidebar would eat into its width, hide
    //     the webview entirely and show the paused card instead.
    //   • VERTICAL clip (top/bottom, i.e. the topbar above or the window edge
    //     below) — cropping height is exactly how a normal browser behaves
    //     (you just see less of the page, no reflow), so just clamp it.
    // A small tolerance absorbs rounding/approximation slop (maximize sizes
    // itself off `window.innerWidth - <sidebar guess>`, rarely pixel-exact).
    const CLIP_TOLERANCE_PX = 8;
    const cv = getCanvasRect();
    let top = phRect.top;
    let bottom = phRect.bottom;
    if (cv) {
      if (live) {
        const inside = phRect.left < cv.right && phRect.right > cv.left && phRect.top < cv.bottom && phRect.bottom > cv.top;
        if (!inside) {
          hideWebview('offcanvas');
          return;
        }
      } else {
        const clipsLeft = cv.left - phRect.left > CLIP_TOLERANCE_PX;
        const clipsRight = phRect.right - cv.right > CLIP_TOLERANCE_PX;
        if (clipsLeft || clipsRight) {
          hideWebview('sidebar');
          return;
        }
        // Clamp vertical extent to the canvas — natural cropping, no reflow.
        top = Math.max(top, cv.top);
        bottom = Math.min(bottom, cv.bottom);
      }
    }
    const left = phRect.left;
    const right = phRect.right;
    const w = Math.max(1, Math.round(right - left));
    const h = Math.max(1, Math.round(bottom - top));
    const bounds = {
      x: Math.round(left),
      y: Math.round(top),
      w,
      h,
    };
    // If the placeholder is fully outside the canvas (panel dragged off), hide.
    if (right <= left || bottom <= top) {
      hideWebview('offcanvas');
      return;
    }
    nativeOcclusion.reportSurface(surfaceKey(), bounds);
    // A popup crossing this rect would be drawn under the webview (unless it
    // is masked out of it, see above).
    const popupId = live ? null : nativeOcclusion.overlappingPopupId(bounds);
    if (popupId !== null) {
      hideUnderPopup(popupId);
      return;
    }
    nativeLayers.report(props.panelId, bounds);
    occlusionLog.recordShow(props.panelId);
    setIsHidden(false);
    if (!mounted) {
      mounted = true;
      // Already created off-screen (an agent's `open_tab` while this panel
      // could not be shown — `browserStore.mountHidden`): move it, do not
      // load the page a second time.
      if (browserStore.isOpen(props.panelId)) browserStore.setBounds(props.panelId, bounds);
      else {
        void browserStore.mount(props.panelId, props.initialUrl, bounds, props.profile).then(() => {
          // Defensive: the window or the layout may have moved while the webview
          // was being created, and a sync during that wait is skipped as "same
          // frame". Send the current frame once the page exists.
          browserStore.forgetBounds(props.panelId);
          requestAnimationFrame(() => syncBounds());
        });
      }
    } else {
      // With the holes this frame needs, so the page is never placed over the
      // top bar or a sidebar for the round trip before the next layer sync.
      browserStore.setBounds(props.panelId, bounds, live ? nativeLayers.holesFor(props.panelId, bounds) : undefined);
    }
  }

  onMount(() => {
    adoptZoomFocus(props.panelId);
    if (placeholderRef) {
      observer = new ResizeObserver(() => syncBounds());
      observer.observe(placeholderRef);
      motion = followPanelMotion(placeholderRef, syncBounds);
      requestAnimationFrame(() => syncBounds());
    }
    const onResize = () => syncBounds();
    window.addEventListener('resize', onResize);
    onCleanup(() => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      motion?.dispose();
      // The tab moved to another panel (#214): the body there draws it now, so
      // nothing of it is forgotten and its webview stays open.
      if (browserStore.takeHandOff(props.panelId)) return;
      nativeOcclusion.reportSurface(surfaceKey(), null);
      nativeLayers.report(props.panelId, null);
      forgetTab(props.panelId);
      forgetTabZoom(props.panelId);
      forgetTabFind(props.panelId);
      occlusionLog.forget(props.panelId);
      browserStore.close(props.panelId);
    });
  });

  // The page came back from its own window (#165): it is parked, so place it
  // again whatever frame was sent last.
  createEffect(on(() => isDetached(props.panelId), (now, was) => {
    if (was === true && !now) {
      browserStore.forgetBounds(props.panelId);
      requestAnimationFrame(() => syncBounds());
    } else if (now) {
      nativeOcclusion.reportSurface(surfaceKey(), null);
    }
  }));

  // React to minimize/restore AND to overlay blockers: hide the webview when
  // minimized OR when any modal/sheet/dropdown is open elsewhere in the UI.
  // Native webviews always render above HTML in the OS layer, so without this
  // they'd cover dialogs and dropdowns.
  createEffect(() => {
    // Popups opening/closing re-run this too (hide under one, restore after),
    // and so does the platform's answer about masks (#166).
    void nativeOcclusion.popupRects();
    void nativeLayers.masks();
    // The canvas narrowing (a sidebar opens) can leave a panel off it (#185).
    void nativeLayers.canvas();
    const exiting = isPanelExiting(hostId());
    const dropTarget = panelDropTargetId() === hostId();
    const shouldHide = exiting || props.minimized || browserOverlays.isBlocked() || dropTarget;
    if (props.inactive) {
      requestAnimationFrame(() => syncBounds());
    } else if (shouldHide) {
      hideWebview(exiting ? 'closing' : props.minimized ? 'minimized' : dropTarget ? 'drop' : 'global');
    } else {
      requestAnimationFrame(() => syncBounds());
    }
  });

  // Re-check occlusion whenever ANY panel moves, resizes, closes, or changes
  // stacking order — not just this one. Dragging a sibling panel over this
  // browser panel (or bringing it to front) doesn't change this panel's own
  // bounds, so none of the other effects above would otherwise catch it.
  //
  // Depends only on what the occlusion check reads: this panel's own frame and
  // stacking, every other panel's stacking and visibility, and the frame of the
  // ones that are actually above this one and shown. A sibling below this panel
  // (or hidden) moving does not re-run it. Syncs are coalesced to one per frame.
  let syncQueued = false;
  const queueSync = () => {
    if (syncQueued) return;
    syncQueued = true;
    requestAnimationFrame(() => {
      syncQueued = false;
      syncBounds();
    });
  };
  createEffect(() => {
    const own = dataStore.panels.find((p) => p.id === hostId());
    if (own) { void own.x; void own.y; void own.width; void own.height; void own.zIndex; void own.hidden; void own.minimized; }
    for (const p of dataStore.panels) {
      if (p.id === hostId()) continue;
      void p.zIndex; void p.hidden; void p.minimized;
      if (own && !p.hidden && !p.minimized && p.zIndex > own.zIndex) {
        void p.x; void p.y; void p.width; void p.height;
      }
    }
    queueSync();
  });

  // While the user drags or resizes THIS panel, ResizeObserver does not fire on
  // every frame (position changes don't trigger it). Run a rAF loop that polls
  // bounds each frame so the native webview tracks the panel's HTML chrome
  // pixel-perfectly. Stop as soon as the interaction ends + one final sync.
  let rafId: number | null = null;
  createEffect(() => {
    const isDragging = draggingPanelId() === hostId();
    const isResizing = resizingPanelId() === hostId();
    const active = (isDragging || isResizing) && !props.inactive;
    if (active && rafId === null) {
      const tick = () => {
        syncBounds();
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } else if (!active && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
      // Final sync after layout settles (style.left/top fully applied)
      requestAnimationFrame(() => syncBounds());
    }
  });
  onCleanup(() => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  });

  const panelState = () => browserStore.getPanel(props.panelId);

  function closeReader() {
    readerGen++;
    setReaderBusy(false);
    setArticle(null);
  }

  async function toggleReader() {
    if (readerOpen()) {
      closeReader();
      return;
    }
    const gen = ++readerGen;
    setReaderBusy(true);
    setReaderFailed(false);
    try {
      const a = await readerExtract(props.panelId);
      if (gen !== readerGen) return;
      if (a) setArticle(a);
      else setReaderFailed(true);
    } catch {
      if (gen === readerGen) setReaderFailed(true);
    } finally {
      if (gen === readerGen) setReaderBusy(false);
    }
  }

  function openReaderLink(url: string) {
    closeReader();
    void browserStore.navigate(props.panelId, url);
  }

  // Back to the page's own webview when the view closes (and park it when it opens).
  createEffect(() => {
    void readerOpen();
    queueSync();
  });

  // One cheap check per load, in the isolated world; a new load drops the view.
  onMount(() => {
    let unlisten: (() => void) | undefined;
    let gone = false;
    void listen<{ tab_id: string; url: string }>('browser:page-loaded', (event) => {
      if (event.payload.tab_id !== props.panelId) return;
      closeReader();
      setReadable(false);
      setReaderFailed(false);
      if (detectTimer) clearTimeout(detectTimer);
      if (!isReaderCandidateUrl(event.payload.url)) return;
      const gen = readerGen;
      detectTimer = setTimeout(async () => {
        const ok = await readerDetect(props.panelId);
        if (gen === readerGen) setReadable(ok);
      }, 600);
    }).then((fn) => {
      if (gone) fn();
      else unlisten = fn;
    }).catch(() => {
      // No event bridge (a test, a closing window): no reader detection.
    });
    onCleanup(() => {
      gone = true;
      unlisten?.();
      if (detectTimer) clearTimeout(detectTimer);
    });
  });

  let urlInputRef: HTMLInputElement | undefined;

  // Private tabs never ask for suggestions, engine or history (decided here;
  // Rust only filters what is recorded).
  const suggest = createSearchSuggest(props.panelId, () => props.profile?.kind === 'ephemeral');
  function pickSuggestion(text: string) {
    // A suggestion is always a search, even when it looks like an address.
    browserStore.navigate(props.panelId, searchUrlFor(text));
    urlInputRef?.blur();
  }

  function pickHistoryUrl(url: string) {
    browserStore.navigate(props.panelId, url);
    urlInputRef?.blur();
  }

  function onUrlKeyDown(e: KeyboardEvent) {
    if (suggest.onKeyDown(e, pickSuggestion, pickHistoryUrl)) return;
    if (e.key === 'Enter' && urlInputRef) {
      e.preventDefault();
      // A hand-typed address weighs more in the history ranking (#132). Only
      // for the default profile: never private or project tabs.
      noteTypedAddress(urlInputRef.value, props.profile);
      browserStore.navigate(props.panelId, urlInputRef.value);
      urlInputRef.blur();
    }
    if (e.key === 'Escape' && urlInputRef) {
      urlInputRef.blur();
    }
  }

  function onUrlFocus() {
    if (urlInputRef) {
      suggest.onFocus(urlInputRef.value);
      setTimeout(() => urlInputRef!.select(), 0);
    }
  }

  // Private browsing (#213): violet toolbar and address bar, and a first-use hint
  // while the panel is still on its first page. Dismissing it is a UI preference.
  const isPrivate = () => isPrivateProfile(props.profile);
  const [hintDismissed, setHintDismissed] = createSignal(privateHintDismissed());
  const showPrivateHint = () =>
    !folded() && isPrivate() && !hintDismissed() && (panelState()?.history.length ?? 1) <= 1;
  const addressBorder = () => (isPrivate() ? 'var(--private-border)' : 'var(--border-subtle)');

  return (
    <div data-browser-panel={props.panelId} data-browser-host={hostId()} data-tab-active={props.inactive ? undefined : 'true'} style={{
      display: props.inactive ? 'none' : 'flex',
      'flex-direction': 'column',
      height: '100%',
      width: '100%',
      'min-height': '0',
    }}>
      {/* Address bar — only visible when the tab is drawn */}
      <Show when={!folded()}>
        {/* data-tip-side: the page's native webview starts right under this
            bar and paints over the DOM, so tooltips go above the buttons. */}
        <div data-browser-toolbar={props.panelId} data-tip-side="above" style={{
          position: 'relative',
          display: 'flex',
          'align-items': 'center',
          gap: '4px',
          padding: '5px 8px',
          'border-bottom': `1px solid ${isPrivate() ? 'var(--private-border)' : 'var(--border-subtle)'}`,
          background: isPrivate() ? 'var(--private-bg)' : 'var(--surface-1)',
          'flex-shrink': '0',
        }}>
          <NavBtn
            label={t('browser.back')}
            tip={t('browser.back_tip')}
            disabled={!panelState() || (panelState()?.current ?? 0) <= 0}
            onClick={() => browserStore.back(props.panelId)}
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            }
          />
          <NavBtn
            label={t('browser.forward')}
            tip={t('browser.forward_tip')}
            disabled={!panelState() || (panelState()?.current ?? 0) >= (panelState()?.history.length ?? 1) - 1}
            onClick={() => browserStore.forward(props.panelId)}
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            }
          />
          <NavBtn
            label={panelState()?.isLoading ? t('common.loading') : t('browser.reload')}
            tip={t('browser.reload_tip')}
            disabled={!panelState()}
            onClick={() => browserStore.reload(props.panelId)}
            icon={
              panelState()?.isLoading
                ? <span class="browser-spinner" />
                : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="23 4 23 10 17 10" />
                    <polyline points="1 20 1 14 7 14" />
                    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                  </svg>
                )
            }
          />

          <Show when={props.onNewTab}>
            <NavBtn
              label={t('browser.tabs.new')}
              tip={t('browser.tabs.new_tip')}
              data-browser-toolbar-new-tab
              onClick={() => props.onNewTab?.()}
              icon={
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              }
            />
          </Show>

          <Show when={isPrivate()}>
            <span
              data-private-address-icon
              role="img"
              title={t('profile.badge.ephemeral_tip')}
              aria-label={t('profile.badge.ephemeral_tip')}
              style={{ display: 'inline-flex', color: 'var(--private)', 'flex-shrink': '0' }}
            >
              <PrivateIcon size={14} />
            </span>
          </Show>
          <input
            ref={urlInputRef}
            type="text"
            value={panelState()?.history[panelState()!.current] ?? props.initialUrl}
            onKeyDown={onUrlKeyDown}
            onInput={(e) => suggest.onInput(e.currentTarget.value)}
            onBlur={() => suggest.close()}
            role="combobox"
            aria-expanded={suggest.count() > 0}
            aria-autocomplete="list"
            aria-controls={suggest.count() > 0 ? `suggest-${props.panelId}` : undefined}
            aria-activedescendant={suggest.active() >= 0 ? `suggest-${props.panelId}-${suggest.active()}` : undefined}
            onFocus={onUrlFocus}
            onClick={() => urlInputRef && suggest.onFocus(urlInputRef.value)}
            placeholder={t('browser.url_placeholder')}
            spellcheck={false}
            style={{
              flex: '1',
              padding: '5px 10px',
              'min-width': '0',
              'font-size': 'var(--font-small)',
              color: 'var(--text-primary)',
              background: 'var(--surface-2)',
              border: `1px solid ${addressBorder()}`,
              'border-radius': '6px',
              outline: 'none',
              'font-family': 'inherit',
              transition: 'border-color 150ms',
            }}
            onFocusIn={(e) => { e.currentTarget.style.borderColor = isPrivate() ? 'var(--private)' : 'var(--accent)'; }}
            onFocusOut={(e) => { e.currentTarget.style.borderColor = addressBorder(); }}
          />

          {/* Saved-login suggestions (#116): beside the address field when the
              user focuses a login field, never over the page's webview. The
              address field stays visible and clickable. Unmounts (and closes)
              when the panel is minimised. */}
          <PasswordSuggest tabId={props.panelId} />

          {/* Zoom dial (#105, #156): always visible once a page is loaded;
              Cmd/Ctrl +/-/0 zoom the page when pressed in this panel
              (store/browser-zoom.ts). */}
          <Show when={panelState()}>
            <ZoomDial panelId={props.panelId} />
          </Show>

          {/* Ad blocking (#19): shield and per-site switch; renders nothing for
              pages that are not on the web. */}
          <AdblockShield panelId={props.panelId} url={panelState()?.history[panelState()!.current] ?? props.initialUrl} disabled={!panelState()} />

          {/* Reader (#119): only when the loaded page looks like an article. */}
          <Show when={readable() || readerOpen()}>
            <ReaderButton panelId={props.panelId} active={readerOpen()} busy={readerBusy()} onToggle={() => void toggleReader()} />
          </Show>

          {/* ☆/★: bookmark this page (#35). Cmd/Ctrl+D does the same for the
              frontmost panel (App.tsx). */}
          <BookmarkStar
            panelId={props.panelId}
            url={panelState()?.history[panelState()!.current] ?? props.initialUrl}
            disabled={!panelState()}
          />

          {/* Key: saved logins for this site (#103); renders nothing unless
              the tab is eligible and has accounts or a password field. */}
          <PasswordsKey tabId={props.panelId} disabled={!panelState()} />

          {/* `<>`: Astral's DevTools drawer (#16), fed by the same capture the
              MCP tools read. The system's own inspector is a secondary action
              inside the drawer. */}
          <DevtoolsButton tabId={props.panelId} disabled={!panelState()} />
        </div>
        <SearchSuggestList id={`suggest-${props.panelId}`} controller={suggest} onPick={pickSuggestion} onPickUrl={pickHistoryUrl} />
      </Show>

      <Show when={showPrivateHint()}>
        <div
          role="note"
          data-private-hint
          style={{
            display: 'flex',
            'align-items': 'flex-start',
            gap: '8px',
            padding: '8px 10px',
            'font-size': 'var(--font-caption)',
            color: 'var(--text-secondary)',
            background: 'var(--private-bg)',
            'border-bottom': '1px solid var(--private-border)',
            'flex-shrink': '0',
            'line-height': '1.45',
          }}
        >
          <span style={{ color: 'var(--private)', display: 'inline-flex', 'margin-top': '1px' }}><PrivateIcon size={14} /></span>
          <span style={{ flex: '1', 'min-width': '0' }}>
            <strong style={{ color: 'var(--private)', 'font-weight': '700' }}>{t('private.hint.title')}. </strong>
            {t('private.hint.body')}
          </span>
          <button
            type="button"
            data-private-hint-dismiss
            onClick={() => { dismissPrivateHint(); setHintDismissed(true); }}
            style={{
              'flex-shrink': '0', padding: '2px 9px', 'border-radius': '6px', cursor: 'pointer',
              border: '1px solid var(--private-border)', background: 'transparent', color: 'var(--private)', font: 'inherit',
            }}
          >
            {t('private.hint.dismiss')}
          </button>
        </div>
      </Show>

      {/* Stays mounted while minimised (hidden): the offer lives in the component. */}
      <PasswordOfferBanner tabId={props.panelId} url={panelState()?.history[panelState()!.current] ?? null} hidden={folded()} />
      <PasswordCopyBanner tabId={props.panelId} url={panelState()?.history[panelState()!.current] ?? null} hidden={folded()} />
      <OpenApiOffer tabId={props.panelId} url={panelState()?.history[panelState()!.current] ?? null} title={panelState()?.title} loading={panelState()?.isLoading} hidden={folded()} />

      <Show when={!folded() && panelState()?.error}>
        <div
          role="alert"
          data-browser-nav-error
          style={{
            display: 'flex',
            'align-items': 'center',
            gap: '8px',
            padding: '6px 10px',
            'font-size': 'var(--font-caption)',
            color: '#ef4444',
            background: 'rgba(239,68,68,0.08)',
            'border-bottom': '1px solid rgba(239,68,68,0.3)',
            'flex-shrink': '0',
            'line-height': '1.4',
          }}
        >
          <span style={{ flex: '1', 'min-width': '0', 'overflow-wrap': 'anywhere' }}>
            {t('browser.nav_failed', { error: panelState()!.error! })}
          </span>
          <button
            type="button"
            data-browser-nav-retry
            onClick={() => void browserStore.retry(props.panelId)}
            style={{
              'flex-shrink': '0',
              padding: '3px 9px',
              'border-radius': '6px',
              border: '1px solid var(--border-default)',
              background: 'var(--surface-1)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            {t('browser.retry')}
          </button>
        </div>
      </Show>

      <Show when={!folded() && readerFailed()}>
        <div
          role="alert"
          data-reader-failed
          style={{
            padding: '6px 10px',
            'font-size': 'var(--font-caption)',
            color: 'var(--text-secondary)',
            background: 'var(--surface-2)',
            'border-bottom': '1px solid var(--border-subtle)',
            'flex-shrink': '0',
            'line-height': '1.4',
          }}
        >
          {t('browser.reader.failed')}
        </div>
      </Show>

      <Show when={!folded() && panelState()?.openError}>
        <div
          role="alert"
          data-browser-open-error
          style={{
            padding: '6px 10px',
            'font-size': 'var(--font-caption)',
            color: '#ef4444',
            background: 'rgba(239,68,68,0.08)',
            'border-bottom': '1px solid rgba(239,68,68,0.3)',
            'flex-shrink': '0',
            'line-height': '1.4',
          }}
        >
          {t('devmenu.open_failed', { error: panelState()!.openError! })}
        </div>
      </Show>

      {/* Wrapper holds the placeholder (where the native webview is positioned)
          and our own resize grip rendered above it. Symmetric padding so it
          looks like a proper inset browser pane. */}
      <div style={{
        flex: '1',
        position: 'relative',
        'min-height': '0',
        display: folded() ? 'none' : 'block',
      }}>
        {/* Transparent placeholder — Rust overlays the native webview here.
            While hidden (covered by another panel, clipped by a sidebar, or
            minimized) show an explicit "paused" state instead of a blank box,
            so it reads as intentional rather than a rendering glitch. */}
        <div
          ref={placeholderRef}
          style={{
            position: 'absolute',
            top: '6px',
            left: '6px',
            // While find is open the rail takes its own strip beside the page.
            right: isFindOpen(props.panelId) ? `${FIND_RAIL_WIDTH + 6}px` : '6px',
            bottom: '6px',
            background: 'var(--surface-2)',
            'border-radius': '6px',
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'center',
          }}
        >
          <Show when={isHidden()}>
            {(() => {
              const currentUrl = () => panelState()?.history[panelState()!.current] ?? props.initialUrl;
              const host = () => {
                try { return new URL(currentUrl()).hostname.replace(/^www\./, ''); } catch { return currentUrl(); }
              };
              const initial = () => (host()[0] ?? '?').toUpperCase();
              // Deterministic brand-ish color from the host so each site's card
              // reads distinctly (same hashing idea as the model provider badges).
              const color = () => {
                const s = host();
                let hash = 0;
                for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
                return `hsl(${Math.abs(hash) % 360}, 55%, 48%)`;
              };
              return (
                <div style={{
                  display: 'flex', 'flex-direction': 'column', 'align-items': 'center', gap: '12px',
                  padding: '24px', 'text-align': 'center', 'max-width': '80%',
                }}>
                  <div style={{
                    width: '56px', height: '56px', 'border-radius': '14px',
                    background: color(), color: '#fff',
                    display: 'flex', 'align-items': 'center', 'justify-content': 'center',
                    'font-size': '26px', 'font-weight': '700',
                    'box-shadow': '0 6px 20px rgba(0,0,0,0.18)',
                  }}>
                    {initial()}
                  </div>
                  <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', 'min-width': '0' }}>
                    <span style={{
                      'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-semibold)',
                      color: 'var(--text-secondary)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis',
                    }}>
                      {panelState()?.title || host()}
                    </span>
                    <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-ghost)' }}>{host()}</span>
                  </div>
                  <span style={{
                    display: 'inline-flex', 'align-items': 'center', gap: '5px',
                    'font-size': '10px', color: 'var(--text-ghost)',
                    padding: '3px 8px', 'border-radius': '999px',
                    background: 'rgba(0,0,0,0.04)', border: '1px solid var(--border-subtle)',
                  }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" />
                    </svg>
                    Preview paused — bring to front to resume
                  </span>
                </div>
              );
            })()}
          </Show>
        </div>
        <Show when={isFindOpen(props.panelId)}>
          <FindRail panelId={props.panelId} />
        </Show>
        {/* Reader view (#119): Astral's own rendering of the article; the
            native webview is parked while it is open (see syncBounds). */}
        <Show when={article()}>
          {(a) => <ReaderView article={a()} images={readerShowsImages(props.panelId, dataStore.panels.find((p) => p.id === hostId())?.browserProfile ?? props.profile)} onClose={closeReader} onOpenLink={openReaderLink} />}
        </Show>
        {/* Custom resize grip — rendered above the OS webview area so the user
            can grab it. Triggers the same resize logic as the FloatingPanel
            corner handle. */}
        <div
          onMouseDown={(e) => props.onResizeStart(e)}
          title={t('panel.drag_resize')}
          aria-label={t('panel.resize')}
          style={{
            position: 'absolute',
            right: '0',
            bottom: '0',
            width: '18px',
            height: '18px',
            cursor: 'se-resize',
            display: 'flex',
            'align-items': 'flex-end',
            'justify-content': 'flex-end',
            padding: '3px',
            'z-index': '10',
          }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
            <path d="M9 1 L1 9 M9 5 L5 9" stroke="var(--text-muted)" stroke-width="1.5" stroke-linecap="round" />
          </svg>
        </div>
      </div>

      {/* Find in page (#156): a flex sibling too, so the webview shrinks for it. */}
      <Show when={!folded() && isFindOpen(props.panelId)}>
        <FindStrip panelId={props.panelId} />
      </Show>

      {/* DevTools drawer: a flex sibling of the page wrapper, so opening or
          resizing it shrinks the placeholder and the native webview with it. */}
      <Show when={!folded() && isDrawerOpen(props.panelId)}>
        {/* Reserve the drawer's height while it loads, so the page does not jump. */}
        <Suspense fallback={<div aria-busy="true" style={{ height: `${drawerHeight()}px`, 'flex-shrink': '0' }} />}>
          <DevtoolsDrawer tabId={props.panelId} />
        </Suspense>
      </Show>
    </div>
  );
};

// ── Small nav button helper ───────────────────────────────────────────────────

interface NavBtnProps {
  label: string;
  tip?: string;
  disabled?: boolean;
  onClick: () => void;
  icon: any;
  'data-browser-toolbar-new-tab'?: boolean;
}

const NavBtn: Component<NavBtnProps> = (props) => (
  <button
    data-browser-toolbar-new-tab={props['data-browser-toolbar-new-tab'] ? '' : undefined}
    onClick={props.onClick}
    disabled={props.disabled}
    title={props.tip ?? props.label}
    aria-label={props.label}
    style={{
      display: 'flex',
      'align-items': 'center',
      'justify-content': 'center',
      width: '26px',
      height: '26px',
      'border-radius': '5px',
      border: '1px solid var(--border-subtle)',
      background: 'transparent',
      color: props.disabled ? 'var(--text-ghost)' : 'var(--text-secondary)',
      cursor: props.disabled ? 'not-allowed' : 'pointer',
      opacity: props.disabled ? '0.4' : '1',
      'flex-shrink': '0',
      transition: 'background 100ms, color 100ms',
    }}
    onMouseEnter={(e) => {
      if (!props.disabled) {
        e.currentTarget.style.background = 'var(--surface-2)';
        e.currentTarget.style.color = 'var(--text-primary)';
      }
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.background = 'transparent';
      e.currentTarget.style.color = props.disabled ? 'var(--text-ghost)' : 'var(--text-secondary)';
    }}
  >
    {props.icon}
  </button>
);
