// Ad and tracker blocking (#19): typed wrappers over the Rust commands.
// The logic, the lists and the settings live in Rust (`src-tauri/src/adblock/`);
// nothing here decides what is blocked. macOS only in P1: elsewhere `supported`
// is false and every list is `unsupported`.
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

/** `missing`: not downloaded yet. `unsupported`: this platform has no blocking yet. */
export type AdblockListState = 'missing' | 'updating' | 'ready' | 'failed' | 'unsupported';

export interface AdblockList {
  id: string;
  name: string;
  url: string;
  /** When the copy on disk was downloaded (unix milliseconds); null if never. */
  updatedAt: number | null;
  ruleCount: number;
  state: AdblockListState;
}

export interface AdblockStatus {
  /** The global switch (on by default). */
  enabled: boolean;
  supported: boolean;
  lists: AdblockList[];
  /** The lists are compiled and tabs can get them. */
  ready: boolean;
  error?: string;
}

/** A site's own setting: leave it to the global switch, force on, force off. */
export type AdblockSiteSetting = 'inherit' | 'on' | 'off';

export interface AdblockSiteState {
  /** The site's key: its registrable domain (`example.co.uk`, not `www.example.co.uk`). */
  host: string;
  enabled: boolean;
  /** Which level decided: the site's own setting or the global switch. */
  setBy: 'site' | 'global';
  /** Never blocked (this machine, `*.local`); `enabled` is then false. */
  exempt: boolean;
}

/** `tabId` present: that tab's effective state changed. Absent: the global switch moved or the lists became ready. */
export interface AdblockStateEvent {
  tabId?: string;
  enabled: boolean;
}

export const ADBLOCK_STATE_EVENT = 'adblock:state';

export const adblockStatus = (): Promise<AdblockStatus> => invoke('adblock_status');

/** Applies to the next page each tab loads; nothing reloads. */
export const adblockSetEnabled = (enabled: boolean): Promise<AdblockStatus> => invoke('adblock_set_enabled', { enabled });

/** What blocking does for the page at `url`. Rejects when it is not a web page. */
export const adblockSiteState = (url: string): Promise<AdblockSiteState> => invoke('adblock_site_state', { url });

/** `host` may be any host of the site. Tabs on the site are updated and reloaded. */
export const adblockSetSite = (host: string, state: AdblockSiteSetting): Promise<AdblockSiteState> => invoke('adblock_set_site', { host, state });

/** Download the lists now. Resolves when done, which can take several seconds. */
export const adblockRefreshLists = (): Promise<AdblockStatus> => invoke('adblock_refresh_lists');

export const onAdblockState = (handler: (e: AdblockStateEvent) => void): Promise<UnlistenFn> => listen<AdblockStateEvent>(ADBLOCK_STATE_EVENT, (e) => handler(e.payload));
