/**
 * Dates, numbers and money in the language the user chose.
 *
 * The app had two habits, both wrong in the same way: a hardcoded `'es-MX'`
 * (from when the demo data was Mexican) and a hardcoded `'en'`, sprinkled
 * through the panels. Both ignore the one setting the user actually made, so a
 * Spanish UI showed `Mar 3` and an English UI showed `1.234,56`. Worse, `es-MX`
 * on a currency amount is a claim about the number's format that nobody checked
 * against the currency it came with.
 *
 * `localeTag()` is the single answer to "what locale is this user in", derived
 * from the language store — the same source as `t()`, the speech tag and the TTS
 * voice. Formatting a value is then one call that cannot forget it.
 *
 * What this does NOT do is convert. A price of 1 200 USD is 1 200 USD in every
 * language; only its separators and the position of the symbol move.
 */

import { languageDefFor, language } from '../store/language';

/**
 * BCP-47 tag for `Intl`. Taken from the language definition's speech tag
 * (`en-US`, `es-ES`), which is already the regional choice the product makes —
 * there is no second setting for "date region", and inventing one would be a
 * setting nobody asked for.
 */
export function localeTag(code: string = language()): string {
  return languageDefFor(code).speechLang;
}

/** Unix seconds OR milliseconds → a Date. Services send both; guess by magnitude. */
export function toDate(ts: number | string | Date | null | undefined): Date | null {
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (ts === null || ts === undefined || ts === '') return null;
  const n = typeof ts === 'number' ? ts : Number(ts);
  if (!Number.isFinite(n)) {
    const parsed = new Date(String(ts));
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  // Anything below ~1e12 is seconds (1e12 ms is 2001; 1e12 s is the year 33658).
  const date = new Date(n < 1e12 ? n * 1000 : n);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A date in the user's locale. Empty string for anything unparseable. */
export function formatDate(
  ts: number | string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' },
): string {
  const date = toDate(ts);
  if (!date) return '';
  try {
    return date.toLocaleDateString(localeTag(), options);
  } catch {
    return date.toLocaleDateString();
  }
}

/** A date and time in the user's locale. */
export function formatDateTime(
  ts: number | string | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string {
  const date = toDate(ts);
  if (!date) return '';
  try {
    return date.toLocaleString(localeTag(), options);
  } catch {
    return date.toLocaleString();
  }
}

/** A plain number in the user's locale. */
export function formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
  try {
    return new Intl.NumberFormat(localeTag(), options).format(value);
  } catch {
    return String(value);
  }
}

/**
 * An amount with its currency, in the user's locale.
 *
 * The currency comes from the data and is never assumed: `Intl` places the
 * symbol where the locale puts it and names the currency the data gave. Falling
 * back to a bare formatted number (rather than to a `$`) keeps the client from
 * inventing a currency the service never mentioned.
 */
export function formatMoney(
  value: number,
  currency?: string | null,
  options: Intl.NumberFormatOptions = {},
): string {
  if (!currency) return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2, ...options });
  try {
    return new Intl.NumberFormat(localeTag(), { style: 'currency', currency, ...options }).format(value);
  } catch {
    return `${formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  }
}
