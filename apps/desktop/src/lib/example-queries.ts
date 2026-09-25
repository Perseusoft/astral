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
import { t } from '../i18n';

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

/** Service id → color + glyph. Never translated. */
const EXAMPLE_CHIPS: ReadonlyArray<Pick<ExampleQuery, 'service' | 'color' | 'glyph'>> = [
  { service: "stream",  color: "#ef4444", glyph: "▶" },
  { service: "herald",  color: "#2dd4bf", glyph: NewspaperIcon },
  { service: "market",  color: "#f59e0b", glyph: ShoppingCartIcon },
  { service: "lyra",    color: "#ec4899", glyph: "♫" },
  { service: "nova",    color: "#3b82f6", glyph: "#" },
  { service: "orbit",   color: "#34d399", glyph: "$" },
  { service: "echo",    color: "#818cf8", glyph: MailIcon },
  { service: "atlas",   color: "#38bdf8", glyph: CalendarIcon },
  { service: "flame",   color: "#f97316", glyph: UtensilsIcon },
  { service: "compass", color: "#a3e635", glyph: "◎" },
];

/**
 * Reactive: the chips, with label and query in the active UI language.
 *
 * Deliberately a function, not a const — the strings come from `t()` and must
 * be re-read when the user switches language. The canonical English text lives
 * in `i18n/en.ts` under `example.<service>.{label,query}`; that is what the
 * gateway e2e CASES list must stay in sync with.
 */
export function exampleQueries(): ExampleQuery[] {
  return EXAMPLE_CHIPS.map((chip) => ({
    ...chip,
    label: t(`example.${chip.service}.label`),
    query: t(`example.${chip.service}.query`),
  }));
}
