import { vendorOf } from './model-vendor';

/**
 * Small colored letter badge for a slug, used wherever a mark is needed and
 * there is no artwork for it: the compact model picker pill, the input bar, and
 * the streaming menu's rows.
 *
 * Reached through `lib/provider-mark.ts`, which is the one resolver — see that
 * file's header for why there is only one.
 */
export interface ProviderBadge {
  letter: string;
  color: string;
}

/**
 * Brand colours, hand-picked, for the slugs that have one.
 *
 * ## Why a streaming brand is in the same table as an LLM vendor
 *
 * Because the alternative was a second mechanism. `providerMark` →
 * `providerBadge` → this table is the app's only coloured-mark path, the
 * streaming menu already draws its rows through it, and the fix those rows
 * needed was *this table having an entry for them*. `provider-mark.ts` exists
 * precisely because two mark mechanisms disagreed on screen once already; a
 * third would be the same bug with a longer changelog.
 *
 * ## The defect the streaming half of this table fixes
 *
 * Without an entry, a slug falls to `hashColor`, which picks a hue off a string
 * hash. So the menu rendered Netflix as a **purple N**, Prime Video as a
 * **green P** and Disney+ as a **magenta D**. In a menu whose entire job is
 * letting someone find a brand at a glance, a wrong-coloured initial is worse
 * than no colour at all: people scan for Netflix red, and a purple square
 * actively costs them the scan. Deterministic and stable, as `hashColor`
 * promises, and still wrong.
 *
 * ## What is NOT done here, on purpose
 *
 * No brand's artwork is fetched from the brand's own server. A favicon
 * hotlinked on every paint is a request to Netflix on every ⌘J. Where a
 * streaming brand has real artwork it is a bundled Simple Icons path in
 * `provider-logos.tsx` (CC0, offline, drawn on top of *this* colour); where it
 * does not — Disney+ and Prime Video, see `WITHOUT_ARTWORK` there — the brand's
 * own colour behind its own initial is the honest version: recognisable,
 * offline, nothing claimed.
 *
 * The gateway's `POST /v1/mark/resolve` was considered and does not fit. It
 * fetches a logo from a UADP service's declared `mark_path` — it needs a
 * manifest, and it is a request to the service's own server. Netflix publishes
 * no UADP manifest and this is exactly the hotlink that was ruled out.
 *
 * ## Contrast
 *
 * The caller draws the glyph in `providerMark(...).ink`, which is white unless
 * white fails on this colour (Prime Video and Crunchyroll). Apple TV+ is
 * near-black rather than `#000`, and the mark is drawn with a hairline ring (`ConnectorsMenu`'s `Mark`)
 * so a near-black or a very light square is still a square on a dark or light
 * background.
 */
const KNOWN: Record<string, ProviderBadge> = {
  // ── LLM vendors ───────────────────────────────────────────────────────────
  openai: { letter: 'O', color: '#10A37F' },
  anthropic: { letter: 'A', color: '#D97757' },
  google: { letter: 'G', color: '#4285F4' },
  'meta-llama': { letter: 'L', color: '#0668E1' },
  meta: { letter: 'M', color: '#0668E1' },
  deepseek: { letter: 'D', color: '#536DFE' },
  xai: { letter: 'X', color: '#000000' },
  'x-ai': { letter: 'X', color: '#000000' },
  mistral: { letter: 'M', color: '#FF7000' },
  mistralai: { letter: 'M', color: '#FF7000' },
  qwen: { letter: 'Q', color: '#615CED' },
  cohere: { letter: 'C', color: '#39594D' },
  perplexity: { letter: 'P', color: '#1FB8CD' },

  // ── Streaming brands ──────────────────────────────────────────────────────
  // Keyed by `StreamingService.id`, which is what `ConnectorsMenu` seeds the
  // mark from. `streaming-services.test.ts` asserts every one of the eight has
  // an entry here, so adding a service and forgetting its colour fails the
  // suite rather than shipping a hash-coloured letter.
  netflix: { letter: 'N', color: '#E50914' },
  'prime-video': { letter: 'P', color: '#00A8E1' },
  'disney-plus': { letter: 'D', color: '#0063E5' },
  // HBO Max: the one hex below I could not verify against live brand usage from
  // this machine (no network). The brand has moved twice — HBO Max → Max (2023,
  // a blue) → HBO Max again (2025) — so if it looks wrong on screen, this is
  // the line to correct, and it is the only streaming entry with that caveat.
  'hbo-max': { letter: 'H', color: '#6B2BD6' },
  // Apple TV+ is black. Near-black rather than `#000` so the square reads as a
  // square against a dark background even before the ring.
  'apple-tv-plus': { letter: 'A', color: '#16161A' },
  crunchyroll: { letter: 'C', color: '#F47521' },
  youtube: { letter: 'Y', color: '#FF0000' },
  twitch: { letter: 'T', color: '#9146FF' },
};

/**
 * Deterministic fallback color for slugs we haven't hand-picked a brand color
 * for.
 *
 * Load-bearing and staying: OpenRouter's catalogue runs to hundreds of models
 * across more vendors than anyone is going to pick a colour for, and a vendor
 * with no entry must still get a stable, recognisable mark rather than a blank
 * square. What it must *not* be used for is a short, fixed, user-facing list of
 * brands — that is the Netflix-is-purple defect, and `KNOWN` is the answer.
 */
function hashColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 55%, 42%)`;
}

/** Whether a hand-picked brand colour exists for this slug. */
export function hasBrandColor(slug: string): boolean {
  return Object.prototype.hasOwnProperty.call(KNOWN, vendorOf(slug));
}

export function providerBadge(modelId: string): ProviderBadge {
  const vendor = vendorOf(modelId);
  if (KNOWN[vendor]) return KNOWN[vendor];
  return { letter: vendor.charAt(0).toUpperCase() || '?', color: hashColor(vendor || '?') };
}
