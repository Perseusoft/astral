import { TextSizeSchema, type TextSize } from '@astral/uadp-core';
import { CLIENT_THEME_FLOOR } from './service-theme';

/**
 * The user's text size for UADP content, as the base of the type scale.
 *
 * `normal` is Astral's own scale (`index.css`: body 14px) and emits nothing, so a
 * user who never touches the setting gets byte-identical output. Every other
 * step multiplies the same six tokens by `base / 14` inside the themed region
 * only; app chrome keeps the `:root` values.
 */
export const TEXT_SIZES: readonly TextSize[] = TextSizeSchema.options;

export const DEFAULT_TEXT_SIZE: TextSize = 'normal';

const NORMAL_PX = 14;

const BASE_PX: Record<TextSize, number> = {
  'x-small': 12,
  small: 13,
  normal: NORMAL_PX,
  large: 16,
  'x-large': 18,
};

/** Astral's `:root` type tokens at `normal` (index.css). */
const NORMAL_TOKENS: Record<string, number> = {
  '--font-caption': 11,
  '--font-small': 12,
  '--font-body': 14,
  '--font-h2': 16,
  '--font-h1': 18,
  '--font-display': 22,
};

/** Never trust a stored or synced value: anything unknown is `normal`. */
export function resolveTextSize(value: string | null | undefined): TextSize {
  const parsed = TextSizeSchema.safeParse(value);
  return parsed.success ? parsed.data : DEFAULT_TEXT_SIZE;
}

/** The base (body) size in px for a text size. */
export function textSizeBasePx(value: string | null | undefined): number {
  return BASE_PX[resolveTextSize(value)];
}

/** The multiplier on every hard-coded size: `base / 14`, so `normal` is exactly 1. */
export function textScale(value: string | null | undefined): number {
  return BASE_PX[resolveTextSize(value)] / NORMAL_PX;
}

/**
 * The overrides for a text size; empty at `normal`.
 *
 * `--uadp-text-scale` is what every `calc(Npx * var(--uadp-text-scale, 1))` in the
 * renderer reads, `font-size` makes text with no size of its own follow, and the
 * `--font-*` tokens are clamped to the client floor (10px..34px).
 */
export function textSizeVars(value: string | null | undefined): Record<string, string> {
  const size = resolveTextSize(value);
  if (size === DEFAULT_TEXT_SIZE) return {};
  const k = textScale(size);
  const out: Record<string, string> = {
    '--uadp-text-scale': String(Math.round(k * 10000) / 10000),
    'font-size': `calc(${NORMAL_PX}px * var(--uadp-text-scale, 1))`,
  };
  for (const [name, px] of Object.entries(NORMAL_TOKENS)) {
    const v = Math.min(
      CLIENT_THEME_FLOOR.font_px_max,
      Math.max(CLIENT_THEME_FLOOR.font_px_min, Math.round(px * k * 10) / 10),
    );
    out[name] = `${v}px`;
  }
  return out;
}
