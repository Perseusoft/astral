package tech.perseusoft.astral.ui.theme

import androidx.compose.ui.unit.dp
import tech.perseusoft.astral.layout.PanelLayout

/**
 * Spacing and target sizes.
 *
 * The two spacing values are not new numbers: [gap] and [edge] are
 * [PanelLayout.GAP] and [PanelLayout.EDGE], converted. Having the Compose
 * padding and the layout arithmetic read from one constant is what stops a
 * panel's visual gutter from drifting away from the gap the grid was computed
 * with — which would show up as panels that are 16dp apart in theory and 12dp
 * apart on screen.
 */
object AstralDimens {
    /** Between two panels, and between a panel and its pane edge. */
    val gap = PanelLayout.GAP.dp

    /** Inset from a pane edge. */
    val edge = PanelLayout.EDGE.dp

    /** Inside a panel, between its border and its content. */
    val panelPadding = 14.dp

    /**
     * `--shadow-panel` from `index.css`, as elevation.
     *
     * The CSS is `0 8px 32px rgba(0,0,0,0.12)` light and `0.5` alpha dark; 8dp
     * is its y-offset and the value Compose's elevation curve puts closest to
     * that spread. It is not decoration: it and the border are the only things
     * separating a light-theme panel from the canvas, because in light mode
     * `panelBg` composites to exactly `bg` (see Color.kt). Without it a panel
     * in light mode is an outline with nothing behind it.
     */
    val panelElevation = 8.dp

    val panelCorner = 14.dp
    val controlCorner = 10.dp

    /**
     * The floor for anything tappable.
     *
     * 48dp is the Android accessibility minimum and it is a floor, not a
     * suggestion: below it the error rate for users with motor impairments
     * climbs sharply, and it is also roughly the size of an adult fingertip.
     * Applied through `Modifier.minimumInteractiveComponentSize()` or an
     * explicit `sizeIn` on every clickable in this app — including the small
     * icon buttons in a panel header, which are drawn at 20dp and padded out to
     * 48dp of touch area. A 20dp icon with a 20dp target is the single most
     * common accessibility defect in Compose code.
     */
    val minTouchTarget = 48.dp

    /** Panel header strip — matches the desktop's hardcoded 36px. */
    val panelHeader = PanelLayout.MINIMIZED_HEIGHT.dp

    val iconSmall = 20.dp
    val iconMedium = 24.dp
}
