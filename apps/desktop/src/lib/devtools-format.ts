/**
 * Small formatters the DevTools drawer's pure modules share
 * (`lib/devtools.ts`, `lib/devtools-perf.ts`). A leaf: no imports from either,
 * so the two never import each other in a cycle.
 */

import { formatNumber } from './format-locale';

/** `812 B`, `14.2 kB`, `3.1 MB` (decimal units, like browsers show). */
export function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return '—';
  if (n < 1000) return `${Math.round(n)} B`;
  if (n < 1_000_000) return `${formatNumber(n / 1000, { maximumFractionDigits: 1 })} kB`;
  return `${formatNumber(n / 1_000_000, { maximumFractionDigits: 1 })} MB`;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** `10:42:03` in local time, 24h. */
export function formatClock(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** `10:42:03.120`, for hover titles. */
export function formatClockMs(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${formatClock(ts)}.${pad(d.getMilliseconds(), 3)}`;
}
