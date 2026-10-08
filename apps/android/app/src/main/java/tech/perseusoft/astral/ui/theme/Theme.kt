package tech.perseusoft.astral.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/**
 * The tokens, in composition.
 *
 * Two layers, deliberately:
 *
 *  * [AstralTheme.colors] is Astral's own palette — twenty-odd named tokens
 *    that map one-to-one onto `index.css`. App code uses this. It exists because
 *    Material 3's scheme has no slot for `textGhost`, no distinction between a
 *    fill accent and a text accent, and no `panelBg`; flattening Astral's
 *    palette into `primary`/`secondary`/`tertiary` would lose the exact
 *    distinctions the desktop's contrast test was written to protect.
 *  * A derived [MaterialTheme] colour scheme, so that Material components
 *    (`TextField`, `Button`, ripples, the text selection handles) paint in
 *    Astral's colours rather than Material purple. Without it the theme is
 *    right everywhere except the parts the framework draws — which is the same
 *    failure the desktop had with `color-scheme`, where the platform-drawn
 *    `<option>` popup came out white on dark chrome.
 *
 * Dynamic colour is deliberately **not** used. Material You would repaint
 * Astral in the user's wallpaper colours, and Astral's accent is load-bearing
 * brand plus a measured contrast relationship with its own ink. Letting the
 * wallpaper choose it would break both.
 */
object AstralTheme {
    val colors: AstralColors
        @Composable @ReadOnlyComposable
        get() = LocalAstralColors.current

    val dimens: AstralDimens get() = AstralDimens
}

val LocalAstralColors = staticCompositionLocalOf { AstralDarkColors }

/**
 * @param darkTheme follows the system by default. The desktop additionally has
 *   its own in-app toggle (a user may run a dark Astral on a light OS), so this
 *   stays a parameter rather than reading the system unconditionally — the
 *   Settings toggle, when it arrives, passes a stored preference here and
 *   nothing else changes.
 */
@Composable
fun AstralTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val colors = if (darkTheme) AstralDarkColors else AstralLightColors

    CompositionLocalProvider(LocalAstralColors provides colors) {
        MaterialTheme(
            colorScheme = colors.toMaterialScheme(darkTheme),
            typography = AstralTypography,
            content = content,
        )
    }
}

/**
 * Astral's tokens projected onto Material's slots.
 *
 * `primary` is [AstralColors.accent] and `onPrimary` is Astral's near-black
 * ink, matching the desktop's primary Button which paints `#0a0a14` on an
 * accent gradient. That pairing is the reason the light accent stops where it
 * does (luminance >= 0.19), so inverting it here would break the measurement.
 *
 * Accent-coloured *text* comes from [AstralColors.accentText], which is why
 * `primary` is never used for a text colour in this app.
 *
 * **Every container slot is filled, including the ones this app never names.**
 * That is not completeness for its own sake. The first build of this file set
 * `primary` and `surface` and left the rest to Material's baseline, and running
 * it showed the selected tab in the bottom bar wearing a lilac `#E8DEF8` pill:
 * `NavigationBarItem` paints its indicator with `secondaryContainer`, which no
 * line of Astral code mentions and which therefore defaulted to Material purple.
 * The app was correct everywhere except the parts the framework draws.
 *
 * That is the same failure the desktop had with `color-scheme`, where the
 * platform-drawn `<option>` popup came out white over dark chrome while every
 * author-styled pixel looked right. The lesson is identical and worth stating
 * once in each codebase: a theme is not what you set, it is what is left unset.
 */
private fun AstralColors.toMaterialScheme(darkTheme: Boolean): ColorScheme {
    val ink = Color(0xFF0A0A14)
    val base = if (darkTheme) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = accent,
        onPrimary = ink,
        primaryContainer = accentBg,
        onPrimaryContainer = accentText,
        inversePrimary = accentText,

        secondary = horizon,
        onSecondary = if (darkTheme) ink else Color.White,
        // The selected-tab indicator, the selected rail item, assist chips.
        secondaryContainer = accentBg,
        onSecondaryContainer = accentText,

        tertiary = amber,
        onTertiary = ink,
        tertiaryContainer = accentBg,
        onTertiaryContainer = accentText,

        background = bg,
        onBackground = textPrimary,
        surface = bg,
        onSurface = textPrimary,
        surfaceVariant = surface2,
        onSurfaceVariant = textSecondary,
        // Material 3 tints elevated surfaces with `surfaceTint`, which defaults
        // to `primary`. Astral's accent is a strong orange, so an elevated
        // sheet would come out peach. Elevation here is expressed with the
        // panel's own border and blur, not with a tint.
        surfaceTint = Color.Transparent,
        surfaceContainerLowest = bg,
        surfaceContainerLow = surface1,
        surfaceContainer = surface1,
        surfaceContainerHigh = surface2,
        surfaceContainerHighest = surface2,
        inverseSurface = textPrimary,
        inverseOnSurface = bg,

        outline = borderDefault,
        outlineVariant = borderSubtle,
        scrim = Color.Black.copy(alpha = 0.5f),

        error = red,
        onError = Color.White,
        errorContainer = red.copy(alpha = 0.12f),
        onErrorContainer = red,
    )
}
