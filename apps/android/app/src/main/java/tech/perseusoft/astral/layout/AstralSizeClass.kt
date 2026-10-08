package tech.perseusoft.astral.layout

/**
 * Compact / medium / expanded, on one axis.
 *
 * This is `WindowSizeClass` — the same three buckets and the same breakpoints
 * androidx publishes (600 and 840 on width, 480 and 900 on height). It is
 * restated here as a value computed from a dp measurement, rather than read off
 * `androidx.compose.material3.windowsizeclass.calculateWindowSizeClass(activity)`,
 * for one reason that matters a great deal to this app:
 *
 *   **the Activity's window is not always the box the content is laid out in.**
 *
 * On an unfolded Fold the activity window is ~670dp wide and *expanded*, while
 * each of the two panes either side of the hinge is ~327dp and *compact*. A
 * panel rendered into the left pane must make compact decisions. An activity-
 * level size class cannot express that, so anything that consults one ends up
 * special-casing the foldable — which is the device-name reasoning this
 * architecture exists to avoid. Here the size class is a function of whatever
 * box you hand it, so the hinge-split pane answers for itself.
 *
 * It is also why `apps/android` has no `isTablet()` and no `DeviceType`: there
 * is nothing those could tell a composable that this cannot, and there is a
 * great deal they would get wrong.
 */
enum class AstralSizeClass {
    COMPACT,
    MEDIUM,
    EXPANDED,
    ;

    val atLeastMedium: Boolean get() = this != COMPACT
    val isExpanded: Boolean get() = this == EXPANDED

    companion object {
        /** androidx width breakpoints. */
        const val WIDTH_MEDIUM_DP = 600
        const val WIDTH_EXPANDED_DP = 840

        /** androidx height breakpoints. */
        const val HEIGHT_MEDIUM_DP = 480
        const val HEIGHT_EXPANDED_DP = 900

        fun ofWidth(widthDp: Int): AstralSizeClass = when {
            widthDp < WIDTH_MEDIUM_DP -> COMPACT
            widthDp < WIDTH_EXPANDED_DP -> MEDIUM
            else -> EXPANDED
        }

        fun ofHeight(heightDp: Int): AstralSizeClass = when {
            heightDp < HEIGHT_MEDIUM_DP -> COMPACT
            heightDp < HEIGHT_EXPANDED_DP -> MEDIUM
            else -> EXPANDED
        }
    }
}
