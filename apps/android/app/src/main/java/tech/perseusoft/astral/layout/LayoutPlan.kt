package tech.perseusoft.astral.layout

/**
 * Where the app's primary navigation lives.
 *
 * Chosen from the width of the pane that will *hold* it, which on a book-posture
 * foldable is a ~325dp half-window and not the ~670dp device window. The three
 * values are Material 3's three, and the breakpoints are [AstralSizeClass]'s —
 * stated once, here, so no composable ever compares a number to 600 itself.
 */
enum class NavigationKind(
    /**
     * How much of its pane this affordance takes, across its own axis: height
     * for [BOTTOM_BAR], width for the other two.
     *
     * On the enum rather than in the composable because the panel grid is
     * computed against the space that is *left*, and [LayoutPlanner] compares
     * these numbers against each other before choosing (see
     * `navigationFor`). Three copies of 80 in three files is three places to
     * forget.
     */
    val thicknessDp: Int,
) {
    /** Compact: a bottom bar, inside thumb reach. */
    BOTTOM_BAR(80),

    /** Medium: a vertical rail. Frees the bottom edge for the composer. */
    RAIL(80),

    /**
     * Expanded: a permanent drawer with labels beside the icons.
     *
     * 240dp, which is Material's own drawer width and also the width at which a
     * destination label stops truncating at large font scales. It is expensive:
     * see [LayoutPlanner]'s rule about navigation never costing a column.
     */
    DRAWER(240),
}

/**
 * What the content area can show at once.
 *
 * Derived from [PanelLayout.columnsThatFit] of the content pane, so it is the
 * same arithmetic the desktop canvas uses and it moves for the same reasons.
 */
enum class CanvasMode {
    /** One readable column. One panel at a time; the rest are a back stack. */
    SINGLE,

    /** Two columns: a list beside the detail it selects. */
    LIST_DETAIL,

    /** Three columns: the desktop's tiled canvas, at tablet width. */
    TILED,
    ;

    companion object {
        fun ofColumns(columns: Int): CanvasMode = when (columns) {
            1 -> SINGLE
            2 -> LIST_DETAIL
            else -> TILED
        }
    }
}

/**
 * What a pane is for.
 *
 * The distinction is the entire difference between book posture and tabletop
 * posture, and it is the reason both are not just "two panes":
 *
 *  * BOOK gives two CONTENT panes. Two pages of the same book, peers.
 *  * TABLETOP gives a CONTENT pane (the half standing up, which the user looks
 *    at) and a CONTROL pane (the half lying flat, which the user touches).
 *    Putting the text field on the vertical half means reaching up and
 *    wobbling the device; putting the conversation on the flat half means
 *    reading at a glancing angle.
 */
enum class PaneRole { CONTENT, CONTROL }

/**
 * One region content may be laid out in.
 *
 * Its size classes are its *own*, computed from its own bounds. A pane is the
 * unit a composable reasons about; the window as a whole is mostly the
 * planner's business.
 */
data class Pane(
    val bounds: DpBox,
    val role: PaneRole,
    /** Index in [LayoutPlan.panes]; 0 is the pane that gets content first. */
    val index: Int,
) {
    val widthClass: AstralSizeClass get() = AstralSizeClass.ofWidth(bounds.width)
    val heightClass: AstralSizeClass get() = AstralSizeClass.ofHeight(bounds.height)

    /** How many readable columns this pane can hold. Never zero. */
    val columns: Int get() = PanelLayout.columnsThatFit(PanelLayout.usableRegion(bounds).width)

    val canvasMode: CanvasMode get() = CanvasMode.ofColumns(columns)
}

/**
 * The single output of measuring the window. The only thing UI code reads.
 *
 * Every field is derived. Nothing here can be set by a caller, which is the
 * mechanical expression of the rule this package exists to enforce: **device
 * class is an output of measuring the current window, never an input.** There is
 * no constructor a composable can call with "I am a tablet", because there is no
 * such parameter.
 */
