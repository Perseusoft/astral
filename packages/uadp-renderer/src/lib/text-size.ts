import { TextSizeSchema, type TextSize } from '@astral/uadp-core';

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

/** The `--font-*` overrides for a text size; empty at `normal`. */
export function textSizeVars(value: string | null | undefined): Record<string, string> {
  const size = resolveTextSize(value);
  if (size === DEFAULT_TEXT_SIZE) return {};
  const k = BASE_PX[size] / NORMAL_PX;
  const out: Record<string, string> = {};
  for (const [name, px] of Object.entries(NORMAL_TOKENS)) {
    out[name] = `${Math.round(px * k * 10) / 10}px`;
  }
  return out;
}
