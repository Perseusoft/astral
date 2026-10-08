package tech.perseusoft.astral.layout

/**
 * The one place a layout decision is made.
 *
 * `plan(geometry)` is a pure function from a measurement to a [LayoutPlan], and
 * it is the only function in `apps/android` permitted to branch on a hinge, a
 * posture or a size class. Everything above it reads fields off the plan.
 *
 * That constraint is not stylistic. The failure mode it prevents is specific and
 * it is the one every Android app with foldable support eventually ships:
 *
 * ```kotlin
 * // the bug this package exists to make impossible
 * if (isTablet) TwoPane() else OnePane()
 * ```
 *
 * `isTablet` is wrong four ways at once — a tablet in split-screen is not one, a
 * phone in landscape may as well be, an unfolded Fold is one window and two
 * panes, and a desktop-windowed app is whatever the user dragged it to. Each
 * wrongness gets patched with its own special case until the layout is a pile of
 * device names. So: no device names anywhere, and one function that measures.
 *
 * Pure Kotlin. No Android imports in this file, and none anywhere else in this
 * package — `WindowGeometryAndroid.kt` holds the whole bridge and is the only
 * file in `layout/` that knows `android.*` exists. Every test in
 * `src/test/java/.../layout` therefore runs on the JVM in milliseconds, with
 * window sizes typed in by hand, which is the only way to assert what a Fold in
 * tabletop posture decides without owning a Fold.
 */
object LayoutPlanner {

    /**
     * The narrowest a pane may be and still be worth splitting the window for.
     *
     * Not [PanelLayout.MIN_COLUMN_WIDTH]: an open Pixel Fold is ~670dp wide and
     * its two pages are ~325dp each, so a 360dp floor would refuse to split the
     * one device the split exists for. 240dp is where a list row stops being
     * able to hold a title and a trailing control at an accessible text size —
     * below that a pane is a sliver and a single full-window layout is better
     * than two unusable halves.
     *
     * The same floor applies on the vertical axis for tabletop posture, where
     * it is generous: a 240dp control half comfortably holds a composer, a
     * suggestion row and a bottom bar.
     */
    const val MIN_PANE_DP = 240

    fun plan(geometry: WindowGeometry): LayoutPlan {
        val forbidden = geometry.folds
            .filter { it.isSeparating || it.hasThickness }
            .map { it.bounds }

        val fold = geometry.separatingFold
        val split = fold?.let { splitPanes(geometry, it) }

        return if (split == null) {
            // One continuous area. A phone, a tablet, a closed Fold, a flat Fold
            // on a continuous display, a window dragged to any size on a
            // desktop-mode launcher: all the same decision, taken from width.
            val pane = Pane(geometry.bounds, PaneRole.CONTENT, index = 0)
            LayoutPlan(
                geometry = geometry,
                posture = Posture.FLAT,
                panes = listOf(pane),
                forbiddenZones = forbidden,
                navigation = navigationFor(pane),
            )
        } else {
            LayoutPlan(
                geometry = geometry,
                posture = split.posture,
                panes = split.panes,
                forbiddenZones = forbidden,
                // The navigation goes wherever the hands are: the control pane
                // in tabletop posture, the first content pane otherwise.
                navigation = navigationFor(
                    split.panes.firstOrNull { it.role == PaneRole.CONTROL }
                        ?: split.panes.first(),
                ),
            )
        }
    }

    /**
     * Pick the navigation affordance for the pane that will hold it.
     *
     * The size class proposes and the column arithmetic vetoes. The veto is the
     * interesting half, and it came out of the numbers rather than out of taste:
     *
     * An 840dp window is `EXPANDED`, so the size class asks for a 240dp
     * drawer. That leaves 600dp of content, and 600dp holds **one** readable
     * column — two need `2 * 360 + 16 = 736`. The same window with an 80dp rail
     * leaves 760dp, which holds **two**. So the drawer, which exists to make a
     * large screen feel like a large screen, would have made an 840dp tablet
     * show exactly as many answers as a 360dp phone. The chrome would have
     * eaten the feature.
     *
     * Hence the rule: **navigation never costs a column.** A drawer is used
     * only where it is free, which works out to roughly 1370dp and up — a
     * tablet in landscape or a desktop-mode window. Nobody chose 1370; it is
     * what `3 * 360 + 2 * 16 + 240 + 2 * EDGE` comes to, and it will move on its
     * own if [PanelLayout.MIN_COLUMN_WIDTH] ever does.
     *
     * Deliberately one-directional: a rail is never upgraded to a drawer and a
     * bottom bar is never upgraded at all. Thumb reach is not a function of
     * column count, and a 500dp-wide window with a rail down the side is a
     * window whose primary navigation is out of reach of the hand holding it.
     */
    private fun navigationFor(pane: Pane): NavigationKind {
        val proposed = when (pane.widthClass) {
            AstralSizeClass.COMPACT -> NavigationKind.BOTTOM_BAR
            AstralSizeClass.MEDIUM -> NavigationKind.RAIL
            AstralSizeClass.EXPANDED -> NavigationKind.DRAWER
        }
        if (proposed != NavigationKind.DRAWER) return proposed
        return if (columnsBeside(pane, NavigationKind.DRAWER) < columnsBeside(pane, NavigationKind.RAIL)) {
            NavigationKind.RAIL
        } else {
            NavigationKind.DRAWER
        }
    }

