import { type Component, Show, onMount, onCleanup, createEffect } from 'solid-js';
import { browserStore, browserOverlays } from '../../store/browser';
import { draggingPanelId, resizingPanelId } from '../../store/selection';

interface Props {
  panelId: string;
  initialUrl: string;
  minimized: boolean;
  /** FloatingPanel resize start handler — passed down so we can render our own
   * resize grip on top of the placeholder area. The native FloatingPanel grips
   * sit underneath the OS-level webview and become unclickable. */
  onResizeStart: (e: MouseEvent) => void;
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

  /** Cached canvas-wrap rect query — the canvas area excludes side panels
   *  (chat sidebar, workspace sidebar) and is the only area where browser
   *  webviews should be visible. We clip the placeholder rect to this. */
  function getCanvasRect(): DOMRect | null {
    const el = document.querySelector('.astral-canvas-wrap');
    return el ? el.getBoundingClientRect() : null;
  }

  function syncBounds() {
    if (!placeholderRef) return;
    const phRect = placeholderRef.getBoundingClientRect();
    // Clip the placeholder rect against the canvas area so the native webview
    // never overlaps the chat sidebar or workspace sidebar (which are HTML and
    // would otherwise be covered by the OS-layer webview).
    const cv = getCanvasRect();
    let left = phRect.left;
    let top = phRect.top;
    let right = phRect.right;
    let bottom = phRect.bottom;
    if (cv) {
      left = Math.max(left, cv.left);
      top = Math.max(top, cv.top);
      right = Math.min(right, cv.right);
      bottom = Math.min(bottom, cv.bottom);
    }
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
      browserStore.hide(props.panelId);
      return;
    }
    if (!mounted) {
      mounted = true;
      browserStore.mount(props.panelId, props.initialUrl, bounds);
    } else {
      browserStore.setBounds(props.panelId, bounds);
    }
  }

  onMount(() => {
    if (placeholderRef) {
      observer = new ResizeObserver(() => syncBounds());
      observer.observe(placeholderRef);
      requestAnimationFrame(() => syncBounds());
    }
    const onResize = () => syncBounds();
    window.addEventListener('resize', onResize);
    onCleanup(() => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      browserStore.close(props.panelId);
    });
  });

  // React to minimize/restore AND to overlay blockers: hide the webview when
  // minimized OR when any modal/sheet/dropdown is open elsewhere in the UI.
  // Native webviews always render above HTML in the OS layer, so without this
  // they'd cover dialogs and dropdowns.
  createEffect(() => {
    const shouldHide = props.minimized || browserOverlays.isBlocked();
    if (shouldHide) {
      browserStore.hide(props.panelId);
    } else {
      requestAnimationFrame(() => syncBounds());
    }
  });

  // While the user drags or resizes THIS panel, ResizeObserver does not fire on
  // every frame (position changes don't trigger it). Run a rAF loop that polls
  // bounds each frame so the native webview tracks the panel's HTML chrome
  // pixel-perfectly. Stop as soon as the interaction ends + one final sync.
  let rafId: number | null = null;
  createEffect(() => {
    const isDragging = draggingPanelId() === props.panelId;
    const isResizing = resizingPanelId() === props.panelId;
    const active = isDragging || isResizing;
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

  let urlInputRef: HTMLInputElement | undefined;

  function onUrlKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && urlInputRef) {
      e.preventDefault();
      browserStore.navigate(props.panelId, urlInputRef.value);
      urlInputRef.blur();
    }
    if (e.key === 'Escape' && urlInputRef) {
      urlInputRef.blur();
    }
  }

  function onUrlFocus() {
    if (urlInputRef) {
      setTimeout(() => urlInputRef!.select(), 0);
    }
  }

  return (
    <div style={{
      display: 'flex',
      'flex-direction': 'column',
      height: '100%',
      width: '100%',
      'min-height': '0',
    }}>
      {/* Address bar — only visible when panel is not minimized */}
      <Show when={!props.minimized}>
        <div style={{
          display: 'flex',
          'align-items': 'center',
          gap: '4px',
          padding: '5px 8px',
          'border-bottom': '1px solid var(--border-subtle)',
          background: 'var(--surface-1)',
          'flex-shrink': '0',
        }}>
          <NavBtn
            label="Back"
            disabled={!panelState() || (panelState()?.current ?? 0) <= 0}
            onClick={() => browserStore.back(props.panelId)}
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            }
          />
          <NavBtn
            label="Forward"
            disabled={!panelState() || (panelState()?.current ?? 0) >= (panelState()?.history.length ?? 1) - 1}
            onClick={() => browserStore.forward(props.panelId)}
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            }
          />
          <NavBtn
            label={panelState()?.isLoading ? 'Loading...' : 'Reload'}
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

          <input
            ref={urlInputRef}
            type="text"
            value={panelState()?.history[panelState()!.current] ?? props.initialUrl}
            onKeyDown={onUrlKeyDown}
            onFocus={onUrlFocus}
            placeholder="Search Google or type a URL"
            spellcheck={false}
            style={{
              flex: '1',
              padding: '5px 10px',
              'min-width': '0',
              'font-size': 'var(--font-small)',
              color: 'var(--text-primary)',
              background: 'var(--surface-2)',
              border: '1px solid var(--border-subtle)',
              'border-radius': '6px',
              outline: 'none',
              'font-family': 'inherit',
              transition: 'border-color 150ms',
            }}
            onFocusIn={(e) => { e.currentTarget.style.borderColor = 'var(--accent)'; }}
            onFocusOut={(e) => { e.currentTarget.style.borderColor = 'var(--border-subtle)'; }}
          />

          <NavBtn
            label="DevTools"
            disabled={!panelState()}
            onClick={() => browserStore.toggleDevtools(props.panelId)}
            icon={
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="16 18 22 12 16 6" />
                <polyline points="8 6 2 12 8 18" />
              </svg>
            }
          />
        </div>
      </Show>

      {/* Wrapper holds the placeholder (where the native webview is positioned)
          and our own resize grip rendered above it. Symmetric padding so it
          looks like a proper inset browser pane. */}
      <div style={{
        flex: '1',
        position: 'relative',
        'min-height': '0',
        display: props.minimized ? 'none' : 'block',
      }}>
        {/* Transparent placeholder — Rust overlays the native webview here */}
        <div
          ref={placeholderRef}
          style={{
            position: 'absolute',
            top: '6px',
            left: '6px',
            right: '6px',
            bottom: '6px',
            background: 'var(--surface-2)',
            'border-radius': '6px',
          }}
        />
        {/* Custom resize grip — rendered above the OS webview area so the user
            can grab it. Triggers the same resize logic as the FloatingPanel
            corner handle. */}
        <div
          onMouseDown={(e) => props.onResizeStart(e)}
          title="Drag to resize"
          aria-label="Resize panel"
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
    </div>
  );
};

// ── Small nav button helper ───────────────────────────────────────────────────

interface NavBtnProps {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  icon: any;
}

const NavBtn: Component<NavBtnProps> = (props) => (
  <button
    onClick={props.onClick}
    disabled={props.disabled}
    title={props.label}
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
