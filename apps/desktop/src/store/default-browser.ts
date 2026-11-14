/**
 * Astral as the operating system's default browser (#83).
 *
 * Two halves. Settings asks Rust whether Astral is the default and asks it to
 * become so (`default_browser_status`, `default_browser_set`). And links the OS
 * hands to Astral arrive from Rust as `default-browser:open-url` events, already
 * validated as http(s); each opens in a new browser panel through the same path
 * as any other (`dataStore.spawnBrowserPanel`).
 *
 * Rust holds links that arrive before this listens, and gives them back from
 * `default_browser_take_pending`. Listening comes first and taking second, so a
 * link is either in that list or delivered as an event, never lost.
 */

import { createSignal } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/platform';
import { dataStore } from './data';

export const OPEN_URL_EVENT = 'default-browser:open-url';

export interface DefaultBrowserStatus {
  /** `null` when this OS or machine cannot tell. */
  isDefault: boolean | null;
  /** False where the user has to finish in system settings (Windows). */
  canSetDirectly: boolean;
  /** `macos`, `windows` or `linux`. */
  platform: string;
}

export interface DefaultBrowserSetResult {
  requested: boolean;
  /** Windows: Windows Settings was opened for the user to choose Astral. */
  openedSettings: boolean;
}

export const defaultBrowserStatusCommand = (): Promise<DefaultBrowserStatus> => invoke('default_browser_status');
export const defaultBrowserSetCommand = (): Promise<DefaultBrowserSetResult> => invoke('default_browser_set');
export const defaultBrowserTakePending = (): Promise<string[]> => invoke('default_browser_take_pending');

const [status, setStatus] = createSignal<DefaultBrowserStatus | null>(null);
export const defaultBrowserStatus = status;

/** Ask Rust and keep the answer. Resolves `null` when it failed. */
export async function refreshDefaultBrowserStatus(): Promise<DefaultBrowserStatus | null> {
  if (!isTauri()) return null;
  try {
    const next = await defaultBrowserStatusCommand();
    setStatus(next);
    return next;
  } catch (error) {
    console.warn('[default-browser] status failed:', error);
    return null;
  }
}

/** Ask the OS to make Astral the default. Rejects with Rust's message. */
export async function makeDefaultBrowser(): Promise<DefaultBrowserSetResult> {
  const result = await defaultBrowserSetCommand();
  await refreshDefaultBrowserStatus();
  return result;
}

/** Open a link the OS handed over, in front, in a new browser panel. */
export function openIncomingUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  const id = dataStore.spawnBrowserPanel(url);
  const panel = dataStore.panels.find((p) => p.id === id);
  if (panel?.hidden) dataStore.showPanel(id);
  dataStore.bringToFront(id);
  return id;
}

/**
 * Listen for links from the OS and open the ones that were waiting. Call once
 * from the app shell; returns the cleanup. A no-op outside Tauri.
 */
export function installDefaultBrowserBridge(): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  let disposed = false;
  let stop: (() => void) | null = null;
  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen<string>(OPEN_URL_EVENT, (e) => {
        openIncomingUrl(e.payload);
      });
      if (disposed) {
        unlisten();
        return;
      }
      stop = unlisten;
      for (const url of await defaultBrowserTakePending()) openIncomingUrl(url);
    } catch (error) {
      console.warn('[default-browser] bridge unavailable:', error);
    }
  })();
  return () => {
    disposed = true;
    stop?.();
  };
}
