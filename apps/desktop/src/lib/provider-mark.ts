import { vendorOf } from './model-vendor';
import { logoForVendor, type ProviderLogo } from './provider-logos';
import { providerBadge, type ProviderBadge } from './provider-icon';

/**
 * One answer to "what mark goes next to this model id".
 *
 * ## Why this file exists
 *
 * There were two systems and they disagreed on screen. `provider-logos.tsx`
 * holds real vendor artwork; `provider-icon.ts` builds a coloured initial.
 * `ModelPickerDialog` composed them through `vendorOf`, so the dialog drew the
 * DeepSeek whale. The input bar composed them itself — and extracted the vendor
 * with `choice().split('/')[0]` instead of `vendorOf(choice())`.
 *
 * That one difference is the blue "D" in the bug report. OpenRouter's floating
 * aliases are named `~vendor/model-latest`, so the picked id was
 * `~deepseek/deepseek-flash-latest` and a bare split on `/` produced the vendor
 * `~deepseek` — which has no logo, because no such company exists. The fallback
 * then ran `providerBadge`, which DOES call `vendorOf`, resolved `deepseek`
 * correctly, and drew a letter. So the two surfaces were looking at the same
 * model through the same two tables and the picker found the artwork while the
 * input bar found a letter.
 *
 * Composing it once is the fix. Both surfaces now call this, and the tilde is
 * stripped in exactly one place.
 *
 * ## The letter badge stays
 *
 * It is not a leftover. OpenRouter's catalogue runs to hundreds of models
 * across more vendors than anyone is going to draw, and the logo set covers
 * eight of them. A vendor with no artwork must still get a recognisable,
 * stable, coloured mark rather than a blank square — so `letter` and `color`
 * are always present, and `logo` is the upgrade when there is one.
 */
export interface ProviderMark {
  /** Real vendor artwork, when the set covers this vendor. */
  logo?: ProviderLogo;
  /** Always present: the fallback initial, for the vendors with no artwork. */
  badge: ProviderBadge;
  /** The background to draw. The logo's brand colour wins when there is a logo. */
  color: string;
  /**
   * What to draw the letter (or the glyph) in: white, or near-black.
   *
   * Picked per mark rather than hardcoded white at each call site, which is
   * what the surfaces used to do. Several real brand colours are too light to
   * carry white text — Prime Video's `#00A8E1` is 2.73:1 against white and
   * Crunchyroll's `#F47521` is 2.83:1, both well under any legibility floor —
   * and the fix is not to distort the brand colour, it is to flip the ink.
   * Against those two, near-black scores 7.69:1 and 7.41:1.
   *
   * Near-black rather than pure black so the glyph sits in the same visual
   * family as the app's text, which is never `#000` either.
   *
   * **It governs the glyph too, letter or logo.** `provider-logos.tsx` draws
   * every path in `currentColor`, and a surface sets `color: mark.ink`, so a
   * logo on a tile is inked by exactly this decision. One rule rather than a
   * second one for artwork: the legibility question — "is a white shape
   * readable on this colour" — is the same question whether the shape is a C or
   * Crunchyroll's moon, and 3:1 is also WCAG's floor for non-text graphics
   * (1.4.11). Crunchyroll is the one tile where this flips a logo dark; Prime
   * Video flips too but has no artwork (see `WITHOUT_ARTWORK`), so it is still
   * a letter.
   *
   * Surfaces that hardcode `color: '#fff'` instead (the model picker, the
   * input bar, the OpenRouter settings list) draw their logos white exactly as
   * before; they are LLM-vendor surfaces and that is their pre-existing state.
   */
  ink: string;
  /** The vendor slug the mark was resolved from, tilde already stripped. */
  vendor: string;
}

/** The two inks a mark can be drawn in. */
const LIGHT_INK = '#FFFFFF';
const DARK_INK = '#101014';

/**
 * WCAG relative luminance. The one piece of colour arithmetic in this file, and
 * it is here rather than in `provider-icon.ts` because that file is a data
 * table and this one is the resolver that has to make a decision.
 */
function luminance(hex: string): number {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  // A non-hex colour (an `hsl(...)` from `hashColor`, or a CSS variable) cannot
  // be measured here. White is the safe answer: `hashColor` fixes lightness at
  // 42%, which carries white text, and that is every colour this branch sees.
  if (!match) return 0;
  const channels = [0, 2, 4].map((i) => parseInt(match[1]!.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

/**
 * The minimum contrast a mark's glyph must have against its background.
 *
 * 3:1 — WCAG AA for large and bold text, which is what a 700-weight glyph
 * centred in a 22px chip is. Not 4.5: that would push YouTube's `#FF0000`
 * (4.00:1 under white) to a dark letter, and every YouTube mark in the world is
 * a white glyph on red.
 */
const MIN_CONTRAST = 3;

/**
 * White, unless white is not readable on this colour.
 *
 * Deliberately **not** "whichever of the two scores higher". That rule is more
 * contrast-optimal and looks wrong: YouTube red measures 4.00:1 under white and
 * 5.25:1 under near-black, so the optimal rule draws a *black* Y on YouTube red
 * — which nobody has ever seen, because the brand is a white glyph on red, and
 * a mark whose job is instant recognition should not win a contrast argument by
 * looking like a different brand.
 *
 * So white is the default, and the flip happens only where white genuinely
 * fails: Prime Video's `#00A8E1` at 2.73:1 and Crunchyroll's `#F47521` at
 * 2.83:1. Both are unreadable in white and both are comfortable in near-black.
 */
export function inkFor(background: string): string {
  const l = luminance(background);
  const onWhite = 1.05 / (l + 0.05);
  return onWhite >= MIN_CONTRAST ? LIGHT_INK : DARK_INK;
}

/**
 * Resolve the mark for an OpenRouter model id.
 *
 * Accepts the plain form (`deepseek/deepseek-chat`), the alias form
 * (`~deepseek/deepseek-flash-latest`), a bare vendor name, and an empty
 * string — which is "Auto", and still answers rather than throwing, because a
 * caller rendering a mark has no better move than drawing something.
 */
export function providerMark(modelId: string): ProviderMark {
  const vendor = vendorOf(modelId);
  const logo = logoForVendor(vendor);
  const badge = providerBadge(modelId);
  const color = logo?.color ?? badge.color;
  return {
    ...(logo ? { logo } : {}),
    badge,
    color,
    ink: inkFor(color),
    vendor,
  };
}
