package tech.perseusoft.astral.layout

/**
 * Which way a hinge runs across the window.
 *
 * Mirrors `FoldingFeature.Orientation`, restated as a pure enum so the engine
 * and its tests do not depend on an Android artifact. VERTICAL means the fold
 * line is vertical, i.e. it separates *left* from *right* — this is the naming
 * androidx uses and it reads backwards the first time, so: VERTICAL hinge =>
 * side-by-side panes.
 */
enum class HingeOrientation { VERTICAL, HORIZONTAL }

/** Mirrors `FoldingFeature.State`. */
enum class HingeState { FLAT, HALF_OPENED }

/**
 * A fold, as the window sees it.
 *
 * [bounds] is in the same dp window-coordinate space as [WindowGeometry]. On a
 * true hinge (a Fold) the bounds have zero thickness on one axis and the fold is
 * a *line*; on a dual-screen device they have real thickness and the fold is a
 * *gap*. Both are handled by the same arithmetic because both are expressed as
 * a box content must not enter.
 *
 * [isSeparating] is androidx's own answer to "does this feature actually split
 * the window into two logical display areas". It is true for a half-opened
 * hinge, true for a flat hinge on a dual-screen device, and false for a flat
 * hinge on a single continuous display. It is not derivable from [state] alone,
 * which is exactly why it is reported separately and why this engine reads it
 * rather than inferring it.
 */
data class Hinge(
    val bounds: DpBox,
    val orientation: HingeOrientation,
    val state: HingeState,
    val isSeparating: Boolean,
)

/**
 * The measurement. Everything downstream is derived from this and nothing else.
 *
 * There is no device model here, no `isTablet`, no screen diagonal, no
 * `Configuration.smallestScreenWidthDp`. The window is what it is at this
 * instant: a tablet in split-screen produces a 320dp-wide [WindowGeometry] and
 * gets the layout a 320dp window deserves, and a phone in landscape produces a
 * wide short one and gets that.
 *
 * `folds` is a list because androidx reports a list; Astral only ever acts on
 * the one that separates the window (see [LayoutPlanner]), but discarding the
 * rest at measurement time would be throwing away information the engine is
 * better placed to judge.
 */
data class WindowGeometry(
    val widthDp: Int,
    val heightDp: Int,
    val folds: List<Hinge> = emptyList(),
) {
    val bounds: DpBox get() = DpBox(0, 0, widthDp, heightDp)
    val widthClass: AstralSizeClass get() = AstralSizeClass.ofWidth(widthDp)
    val heightClass: AstralSizeClass get() = AstralSizeClass.ofHeight(heightDp)

    /**
     * The one fold that splits this window, if any.
     *
     * Two filters, both load-bearing:
     *
     *  * `isSeparating` — a flat hinge on a continuous display is not a layout
     *    event. Splitting the UI across it would put a seam down the middle of
     *    a screen the user is holding as one screen.
     *  * *spans the window* — androidx reports feature bounds in window
     *    coordinates, and in multi-window the window may sit entirely on one
     *    side of the physical hinge, or straddle it off-centre. A feature that
     *    does not cross the window from edge to edge cannot divide it into two
     *    panes; treating it as if it did produces a pane of negative width. It
     *    is still an obstacle (see `LayoutPlan.forbidden`), just not a divider.
     *
     * When a device somehow reports several, the one with the largest span
     * wins; ordering is not guaranteed by the API and picking `first()` would
     * make the layout depend on an OEM's iteration order.
     */
    val separatingFold: Hinge?
        get() = folds
            .filter { it.isSeparating && it.spansFully(this) }
            .maxByOrNull { if (it.orientation == HingeOrientation.VERTICAL) it.bounds.height else it.bounds.width }
}

internal fun Hinge.spansFully(window: WindowGeometry): Boolean = when (orientation) {
    HingeOrientation.VERTICAL ->
        bounds.y <= 0 && bounds.bottom >= window.heightDp &&
            bounds.x > 0 && bounds.right < window.widthDp
    HingeOrientation.HORIZONTAL ->
        bounds.x <= 0 && bounds.right >= window.widthDp &&
            bounds.y > 0 && bounds.bottom < window.heightDp
}