data class LayoutPlan(
    val geometry: WindowGeometry,
    val posture: Posture,
    /**
     * The regions content may occupy, in window dp coordinates, in the order
     * content should fill them. Always at least one, never overlapping, and
     * never intersecting [forbiddenZones].
     */
    val panes: List<Pane>,
    /**
     * Boxes content must never be placed in — a hinge that physically has no
     * pixels, or logically divides the window. Empty on an ordinary screen.
     *
     * Exposed separately from [panes] even though the panes already avoid them,
     * because an overlay (a sheet, a snackbar, a dragged panel) is positioned
     * outside the pane system and still has to dodge the hinge.
     */
    val forbiddenZones: List<DpBox>,
    val navigation: NavigationKind,
) {
    val widthClass: AstralSizeClass get() = geometry.widthClass
    val heightClass: AstralSizeClass get() = geometry.heightClass

    /** The pane content fills first. Always present. */
    val contentPane: Pane get() = panes.first { it.role == PaneRole.CONTENT }

    /** The pane that holds the composer and the navigation, if it is separate. */
    val controlPane: Pane? get() = panes.firstOrNull { it.role == PaneRole.CONTROL }

    /** Content panes, in fill order. */
    val contentPanes: List<Pane> get() = panes.filter { it.role == PaneRole.CONTENT }

    /** Total readable columns across every content pane. */
    val totalColumns: Int get() = contentPanes.sumOf { it.columns }

    val canvasMode: CanvasMode get() = contentPane.canvasMode

    fun isForbidden(box: DpBox): Boolean = forbiddenZones.any { it.overlaps(box) }

    /**
     * How many of [count] panels each content pane should take.
     *
     * Water-filling weighted by each pane's column capacity: the pane with the
     * lowest load-per-column takes the next panel, ties going to the earlier
     * pane. With one pane it is just `[count]`; with two equal panes and three
     * panels it is `[2, 1]`, which is what a reader expects and what the tests
     * assert.
     */
    fun distribute(count: Int): List<Int> {
        val targets = contentPanes
        if (targets.size == 1 || count <= 0) return List(targets.size) { if (it == 0) count else 0 }
        val assigned = IntArray(targets.size)
        repeat(count) {
            var best = 0
            var bestLoad = Double.MAX_VALUE
            targets.forEachIndexed { i, pane ->
                val load = assigned[i].toDouble() / pane.columns
                if (load < bestLoad - 1e-9) {
                    bestLoad = load
                    best = i
                }
            }
            assigned[best]++
        }
        return assigned.toList()
    }

    /* ── Chrome geometry ────────────────────────────────────────── */

    /**
     * Which pane holds the navigation and the composer.
     *
     * The control pane when the posture has one (tabletop), otherwise the first
     * content pane. In book posture the chrome goes on the left page, which is
     * the page a right-handed user's thumb reaches on a device held open — and
     * the one a left-handed user can mirror once there is a setting for it.
     */
    val chromePane: Pane get() = controlPane ?: panes.first()

    /** How thick the navigation affordance is, across its pane. */
    val navigationThicknessDp: Int get() = navigation.thicknessDp

    /** How tall the composer is, at the bottom of [chromePane]. */
    val composerHeightDp: Int get() = 76

    /**
     * The region inside [pane] left for panels once the chrome is taken out.
     *
     * The subtraction happens here, in dp arithmetic the tests can read, rather
     * than emerging from nested `Row`/`Column` padding. It is the difference
     * between "the panel grid is computed for the space it actually gets" and
     * "the panel grid is computed for the pane and then squeezed", which is how
     * a three-column plan ends up drawing three 280dp columns.
     */
    fun panelRegion(pane: Pane): DpBox {
        val box = afterNavigation(pane)
        // The composer only eats into panel space when it shares a pane with
        // panels. In tabletop posture it has the control pane to itself, and
        // taking 76dp out of the content half for a composer that is not in it
        // would be a 76dp hole above the hinge.
        return if (pane == chromePane && pane.role == PaneRole.CONTENT) {
            DpBox(box.x, box.y, box.width, (box.height - composerHeightDp).coerceAtLeast(0))
        } else {
            box
        }
    }

    /** [pane] with the navigation strip removed, if it is the pane holding it. */
    private fun afterNavigation(pane: Pane): DpBox {
        if (pane != chromePane) return pane.bounds
        val box = pane.bounds
        return when (navigation) {
            NavigationKind.BOTTOM_BAR -> DpBox(
                box.x,
                box.y,
                box.width,
                (box.height - navigationThicknessDp).coerceAtLeast(0),
            )
            NavigationKind.RAIL, NavigationKind.DRAWER -> DpBox(
                box.x + navigationThicknessDp,
                box.y,
                (box.width - navigationThicknessDp).coerceAtLeast(0),
                box.height,
            )
        }
    }

    /** Where the navigation affordance itself goes. */
    fun navigationBounds(): DpBox {
        val pane = chromePane.bounds
        return when (navigation) {
            NavigationKind.BOTTOM_BAR -> DpBox(
                pane.x,
                pane.bottom - navigationThicknessDp,
                pane.width,
                navigationThicknessDp,
            )
            NavigationKind.RAIL, NavigationKind.DRAWER -> DpBox(
                pane.x,
                pane.y,
                navigationThicknessDp,
                pane.height,
            )
        }
    }

    /**
     * Where the composer goes: the bottom strip of its pane, inside the
     * navigation.
     *
     * Anchored to the *bottom* of the pane rather than stacked below the panel
     * region, because those are only the same box when the composer and the
     * panels share a pane. In tabletop posture the composer is in the control
     * half and the panels are in the content half; computing it as
     * `panelRegion(chromePane).bottom` put it 76dp past the bottom edge of the
     * window, off screen, which is the kind of mistake that only shows up on
     * the one device nobody has.
     */
    fun composerBounds(): DpBox {
        val region = afterNavigation(chromePane)
        return DpBox(
            region.x,
            region.bottom - composerHeightDp,
            region.width,
            minOf(composerHeightDp, region.height),
        )
    }

    /**
     * Lay out [count] arriving panels across every content pane.
     *
     * This is the call site the rest of the app uses. It never sees a hinge, a
     * posture or a device: it asks for N panels and gets N boxes that are inside
     * a pane, clear of the fold, clear of the app's own chrome, and sized by the
     * same arithmetic the desktop applies to a window of that width.
     */
    fun planArrival(
        count: Int,
        request: PanelRequest = PanelRequest.Default,
    ): List<PanelLayout.ArrivalPlan> {
        val shares = distribute(count)
        return contentPanes.mapIndexed { i, pane ->
            PanelLayout.planArrival(shares[i], panelRegion(pane), request)
        }
    }

    /**
     * Every arriving panel's box, flattened in arrival order.
     *
     * The shell places these absolutely. That is the mechanical reason no
     * composable in this app contains `when (posture)`: the planner emits
     * rectangles in window coordinates and the UI puts content in rectangles.
     * A book-posture Fold and a 360dp phone differ only in how many rectangles
     * come back and where they are.
     */
    fun arrivalCells(
        count: Int,
        request: PanelRequest = PanelRequest.Default,
    ): List<DpBox> = planArrival(count, request).flatMap { it.cells }
}
