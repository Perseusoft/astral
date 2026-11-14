/**
 * Astral as the operating system's default browser (#83).
 *
 * Two halves. Settings asks Rust whether Astral is the default and asks it to
 * become so (`default_browser_status`, `default_browser_set`). And links the OS
 * hands to Astral arrive from Rust over a channel, already validated as
 * http(s); each opens in a new browser panel through the same path
 * as any other (`dataStore.spawnBrowserPanel`).
 *
 * Links reach this window through a `Channel` it hands to Rust, not through an
 * app-wide event: only the main window can obtain the channel, while any webview
 * allowed to emit events could forge an event. `default_browser_subscribe`
 * returns the links that arrived before it was called and keeps the channel for
 * the rest, in one step, so a link is delivered exactly once. A reload of this
 * window drops the channel on the Rust side (page-load hook) and the bridge
 * subscribes again when the app starts.
 */

import { createSignal } from 'solid-js';
import { Channel, invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/platform';
import { dataStore } from './data';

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
export const defaultBrowserSubscribe = (onLink: Channel<string>): Promise<string[]> =>
  invoke('default_browser_subscribe', { onLink });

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
 * Subscribe to links from the OS and open the ones that were waiting. Call once
 * from the app shell; returns the cleanup. A no-op outside Tauri.
 */
export function installDefaultBrowserBridge(): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  let disposed = false;
  const channel = new Channel<string>();
  // Messages that arrive before the queued list has been opened wait, so links
  // open in the order they came in.
  let backlog: string[] | null = [];
  channel.onmessage = (url) => {
    if (disposed) return;
    if (backlog) backlog.push(url);
    else openIncomingUrl(url);
  };
  void (async () => {
    try {
      for (const url of await defaultBrowserSubscribe(channel)) {
        if (!disposed) openIncomingUrl(url);
      }
    } catch (error) {
      console.warn('[default-browser] bridge unavailable:', error);
    } finally {
      const waiting = backlog ?? [];
      backlog = null;
      for (const url of waiting) if (!disposed) openIncomingUrl(url);
    }
  })();
  return () => {
    disposed = true;
  };
}
