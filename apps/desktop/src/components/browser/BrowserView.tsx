import { type Component, onMount, onCleanup, createEffect } from 'solid-js';
import { browserStore } from '../../store/browser';
import { BrowserChrome } from './BrowserChrome';

/**
 * BrowserView — full-area browser UI that lives inside the main Astral window.
 *
 * Layout:
 *   ┌─────────────────────────────────────┐
 *   │  BrowserChrome (tabs + nav, 88px)   │
 *   ├─────────────────────────────────────┤
 *   │  placeholder div (flex: 1)          │
 *   │  Tauri overlays the native webview  │
 *   │  at the exact bounds of this div.   │
 *   └─────────────────────────────────────┘
 *
 * Bounds sync strategy:
 *   - ResizeObserver on the placeholder div catches any layout change.
 *   - window 'resize' event catches OS-level window resizes.
 *   - createEffect on activeTabId re-syncs when the active tab switches.
 *   All three paths converge in syncBounds(), which calls
 *   browserStore.setBounds() → browserTabSetBounds() → Rust.
 */
export const BrowserView: Component = () => {
  let containerRef: HTMLDivElement | undefined;
  let placeholderRef: HTMLDivElement | undefined;
  let resizeObserver: ResizeObserver | undefined;

  function syncBounds() {
    if (!placeholderRef) return;
    const rect = placeholderRef.getBoundingClientRect();
    // Skip degenerate rects during initial mount / hidden states
    if (rect.width === 0 && rect.height === 0) return;
    browserStore.setBounds({
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
    });
  }

  onMount(() => {
    if (placeholderRef) {
      resizeObserver = new ResizeObserver(() => syncBounds());
      resizeObserver.observe(placeholderRef);
      // Initial sync after first paint
      requestAnimationFrame(() => syncBounds());
    }

    const onResize = () => syncBounds();
    window.addEventListener('resize', onResize);

    onCleanup(() => {
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
    });
  });

  // Re-sync bounds when the active tab changes (different webview needs positioning)
  createEffect(() => {
    // Access activeTabId to subscribe to its reactive updates
    void browserStore.activeTabId;
    syncBounds();
  });

  return (
    <div
      ref={containerRef}
      style={{
        display: 'flex',
        'flex-direction': 'column',
        height: '100%',
        width: '100%',
        background: 'var(--bg)',
        'min-height': '0',
        overflow: 'hidden',
      }}
    >
      <BrowserChrome />

      {/* Placeholder: defines the pixel-perfect bounds reported to Tauri.
          The native webview is composited over this area by the OS — this
          div itself remains invisible underneath. */}
      <div
        ref={placeholderRef}
        style={{
          flex: '1',
          background: 'var(--surface-1)',
          'min-height': '0',
          position: 'relative',
        }}
      />
    </div>
  );
};
