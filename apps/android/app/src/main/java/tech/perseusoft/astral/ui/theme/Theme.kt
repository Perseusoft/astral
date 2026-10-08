package tech.perseusoft.astral.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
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
 */
private fun AstralColors.toMaterialScheme(darkTheme: Boolean) = if (darkTheme) {
    darkColorScheme(
        primary = accent,
        onPrimary = Color(0xFF0A0A14),
        primaryContainer = accentBg,
        onPrimaryContainer = accentText,
        secondary = horizon,
        onSecondary = Color(0xFF0A0A14),
        background = bg,
        onBackground = textPrimary,
        surface = bg,
        onSurface = textPrimary,
        surfaceVariant = surface2,
        onSurfaceVariant = textSecondary,
        outline = borderDefault,
        outlineVariant = borderSubtle,
        error = red,
        onError = Color.White,
    )
} else {
    lightColorScheme(
        primary = accent,
        onPrimary = Color(0xFF0A0A14),
        primaryContainer = accentBg,
        onPrimaryContainer = accentText,
        secondary = horizon,
        onSecondary = Color.White,
        background = bg,
        onBackground = textPrimary,
        surface = bg,
        onSurface = textPrimary,
        surfaceVariant = surface2,
        onSurfaceVariant = textSecondary,
        outline = borderDefault,
        outlineVariant = borderSubtle,
        error = red,
        onError = Color.White,
    )
}