    /** How many readable columns are left in [pane] once [nav] has its strip. */
    private fun columnsBeside(pane: Pane, nav: NavigationKind): Int {
        val remaining = (pane.bounds.width - nav.thicknessDp).coerceAtLeast(0)
        return PanelLayout.columnsThatFit(
            PanelLayout.usableRegion(DpBox(0, 0, remaining, pane.bounds.height)).width,
        )
    }

    private class Split(val posture: Posture, val panes: List<Pane>)

    /**
     * Carve the window either side of a separating fold.
     *
     * The panes are derived from the fold's *bounds*, not from the window's
     * midpoint, for two reasons that are easy to get wrong:
     *
     *  * A dual-screen hinge has real thickness and there are no pixels inside
     *    it. Splitting at the midpoint would put half a panel into a seam.
     *  * A hinge is not always centred, and on some devices the window is not
     *    centred on the hinge. Assuming symmetry produces one pane that is too
     *    wide and one that is clipped.
     *
     * Returns null when either half comes out below [MIN_PANE_DP], in which case
     * the caller lays out across the whole window. The fold stays in
     * `forbiddenZones` either way, so content still avoids it — the window is
     * simply not divided into panes by it.
     */
    private fun splitPanes(geometry: WindowGeometry, fold: Hinge): Split? = when (fold.orientation) {
        HingeOrientation.VERTICAL -> {
            val left = DpBox.ofEdges(0, 0, fold.bounds.x, geometry.heightDp)
            val right = DpBox.ofEdges(fold.bounds.right, 0, geometry.widthDp, geometry.heightDp)
            if (left.width < MIN_PANE_DP || right.width < MIN_PANE_DP) {
                null
            } else {
                // Both halves are pages of the same book: peers, both CONTENT.
                // HALF_OPENED is the posture the user is holding it in; a flat
                // separating hinge (dual screen) is SEPARATED and gets the same
                // geometry with no book metaphor attached to it.
                Split(
                    posture = if (fold.state == HingeState.HALF_OPENED) Posture.BOOK else Posture.SEPARATED,
                    panes = listOf(
                        Pane(left, PaneRole.CONTENT, index = 0),
                        Pane(right, PaneRole.CONTENT, index = 1),
                    ),
                )
            }
        }

        HingeOrientation.HORIZONTAL -> {
            val top = DpBox.ofEdges(0, 0, geometry.widthDp, fold.bounds.y)
            val bottom = DpBox.ofEdges(0, fold.bounds.bottom, geometry.widthDp, geometry.heightDp)
            if (top.height < MIN_PANE_DP || bottom.height < MIN_PANE_DP) {
                null
            } else if (fold.state == HingeState.HALF_OPENED) {
                // Tabletop. The top half is vertical and the bottom half is
                // under the user's hands; the roles are not interchangeable.
                Split(
                    posture = Posture.TABLETOP,
                    panes = listOf(
                        Pane(top, PaneRole.CONTENT, index = 0),
                        Pane(bottom, PaneRole.CONTROL, index = 1),
                    ),
                )
            } else {
                // Flat with a separating horizontal hinge: a seam across a
                // surface the user is holding as one screen. No tabletop
                // metaphor, because nothing is standing up — but content still
                // must not straddle the seam, so two stacked content panes.
                Split(
                    posture = Posture.SEPARATED,
                    panes = listOf(
                        Pane(top, PaneRole.CONTENT, index = 0),
                        Pane(bottom, PaneRole.CONTENT, index = 1),
                    ),
                )
            }
        }
    }
}

internal val Hinge.hasThickness: Boolean
    get() = when (orientation) {
        HingeOrientation.VERTICAL -> bounds.width > 0
        HingeOrientation.HORIZONTAL -> bounds.height > 0
    }
