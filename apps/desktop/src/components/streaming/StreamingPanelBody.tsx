/**
 * A streaming service, mounted **inside** Astral.
 *
 * ## What this is, and the sentence that produced it
 *
 * *"uff casi solo que lo abrio en una nueva venta tiene que abrirse como
 * componente de astral no abrir unannueva ventana"* — right contents, wrong
 * container. `streaming_app_open` had just been measured working on first press
 * (`mediaTypesRequiringUserAction=0 elementFullscreen=true
 * popupsWithoutGesture=true defaultDataStore=true`), chromeless, host-allowlisted
 * and fullscreen, and it opened an OS window. This is the same webview, with the
 * same user agent, the same host policy and the same cookie jar, attached as a
 * **child of the main window** and positioned over a placeholder div — so it is
 * one of Astral's surfaces rather than a second application.
 *
 * ## It is chromeless, and "chromeless" has a precise meaning here
 *
 * No URL bar, no back, no forward, no reload — none of `BrowserPanelBody`'s
 * address strip. Not for tidiness: a mounted service has **no URL on this side
 * at all**. `browser_tab_navigate` refuses a mounted id outright
 * (`browser::refuse_if_mounted_service`) because it takes a URL from
 * TypeScript, and the whole point of `serviceId` being the only argument is
 * that a Safari-UA webview on the user's real cookie jar cannot be pointed
 * anywhere a caller likes. A back button here would be a control wired to a
 * command that answers with a refusal — which is worse than no control.
 *
 * What the header carries instead is the service's own name and brand mark, the
 * one gesture this surface needs — fill the content area, or shrink back to a
 * panel — and one icon-only control: the webview's devtools.
 *
 * The devtools button is not browser furniture creeping back in. Every control
 * this file refuses is one that takes a URL from TypeScript and would be
 * refused by Rust; `browser_tab_toggle_devtools` takes only the tab id, so it
 * is the one `browser_tab_*` command a mounted surface can actually use. And it
 * is the only instrument this side has for the failure this surface actually
 * produced: a mount Rust reports as perfectly clean — four knobs true, no host
 * bounced, no refusal — with HTML painting and the video layer black. Whether
 * EME negotiated, whether a licence request failed, whether anything threw: all
 * of it lives in the embedded page's console and nowhere in the Rust log. It
 * was wired in `store/streaming.ts` and reachable from nothing for the first
 * hours of this feature's life, which is instance sixteen of this repository's
 * named recurring defect.
 *
 * ## The positioning machinery is `BrowserPanelBody`'s, deliberately
 *
 * Placeholder div → `getBoundingClientRect` → clip to `.astral-canvas-wrap` →
 * `ResizeObserver` → a `requestAnimationFrame` loop while the panel is being
 * dragged or resized → hide when it is occluded, clipped horizontally, blocked
 * by an overlay, minimized, or dragged off the canvas. Every one of those rules
 * is there because the alternative was observed: a native webview renders
 * *above* all HTML whatever its z-index, so it covers dialogs that do not
 * register a blocker and panels stacked on top of it; and narrowing one reflows
 * the embedded page into a squished layout, so a horizontal clip hides it
 * instead of cropping it.
 *
 * The shape is shared and the identifier is not. `BrowserPanelBody` passes
 * `panelId` to every command, because a browser tab's id *is* its panel id.
 * This file passes nothing: `store/streaming.ts` holds the tab id Rust issued
 * and is the only thing that supplies one. See that module for why inventing
 * the id is the single mistake on this surface that fails *silently* —
 * `browser_tab_hide`, `set_bounds`, `close` and `toggle_devtools` all return
 * `Ok(())` for a webview that was not found.
 *
 * ## Filling the content area
 *
 * The panel opens already filling it (`dataStore.spawnStreamingPanel`), and the
 * header's toggle shrinks it to a windowed panel and fills it again. Both ends
 * are measured from `.astral-canvas` through `canvasSize()` rather than from
 * `window.innerWidth` minus a sidebar allowance, and for this surface that is
 * not pedantry: the horizontal-clip rule above *hides* a webview whose frame
 * overhangs the canvas by more than 8px, so a guessed sidebar width would not
 * look slightly off — the player would be gone.
 *
 * ## No event comes back, so nothing here waits for one
 *
 * `browser_tab_open` emits `browser:page-loaded` and `BrowserPanelBody` follows
 * it to drive a URL bar and a tab title. A mounted service emits nothing,
 * because it has neither. There is no loading spinner for the same reason:
 * there is no signal that would end it, and a spinner that never stops is a
 * worse lie than no spinner.
 *
 * ## What has never been observed
 *
 * At the time this was written, **nothing had ever mounted** — `streaming_app_mount`
 * was compiled, unit-tested in Rust, and called by nothing. The tests prove the
 * press reaches the command with the argument spelled the way `#[tauri::command]`
 * renames it, and that the id that comes back is the id that goes out again.
 * They do not prove a player appears, and nothing in this repository can.
 */

