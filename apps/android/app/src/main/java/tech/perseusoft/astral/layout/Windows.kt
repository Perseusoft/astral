package tech.perseusoft.astral.layout

/**
 * The windows this module is designed against, named after real surfaces.
 *
 * In `main` rather than in `test` on purpose: the unit tests assert against
 * these and the `@Preview`s draw them, so an assertion and a screenshot cannot
 * disagree about what "a Fold in book posture" is. The alternative — device
 * presets in `@Preview(device = ...)` — cannot express a `FoldingFeature` at
 * all, so a foldable preview made that way shows a wide flat window and tells
 * you nothing about the posture.
 *
 * The names are a convenience for the reader; they are not inputs to anything.
 * Every one of them is a pair of dp numbers plus, where relevant, a hinge, and
 * the code under test cannot tell which constant it was handed. That is the
 * point being tested as much as the numbers are: swap [Pixel9] for [GalaxyTabS9]
 * and the only thing that changes is the measurement.
 *
 * Figures are the window sizes these devices actually report in dp, not screen
 * diagonals.
 */
object Windows {

    /** A 360dp phone — the narrowest width Android still requires support for. */
    val Phone360 = WindowGeometry(widthDp = 360, heightDp = 800)

    /** Pixel 9 class: 412 x 915. The commonest modern phone shape. */
    val Pixel9 = WindowGeometry(widthDp = 412, heightDp = 915)

    /** A phablet / small tablet in portrait at the 600dp medium breakpoint. */
    val Phablet600 = WindowGeometry(widthDp = 600, heightDp = 960)

    /** A 840dp tablet in portrait — exactly the expanded breakpoint. */
    val Tablet840 = WindowGeometry(widthDp = 840, heightDp = 1200)

    /** Galaxy Tab S9 class in landscape: 1280 x 800. */
    val GalaxyTabS9 = WindowGeometry(widthDp = 1280, heightDp = 800)

    /** A freeform / desktop-mode window wide enough for a drawer to be free. */
    val Desktop1440 = WindowGeometry(widthDp = 1440, heightDp = 900)

    /**
     * A tablet in split-screen: 320dp of window on a device with 1280dp of
     * screen. Narrower than the narrowest phone, which is the whole reason
     * device identity is useless here.
     */
    val SplitScreen320 = WindowGeometry(widthDp = 320, heightDp = 800)

    /** Pixel Fold / Fold 5 class, closed: 374 x 882. A phone by every measure. */
    val FoldClosed = WindowGeometry(widthDp = 374, heightDp = 882)

    private const val FOLD_OPEN_W = 674
    private const val FOLD_OPEN_H = 842

    /**
     * Fold open and lying flat on a continuous display: a hinge is reported,
     * `isSeparating` is false, and there is nothing to split. One 674dp window.
     */
    val FoldOpenFlat = WindowGeometry(
        widthDp = FOLD_OPEN_W,
        heightDp = FOLD_OPEN_H,
        folds = listOf(
            Hinge(
                bounds = DpBox(x = 337, y = 0, width = 0, height = FOLD_OPEN_H),
                orientation = HingeOrientation.VERTICAL,
                state = HingeState.FLAT,
                isSeparating = false,
            ),
        ),
    )

    /**
     * Fold open and held like a book: vertical hinge, half opened, separating,
     * 20dp of hinge in the middle.
     */
    val FoldBook = WindowGeometry(
        widthDp = FOLD_OPEN_W,
        heightDp = FOLD_OPEN_H,
        folds = listOf(
            Hinge(
                bounds = DpBox(x = 327, y = 0, width = 20, height = FOLD_OPEN_H),
                orientation = HingeOrientation.VERTICAL,
                state = HingeState.HALF_OPENED,
                isSeparating = true,
            ),
        ),
    )

    /** Fold open and stood on a table: horizontal hinge, half opened. */
    val FoldTabletop = WindowGeometry(
        widthDp = FOLD_OPEN_W,
        heightDp = FOLD_OPEN_H,
        folds = listOf(
            Hinge(
                bounds = DpBox(x = 0, y = 411, width = FOLD_OPEN_W, height = 20),
                orientation = HingeOrientation.HORIZONTAL,
                state = HingeState.HALF_OPENED,
                isSeparating = true,
            ),
        ),
    )

    /**
     * A dual-screen device: flat, but the hinge separates. Same geometry as
     * [FoldBook], different posture, because the user is not holding two pages.
     */
    val DualScreen = WindowGeometry(
        widthDp = FOLD_OPEN_W,
        heightDp = FOLD_OPEN_H,
        folds = listOf(
            Hinge(
                bounds = DpBox(x = 327, y = 0, width = 20, height = FOLD_OPEN_H),
                orientation = HingeOrientation.VERTICAL,
                state = HingeState.FLAT,
                isSeparating = true,
            ),
        ),
    )
}
