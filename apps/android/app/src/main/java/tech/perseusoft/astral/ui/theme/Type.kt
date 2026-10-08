package tech.perseusoft.astral.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * Astral's type scale, from `apps/desktop/src/index.css`.
 *
 * Every size is `sp`, never `dp`. That is the Android equivalent of Dynamic
 * Type and it is the single most load-bearing accessibility decision in this
 * file: `sp` scales with the user's font-size preference and `dp` does not, so
 * a `dp` text size is a text size a low-vision user cannot change. There is no
 * exception for "it breaks the layout at 200%" — the layout is the thing that
 * has to give, and the panel arithmetic in `layout/` has the room because its
 * floors (360dp wide, 300dp tall) were set for readability in the first place.
 *
 * The desktop's px values are carried over as sp 1:1. px and sp are not the same
 * unit, but the desktop's 14px body at its default zoom and Android's 14sp body
 * at 1.0 font scale land within a point of each other on the devices Astral
 * targets, and keeping the numbers identical means the two scales stay
 * comparable when either moves.
 *
 * The typeface is a known gap, stated rather than hidden: the desktop
 * self-hosts Space Grotesk and JetBrains Mono from `node_modules`, which ship
 * woff/woff2 only. Compose needs ttf/otf, so there is nothing to vendor from
 * this repo today and this file uses the platform sans. See `apps/android/README.md`.
 */
private val AstralSans = FontFamily.Default
private val AstralMono = FontFamily.Monospace

val AstralTypography = Typography(
    // --font-display: 22px
    headlineMedium = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.Bold,
        fontSize = 22.sp,
        lineHeight = 26.sp, // --line-height-tight 1.2
        letterSpacing = (-0.22).sp, // --letter-spacing-tight -0.01em at 22sp
    ),
    // --font-h1: 18px
    titleLarge = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.Bold,
        fontSize = 18.sp,
        lineHeight = 22.sp,
        letterSpacing = (-0.18).sp, // -0.01em at 18sp
    ),
    // --font-h2: 16px
    titleMedium = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 24.sp,
    ),
    // --font-body: 14px
    bodyLarge = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.Light,
        fontSize = 14.sp,
        lineHeight = 21.sp, // --line-height-base 1.5
    ),
    bodyMedium = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 21.sp,
    ),
    // --font-small: 12px
    bodySmall = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 18.sp,
    ),
    // --font-caption: 11px
    labelSmall = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.Medium,
        fontSize = 11.sp,
        lineHeight = 16.sp,
        letterSpacing = 0.22.sp, // --letter-spacing-wide 0.02em at 11sp
    ),
    labelLarge = TextStyle(
        fontFamily = AstralSans,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
)

/** Monospace for anything the protocol emits verbatim: ids, types, cursors. */
val AstralMonoStyle = TextStyle(
    fontFamily = AstralMono,
    fontWeight = FontWeight.Medium,
    fontSize = 12.sp,
    lineHeight = 18.sp,
)
