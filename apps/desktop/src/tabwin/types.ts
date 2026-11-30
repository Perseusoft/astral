/**
 * The wire types of the tab windows' contract (#165). The Rust side is
 * `src-tauri/src/tabwin/mod.rs`, whose doc comment is the reference.
 */

export type TabWinKind = 'detached' | 'agent';

export interface TabWinTab {
  tabId: string;
  title: string;
  url: string;
  active: boolean;
  /** Shared with AI right now. */
  shared: boolean;
  /** An agent opened it with `open_tab`. */
  openedByAgent: boolean;
}

/** `tabwin_info()` and the `tabwin:state` event. */
export interface TabWinState {
  windowLabel: string;
  kind: TabWinKind;
  /** `<client> · <project>` for an agent window; the page title for a detached one. */
  title: string;
  client: string | null;
  project: string | null;
  chromeHeight: number;
  activeTabId: string | null;
  tabs: TabWinTab[];
  /** MCP clients connected now: with a shared tab, show the "an agent can see this" banner. */
  agents: string[];
  developerMode: boolean;
}

/** `tabwin_list()` and the main window's `tabwin:windows` event. */
export interface TabWinSummary {
  windowLabel: string;
  kind: TabWinKind;
  title: string;
  client: string | null;
  project: string | null;
  tabIds: string[];
  activeTabId: string | null;
}

/** Main window events. */
export const BROWSER_DETACHED_EVENT = 'browser:detached';
export const BROWSER_ATTACHED_EVENT = 'browser:attached';
export const TABWIN_WINDOWS_EVENT = 'tabwin:windows';
export const TABWIN_STATE_EVENT = 'tabwin:state';

export interface BrowserDetachedEvent {
  tabId: string;
  windowLabel: string;
  /** Detached again after a restart. */
  restored?: boolean;
}

export interface BrowserAttachedEvent {
  tabId: string;
  /** The tab was closed while it was in its window; there is nothing to show. */
  closed?: boolean;
}

export type TabWinNavAction = 'back' | 'forward' | 'reload' | 'hardReload' | 'navigate';
