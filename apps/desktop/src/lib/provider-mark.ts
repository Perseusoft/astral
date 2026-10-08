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
  /** The vendor slug the mark was resolved from, tilde already stripped. */
  vendor: string;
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
  return {
    ...(logo ? { logo } : {}),
    badge,
    color: logo?.color ?? badge.color,
    vendor,
  };
}
