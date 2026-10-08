package tech.perseusoft.astral.ui.theme

import androidx.compose.ui.graphics.Color

/**
 * Astral's palette, transcribed from `apps/desktop/src/index.css`.
 *
 * Every value below is the same value that file declares — dark from `:root`,
 * light from `[data-theme="light"]`. Nothing was re-picked, re-tuned or
 * "adapted for mobile", because the light values in particular were derived by
 * measurement rather than by eye: that file's comment records that the previous
 * light set measured 2.33:1 to 4.14:1 and failed WCAG AA nearly everywhere, and
 * that `styles/theme-contrast.test.ts` re-measures them from the CSS. Choosing
 * a different orange here would quietly reintroduce a bug somebody already paid
 * to find.
 *
 * The CSS uses `rgba(255,255,255,0.04)` for surfaces — alpha over the base
 * rather than an opaque mix — and that is kept, because Compose composites it
 * the same way and the raised surfaces are what the desktop's contrast test
 * measures against.
 *
 * Two roles that are not interchangeable, restated from the CSS so nobody has
 * to go and read it to find out why `accent` must not be used as text:
 *
 *  * [AstralColors.accent] / [AstralColors.amber] / [AstralColors.tangerine]
 *    are FILLS (3:1 floor). In light mode they stop just short of where the
 *    dark ink printed on the primary button's gradient would break.
 *  * [AstralColors.accentText] is the TEXT one (4.5:1 floor). Any accent-
 *    coloured string uses it. No single value satisfies both floors, which is
 *    why there are two tokens and not one.
 */
data class AstralColors(
    val bg: Color,
    val surface1: Color,
    val surface2: Color,
    val panelBg: Color,
    val borderSubtle: Color,
    val borderDefault: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val textGhost: Color,
    val accent: Color,
    val accentBg: Color,
    val accentText: Color,
    val amber: Color,
    val tangerine: Color,
    val horizon: Color,
    val green: Color,
    val red: Color,
    val inputBgRest: Color,
    val inputBgHover: Color,
    val inputBgFocused: Color,
    val inputBorderRest: Color,
    val inputBorderDefault: Color,
    val inputBorderFocused: Color,
    val isLight: Boolean,
)

/** `:root` in `index.css` — Astral's dark theme, which is its default. */
val AstralDarkColors = AstralColors(
    bg = Color(0xFF0A0A14),
    surface1 = Color.White.copy(alpha = 0.04f),
    surface2 = Color.White.copy(alpha = 0.07f),
    // Opaque, where the CSS is 92%. The desktop buys that translucency with
    // `--panel-blur: blur(24px) saturate(140%)`, a backdrop filter Compose has
    // no equivalent for here; ported without it, the alpha is not glass, it is
    // just bleed. Running the stacked fallback on a 360dp phone showed three
    // panel headers reading through one another. The colour is the CSS's own
    // rgb base, so nothing was re-picked — only the alpha the blur paid for.
    panelBg = Color(0xFF0E0A18),
    borderSubtle = Color.White.copy(alpha = 0.06f),
    borderDefault = Color.White.copy(alpha = 0.10f),
    textPrimary = Color.White,
    textSecondary = Color.White.copy(alpha = 0.75f),
    textMuted = Color.White.copy(alpha = 0.45f),
    textGhost = Color.White.copy(alpha = 0.30f),
    accent = Color(0xFFFF7A3D),
    accentBg = Color(0xFFFF7A3D).copy(alpha = 0.12f),
    accentText = Color(0xFFFFB84D),
    amber = Color(0xFFFFB84D),
    tangerine = Color(0xFFFF7A3D),
    horizon = Color(0xFF00C9DB),
    green = Color(0xFF1D9E75),
    red = Color(0xFFE24B4A),
    inputBgRest = Color.White.copy(alpha = 0.03f),
    inputBgHover = Color.White.copy(alpha = 0.05f),
    inputBgFocused = Color.White.copy(alpha = 0.07f),
    inputBorderRest = Color.White.copy(alpha = 0.08f),
    inputBorderDefault = Color.White.copy(alpha = 0.12f),
    inputBorderFocused = Color(0xFFFF7A3D).copy(alpha = 0.4f),
    isLight = false,
)

/** `[data-theme="light"]` in `index.css`. */
val AstralLightColors = AstralColors(
    bg = Color(0xFFF5F5F7),
    surface1 = Color.Black.copy(alpha = 0.03f),
    surface2 = Color.Black.copy(alpha = 0.06f),
    // rgba(245,245,247,0.94) over --bg (#f5f5f7) composites to exactly
    // #f5f5f7, so the desktop's light panel really is the canvas colour and is
    // separated from it by border, blur and shadow alone. Here the blur is
    // gone, which is why `--shadow-panel` is ported too (AstralDimens.panelElevation).
    panelBg = Color(0xFFF5F5F7),
    borderSubtle = Color.Black.copy(alpha = 0.06f),
    borderDefault = Color.Black.copy(alpha = 0.12f),
    textPrimary = Color.Black.copy(alpha = 0.87f),
    textSecondary = Color.Black.copy(alpha = 0.55f),
    textMuted = Color.Black.copy(alpha = 0.35f),
    textGhost = Color.Black.copy(alpha = 0.18f),
    accent = Color(0xFFC45B24),
    accentBg = Color(0xFFC45B24).copy(alpha = 0.10f),
    accentText = Color(0xFFA54C1C),
    amber = Color(0xFFA46F1E),
    tangerine = Color(0xFFC45B24),
    horizon = Color(0xFF00707C),
    green = Color(0xFF0B744F),
    red = Color(0xFFC32828),
    inputBgRest = Color.Black.copy(alpha = 0.02f),
    inputBgHover = Color.Black.copy(alpha = 0.04f),
    inputBgFocused = Color.Black.copy(alpha = 0.06f),
    inputBorderRest = Color.Black.copy(alpha = 0.08f),
    inputBorderDefault = Color.Black.copy(alpha = 0.12f),
    inputBorderFocused = Color(0xFFC45B24).copy(alpha = 0.4f),
    isLight = true,
)
