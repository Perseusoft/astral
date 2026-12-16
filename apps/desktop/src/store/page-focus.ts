import { listen } from '@tauri-apps/api/event';
import { dataStore } from './data';
import { findPanelOfTab } from '../lib/browser-tabs';
import { focusPanel } from './panel-focus';

/**
 * A mouse-down inside a browser panel's page (a native webview) never reaches
 * the DOM, so Rust reports it as `browser:focused` (`commands/browser_layers.rs`,
 * macOS today). It comes from AppKit, not from the page, so a page cannot use it
 * to take the focus or raise itself. A browser panel's id is its tab id; ids the
 * canvas does not have (a tab in its own window) are ignored.
 */
export function focusFromPage(tabId: string): void {
  const panels = dataStore.panels;
  // The tab's panel (#214: a panel holds tabs; only the shown one gets clicks).
  const panel = findPanelOfTab(panels, tabId) ?? panels.find((p) => p.id === tabId);
  if (!panel) return;
  focusPanel(panel.id);
  const top = panels.reduce((z, p) => Math.max(z, p.zIndex), 0);
  if (panel.zIndex < top) dataStore.bringToFront(panel.id);
}

void listen<{ tab_id: string }>('browser:focused', (event) => focusFromPage(event.payload.tab_id)).catch(() => {});
