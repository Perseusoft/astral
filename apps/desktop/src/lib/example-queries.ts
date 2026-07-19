/**
 * Canonical example queries — one per UADP service — that the chat empty
 * state surfaces as clickable suggestion chips.
 *
 * These are the same queries the e2e test suite uses to verify each
 * provider can route to the expected service (see
 * packages/astral-gateway/tests/e2e-providers.ts). Keep them in sync:
 * if a query here changes, update the test file's CASES list too.
 */

import type { Component } from 'solid-js';
import type { IconProps } from './icons';
import { NewspaperIcon, ShoppingCartIcon, MailIcon, CalendarIcon, UtensilsIcon } from './icons';

export interface ExampleQuery {
  /** Target UADP service id — used for color + label. */
  service: string;
  /** Short label shown on the chip (user-facing). */
  label: string;
  /** Full query sent to the gateway when the chip is clicked. */
  query: string;
  /** Accent color (matches UADP_SERVICES[].color in uadp-core). */
  color: string;
  /** Glyph shown in the chip — a plain symbol, or an icon component. */
  glyph: string | Component<IconProps>;
}

export const EXAMPLE_QUERIES: ExampleQuery[] = [
  { service: "stream",  label: "Videos",       query: "videos about macbook pro",            color: "#ef4444", glyph: "▶" },
  { service: "herald",  label: "News & blogs", query: "blogs about ai regulation",            color: "#2dd4bf", glyph: NewspaperIcon },
  { service: "market",  label: "Shopping",     query: "buy a new macbook pro",                color: "#f59e0b", glyph: ShoppingCartIcon },
  { service: "lyra",    label: "Music",        query: "playlist of chill music for coding",   color: "#ec4899", glyph: "♫" },
  { service: "nova",    label: "Social",       query: "trending tweets about react",          color: "#3b82f6", glyph: "#" },
  { service: "orbit",   label: "Banking",      query: "show me my bank balance",              color: "#34d399", glyph: "$" },
  { service: "echo",    label: "Email",        query: "check my email inbox",                 color: "#818cf8", glyph: MailIcon },
  { service: "atlas",   label: "Calendar",     query: "events on my calendar this week",      color: "#38bdf8", glyph: CalendarIcon },
  { service: "flame",   label: "Food",         query: "food delivery restaurants near me",    color: "#f97316", glyph: UtensilsIcon },
  { service: "compass", label: "Maps",         query: "directions to downtown",               color: "#a3e635", glyph: "◎" },
];