import { type Component, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import { canvasSize } from '../../lib/canvas-bounds';
import { BrandMark } from '../shell/BrandMark';
import { browserOverlays } from '../../store/browser';
import { nativeOcclusion } from '../../store/native-occlusion';
import { followPanelMotion, isPanelTransformAnimating, panelFrameOf, type PanelMotion } from '../../lib/panel-motion';
import { dataStore } from '../../store/data';
import { draggingPanelId, resizingPanelId } from '../../store/selection';
import { streamingStore } from '../../store/streaming';

interface Props {
  panelId: string;
  /** One of Rust's eight ids. Never a URL — see the module note. */
  serviceId: string;
  /** The brand, for the header. Never translated. */
  serviceName: string;
  minimized: boolean;
  /**
   * The FloatingPanel's resize-start handler, passed down for the same reason
   * `BrowserPanelBody` takes it: the panel's own grips sit *underneath* the
   * OS-level webview and cannot be clicked, so this surface draws its own.
   */
  onResizeStart: (e: MouseEvent) => void;
}

/** How far a frame may overhang the canvas before it is hidden, not cropped. */
const CLIP_TOLERANCE_PX = 8;

/**
 * The windowed size the shrink gesture lands on when there is nothing saved.
 *
 * Capped by a *fraction* of the canvas and not only by the canvas itself, which
 * matters at small window sizes: `Math.min(960, canvas.width)` on a 700px
 * canvas returns the canvas, so "Shrink to panel" would relabel itself and
 * change nothing — a control that appears to do something and does not, which
 * is the defect class this project keeps logging.
 */
const WINDOWED_WIDTH = 960;
const WINDOWED_HEIGHT = 600;
const WINDOWED_FRACTION = 0.8;
const WINDOWED_MIN_WIDTH = 360;
const WINDOWED_MIN_HEIGHT = 240;

export const StreamingPanelBody: Component<Props> = (props) => {
  let placeholderRef: HTMLDivElement | undefined;
  let observer: ResizeObserver | undefined;
  let mounted = false;
  let motion: PanelMotion | undefined;
  const [isHidden, setIsHidden] = createSignal(false);
  /** This surface in `store/native-occlusion.ts`'s registry. */
  const surfaceKey = () => `panel:${props.panelId}`;

  /** The geometry to shrink back to. Captured the first time we fill from it. */
  let windowed: { x: number; y: number; w: number; h: number } | null = null;

  function hideSurface() {
    setIsHidden(true);
    nativeOcclusion.reportSurface(surfaceKey(), null);
    void streamingStore.hide(props.panelId);
  }

  /**
   * Out of the way of an open popup (a header menu, a toolbar) whose rect
   * crosses this one. Unlike `hideSurface`, the registry keeps the rect: the
   * surface is still *where it is*, just parked while the popup is up, and the
   * next popup's placement has to know to avoid it.
   */
  function hideUnderPopup() {
    setIsHidden(true);
    void streamingStore.hide(props.panelId);
  }

  /** The canvas area — panels are only ever visible inside it. */
  function getCanvasRect(): DOMRect | null {
    const el = document.querySelector('.astral-canvas-wrap');
    return el ? el.getBoundingClientRect() : null;
  }

  /**
   * Is a higher panel overlapping this one on screen?
   *
   * `BrowserPanelBody`'s rule, and it is not cosmetic: a native webview paints
   * above HTML regardless of z-index, so a panel brought to the front over this
   * one would otherwise be covered by the player it is supposed to be above.
   */
  function isOccludedBySiblingPanel(rect: DOMRect): boolean {
    const own = dataStore.panels.find((p) => p.id === props.panelId);
    if (!own) return false;
    for (const p of dataStore.panels) {
      if (p.id === props.panelId || p.hidden || p.minimized || p.zIndex <= own.zIndex) continue;
      const el = document.querySelector(`[data-panel-id="${p.id}"]`) as HTMLElement | null;
      if (!el) continue;
      const other = el.getBoundingClientRect();
      const overlaps =
        rect.left < other.right &&
        rect.right > other.left &&
        rect.top < other.bottom &&
        rect.bottom > other.top;
      if (overlaps) return true;
    }
    return false;
  }

  function syncBounds() {
    if (!placeholderRef) return;
    // Mid-transform (the panel's entrance keyframes, a close-to-sidebar
    // shrink), the client rect is the animated one — 6% small and 40px left at
    // the entrance's first frame. Sending it is how the webview ended up
    // misaligned for good; hold, and `motion` syncs again once it settles.
    const frame = panelFrameOf(placeholderRef);
    if (frame && isPanelTransformAnimating(frame)) {
      motion?.follow();
      return;
    }
    const phRect = placeholderRef.getBoundingClientRect();
    if (isOccludedBySiblingPanel(phRect)) {
      hideSurface();
      return;
    }
    // Horizontal clip hides, vertical clip crops — `BrowserPanelBody` explains
    // why: narrowing a native webview reflows the embedded page, cropping its
    // height is exactly what a normal browser does.
    const cv = getCanvasRect();
    let top = phRect.top;
    let bottom = phRect.bottom;
    if (cv) {
      const clipsLeft = cv.left - phRect.left > CLIP_TOLERANCE_PX;
      const clipsRight = phRect.right - cv.right > CLIP_TOLERANCE_PX;
      if (clipsLeft || clipsRight) {
        hideSurface();
        return;
      }
      top = Math.max(top, cv.top);
      bottom = Math.min(bottom, cv.bottom);
    }
    const left = phRect.left;
    const right = phRect.right;
    if (right <= left || bottom <= top) {
      hideSurface();
      return;
    }
    const bounds = {
      x: Math.round(left),
      y: Math.round(top),
      w: Math.max(1, Math.round(right - left)),
      h: Math.max(1, Math.round(bottom - top)),
    };
    nativeOcclusion.reportSurface(surfaceKey(), bounds);
    // A popup crossing this rect would be drawn under the webview.
    if (nativeOcclusion.overlapsPopup(bounds)) {
      hideUnderPopup();
      return;
    }
    setIsHidden(false);
    if (!mounted) {
      mounted = true;
      void streamingStore.mount(props.panelId, props.serviceId, bounds).then(() => {
        // Defensive: the window or layout may have moved while the webview was
        // being created, and syncs during that wait have no tab id to address.
        // Same guard as the effect below: a panel minimized, or an overlay
        // opened, while mounting must stay hidden.
        requestAnimationFrame(() => {
          if (props.minimized || browserOverlays.isBlocked()) hideSurface();
          else syncBounds();
        });
      });
    } else {
      void streamingStore.setBounds(props.panelId, bounds);
    }
  }

  onMount(() => {
    if (placeholderRef) {
      observer = new ResizeObserver(() => syncBounds());
      observer.observe(placeholderRef);
      // Entrance, arrangement slides, maximize: every frame while the panel
      // frame animates, and once more when each animation ends.
      motion = followPanelMotion(placeholderRef, syncBounds);
      requestAnimationFrame(() => syncBounds());
    }
    const onResize = () => syncBounds();
    window.addEventListener('resize', onResize);
    onCleanup(() => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      motion?.dispose();
      nativeOcclusion.reportSurface(surfaceKey(), null);
      // The panel is gone, so the webview goes with it. `browser_tab_close` is
      // the command that does it — a mounted service is a tab webview and has
      // no second lifecycle.
      void streamingStore.close(props.panelId);
    });
  });

  // Minimized, or an overlay is open somewhere in the UI. Both mean the webview
  // must get out of the way, because it renders above every dialog there is.
  // A popup opening or closing anywhere is a reason to re-check too: the
  // surface hides while one crosses it and comes back when it goes.
  createEffect(() => {
    void nativeOcclusion.popupRects();
    if (props.minimized || browserOverlays.isBlocked()) hideSurface();
    else requestAnimationFrame(() => syncBounds());
  });

  // Any panel moving, resizing, closing or changing stacking order can change
  // whether this one is occluded, and none of that touches this panel's own
  // bounds — so none of the other effects would catch it.
  createEffect(() => {
    for (const p of dataStore.panels) {
      void p.x;
      void p.y;
      void p.width;
      void p.height;
      void p.zIndex;
      void p.hidden;
      void p.minimized;
    }
    requestAnimationFrame(() => syncBounds());
  });

  // While *this* panel is being dragged or resized, `ResizeObserver` does not
  // fire per frame (a position change does not trigger it), so poll.
  let rafId: number | null = null;
  createEffect(() => {
    const active = draggingPanelId() === props.panelId || resizingPanelId() === props.panelId;
    if (active && rafId === null) {
      const tick = () => {
        syncBounds();
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } else if (!active && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
      requestAnimationFrame(() => syncBounds());
    }
  });
  onCleanup(() => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  });

  /* ── Filling the content area ─────────────────────────────────── */

  const panel = () => dataStore.panels.find((p) => p.id === props.panelId);

  /**
   * Is this panel currently the whole content area?
   *
   * Derived from the geometry rather than remembered in a flag, so dragging the
   * panel away from the filled position relabels the button on its own instead
   * of leaving it claiming a state that stopped being true.
   */
  const fills = createMemo(() => {
    const p = panel();
    if (!p) return false;
    const canvas = canvasSize();
    return (
      p.x <= 1 &&
      p.y <= 1 &&
      Math.abs(p.width - canvas.width) <= 2 &&
      Math.abs(p.height - canvas.height) <= 2
    );
  });

  /** A panel strictly smaller than the canvas, centred in it. */
  function defaultWindowed(): { x: number; y: number; w: number; h: number } {
    const canvas = canvasSize();
    const w = Math.max(
      Math.min(WINDOWED_MIN_WIDTH, canvas.width),
      Math.min(WINDOWED_WIDTH, Math.round(canvas.width * WINDOWED_FRACTION)),
    );
    const h = Math.max(
      Math.min(WINDOWED_MIN_HEIGHT, canvas.height),
      Math.min(WINDOWED_HEIGHT, Math.round(canvas.height * WINDOWED_FRACTION)),
    );
    // Canvas coordinates, which is the space panel `x`/`y` live in.
    return {
      x: Math.max(0, Math.round((canvas.width - w) / 2)),
      y: Math.max(0, Math.round((canvas.height - h) / 2)),
      w,
      h,
    };
  }

  function toggleFill() {
    const p = panel();
    if (!p) return;
    if (fills()) {
      const back = windowed ?? defaultWindowed();
      dataStore.movePanel(props.panelId, back.x, back.y);
      dataStore.resizePanel(props.panelId, back.w, back.h);
      return;
    }
    windowed = { x: p.x, y: p.y, w: p.width, h: p.height };
    const canvas = canvasSize();
    dataStore.movePanel(props.panelId, 0, 0);
    dataStore.resizePanel(props.panelId, canvas.width, canvas.height);
    dataStore.bringToFront(props.panelId);
  }

  /* ── The header ───────────────────────────────────────────────── */

  const error = () => streamingStore.error(props.panelId);

  return (
    <div
      style={{
        display: 'flex',
        'flex-direction': 'column',
        height: '100%',
        width: '100%',
        'min-height': '0',
      }}
    >
      {/* The service's name and brand mark — the whole header. No URL bar:
          a mounted service has no URL on this side, and `browser_tab_navigate`
          refuses its id by design. */}
      <Show when={!props.minimized}>
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            gap: '8px',
            padding: '5px 8px',
            'border-bottom': '1px solid var(--border-subtle)',
            background: 'var(--surface-1)',
            'flex-shrink': '0',
          }}
        >
          {/* The same tile as the ⌘J menu's row for this service, from the
              same component, so the two cannot disagree about a mark. */}
          <BrandMark seed={props.serviceId} size={20} />
          <span
            style={{
              'font-size': 'var(--font-small)',
              'font-weight': 'var(--font-weight-semibold)',
              color: 'var(--text-primary)',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              'white-space': 'nowrap',
            }}
          >
            {props.serviceName}
          </span>
          <span
            style={{
              'font-size': '9px',
              color: 'var(--text-ghost, var(--text-muted))',
              'white-space': 'nowrap',
            }}
          >
            {t('streaming.surface.inside')}
          </span>

          <span style={{ flex: '1' }} />

          {/* The webview's own console, reachable from the surface it belongs to.
              `BrowserPanelBody`'s devtools control (`NavBtn`, trailing end of the
              address strip) in the one shape this header can carry: icon-only,
              transparent, no label beside it, so the header keeps exactly one
              control that speaks in words. The icon and the position are its.

              It is here because a mounted service is the one surface where the
              Rust log cannot answer the question. A clean mount reports four
              knobs true and no refusal while the player paints a black
              rectangle — EME negotiation, a licence request and anything that
              threw are all on the other side of the boundary, and this is the
              only door to them.

              Disabled until Rust has answered with a tab id. Not cosmetic:
              `browser_tab_toggle_devtools` returns `Ok(())` for a webview it
              cannot find, and `streamingStore.toggleDevtools` is a no-op while
              the id is null — so an enabled button before the mount lands would
              be a control that does nothing and says nothing, which is the
              defect this whole button exists to stop repeating. */}
          <button
            onClick={() => void streamingStore.toggleDevtools(props.panelId)}
            disabled={!streamingStore.tabId(props.panelId)}
            aria-label={t('streaming.surface.devtools')}
            title={
              streamingStore.tabId(props.panelId)
                ? t('streaming.surface.devtools_tip')
                : t('streaming.surface.devtools_waiting')
            }
            style={{
              display: 'inline-flex',
              'align-items': 'center',
              'justify-content': 'center',
              width: '24px',
              height: '24px',
              'border-radius': '5px',
              border: '1px solid var(--border-subtle)',
              background: 'transparent',
              color: streamingStore.tabId(props.panelId)
                ? 'var(--text-secondary)'
                : 'var(--text-ghost)',
              cursor: streamingStore.tabId(props.panelId) ? 'pointer' : 'not-allowed',
              opacity: streamingStore.tabId(props.panelId) ? '1' : '0.4',
              'flex-shrink': '0',
              transition: 'background 100ms, color 100ms',
            }}
            onMouseEnter={(e) => {
              if (streamingStore.tabId(props.panelId)) {
                e.currentTarget.style.background = 'var(--surface-2)';
                e.currentTarget.style.color = 'var(--text-primary)';
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = streamingStore.tabId(props.panelId)
                ? 'var(--text-secondary)'
                : 'var(--text-ghost)';
            }}
          >
            {/* `BrowserPanelBody`'s devtools glyph, unchanged. */}
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <polyline points="16 18 22 12 16 6" />
              <polyline points="8 6 2 12 8 18" />
            </svg>
          </button>

          {/* The one gesture this surface needs, labelled in words rather than
              left as an icon: filling Astral is the difference between "an app"
              and "a small box with a film in it", and the way back has to be as
              findable as the way there. */}
          <button
            onClick={toggleFill}
            aria-label={fills() ? t('streaming.surface.shrink') : t('streaming.surface.fill')}
            title={fills() ? t('streaming.surface.shrink_tip') : t('streaming.surface.fill_tip')}
            style={{
              display: 'inline-flex',
              'align-items': 'center',
              gap: '5px',
              padding: '3px 9px',
              'border-radius': '6px',
              border: '1px solid var(--border-subtle)',
              background: 'var(--surface-2)',
              color: 'var(--text-primary)',
              'font-size': 'var(--font-caption)',
              'font-family': 'inherit',
              cursor: 'pointer',
              'flex-shrink': '0',
            }}
          >
            <Show
              when={fills()}
              fallback={
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                </svg>
              }
            >
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
              </svg>
            </Show>
            {fills() ? t('streaming.surface.shrink') : t('streaming.surface.fill')}
          </button>
        </div>
      </Show>

      <div
        style={{
          flex: '1',
          position: 'relative',
          'min-height': '0',
          display: props.minimized ? 'none' : 'block',
        }}
      >
        {/* The placeholder Rust positions the child webview over. Flush to the
            edges, with no inset: this is meant to read as the service filling
            Astral, not as a framed preview of one. */}
        <div
          ref={placeholderRef}
          data-streaming-surface={props.serviceId}
          style={{
            position: 'absolute',
            inset: '0',
            background: '#000',
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'center',
          }}
        >
          {/* Rust refused the mount, in Rust's own words — the message is
              already written for a human. Shown rather than swallowed: a blank
              rectangle where a service was promised is the same defect as never
              wiring the button. */}
          <Show when={error()}>
            <div
              style={{
                display: 'flex',
                'flex-direction': 'column',
                gap: '8px',
                padding: '20px',
                'max-width': '80%',
                'text-align': 'center',
                color: '#FF8A8A',
                'font-size': 'var(--font-caption)',
                'line-height': '1.6',
              }}
            >
              <span>{t('streaming.surface.failed', { service: props.serviceName })}</span>
              <span style={{ color: 'var(--text-muted)' }}>{error()}</span>
            </div>
          </Show>

          {/* Parked off-screen — covered by another panel, clipped by a
              sidebar, behind an overlay, or minimized. Said explicitly, so it
              reads as deliberate rather than as a rendering fault. */}
          <Show when={isHidden() && !error()}>
            <div
              style={{
                display: 'flex',
                'flex-direction': 'column',
                'align-items': 'center',
                gap: '10px',
                padding: '24px',
                'text-align': 'center',
              }}
            >
              <span
                style={{
                  'font-size': 'var(--font-small)',
                  'font-weight': 'var(--font-weight-semibold)',
                  color: 'var(--text-secondary, var(--text-muted))',
                }}
              >
                {props.serviceName}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  'align-items': 'center',
                  gap: '5px',
                  'font-size': '10px',
                  color: 'var(--text-ghost, var(--text-muted))',
                  padding: '3px 8px',
                  'border-radius': '999px',
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <rect x="6" y="4" width="4" height="16" />
                  <rect x="14" y="4" width="4" height="16" />
                </svg>
                {t('streaming.surface.paused')}
              </span>
            </div>
          </Show>
        </div>

        {/* This surface's own resize grip, above the webview area, because the
            panel's native grips are underneath it and unclickable. */}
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
            <path
              d="M9 1 L1 9 M9 5 L5 9"
              stroke="var(--text-muted)"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
        </div>
      </div>
    </div>
  );
};
