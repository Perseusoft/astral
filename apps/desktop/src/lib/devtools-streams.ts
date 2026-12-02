/**
 * Pure rules of the DevTools "Streams" tab (#161): keeping a bounded window of
 * each stream's messages, filtering them, and shaping a message for display.
 * Nothing here touches the backend or the DOM.
 */

import type { StreamInfo, StreamMessage } from './commands';

/** Messages kept in memory per stream; the oldest are dropped past it. */
export const MAX_KEPT_MESSAGES = 1000;
/** How many messages one poll asks for (the backend allows 1 to 500). */
export const POLL_LIMIT = 200;

export type DirFilter = 'all' | 'out' | 'in';

export interface StreamFilter {
  text: string;
  dir: DirFilter;
}

export const DEFAULT_STREAM_FILTER: StreamFilter = { text: '', dir: 'all' };

/** Append `incoming` (already newer than the cursor), skipping repeats, and keep the last `cap`. */
export function appendMessages(prev: readonly StreamMessage[], incoming: readonly StreamMessage[], cap = MAX_KEPT_MESSAGES): StreamMessage[] {
  if (incoming.length === 0) return prev as StreamMessage[];
  const last = prev.length > 0 ? prev[prev.length - 1].n : -1;
  const fresh = incoming.filter((m) => m.n > last);
  if (fresh.length === 0) return prev as StreamMessage[];
  const all = prev.concat(fresh);
  return all.length > cap ? all.slice(all.length - cap) : all;
}

/** The text a message is searched by: its data, event name, close reason and note. */
function haystack(m: StreamMessage): string {
  return [m.data, m.event, m.reason, m.note, m.id].filter((x): x is string => typeof x === 'string').join('\n').toLowerCase();
}

export function filterMessages(list: readonly StreamMessage[], f: StreamFilter): StreamMessage[] {
  const q = f.text.trim().toLowerCase();
  return list.filter((m) => {
    if (f.dir === 'out' && m.dir !== 'out') return false;
    if (f.dir === 'in' && m.dir !== 'in') return false;
    return q === '' || haystack(m).includes(q);
  });
}

/** Pretty-printed JSON when `data` is a JSON object or array, else `null`. */
export function prettyJson(data: string | undefined): string | null {
  if (!data) return null;
  const s = data.trim();
  if (!(s.startsWith('{') || s.startsWith('['))) return null;
  try {
    const v: unknown = JSON.parse(s);
    return typeof v === 'object' && v !== null ? JSON.stringify(v, null, 2) : null;
  } catch {
    return null;
  }
}

/** Hex shown as `de ad be ef`, at most `max` bytes, with an ellipsis when more. */
export function hexPreview(hex: string | undefined, size: number, max = 32): string {
  const clean = (hex ?? '').replace(/[^0-9a-fA-F]/g, '');
  const bytes = clean.match(/../g) ?? [];
  const shown = bytes.slice(0, max).join(' ');
  return bytes.length > max || size > bytes.length ? `${shown} …` : shown;
}

/** `host/path` of a stream URL, without scheme or query. */
export function streamLabel(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === '/' ? '' : u.pathname;
    return `${u.host}${path}`;
  } catch {
    return url;
  }
}

export function kindLabel(kind: StreamInfo['kind']): string {
  return kind === 'websocket' ? 'WS' : kind === 'eventsource' ? 'SSE' : 'fetch';
}

/** The backend refuses with "reload the tab" when capture is not running on the page. */
export function needsReload(error: unknown): boolean {
  return /reload the tab/i.test(typeof error === 'string' ? error : error instanceof Error ? error.message : String(error));
}
