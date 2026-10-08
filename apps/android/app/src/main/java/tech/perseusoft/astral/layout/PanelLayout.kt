package tech.perseusoft.astral.layout

/**
 * Where panels go, as arithmetic — the Android half of
 * `apps/desktop/src/lib/panel-layout.ts`.
 *
 * The constants and the tiling arithmetic are a transliteration of that file,
 * not a reinterpretation of it, and that is the whole point. One sentence can
 * produce several panels at once on any surface Astral runs on, and a user who
 * sees two panels side by side on a tablet should see the two panels the desktop
 * would choose for a window of that width — same column count, same gaps, same
 * centred short last row. If these numbers drift from the TypeScript the product
 * stops being one product.
 *
 * Read the TypeScript for the reasoning behind each constant; it is long and it
 * is good. The short version:
 *
 *  * 360 is the narrowest width this app has ever considered a panel readable
 *    at — it is the floor `addRawData` already applies. Below it a card list
 *    wraps every title to three lines.
 *  * 3 columns maximum: a fourth takes a 1236px canvas to 288px cells.
 *  * 620 is where a text column stops being comfortable, so a tile wider than
 *    that turns its surplus into margin.
 *
 * What is *not* ported: `placeOne` and the free-band search (`arrivalRegions`).
 * Those exist because the desktop canvas has free-floating panels the user
 * drags, and Android has none — panels here fill the pane they are given. When
 * a draggable canvas arrives on tablets, port those too rather than inventing
 * a second search.
 *
 * Pure Kotlin, no Android types, no `Dp`: every number is an argument, so every
 * awkward case is assertable on the JVM. See `PanelLayoutTest`.
 */
object PanelLayout {

    /** Gap between two panels, and between a panel and the region edge. */
    const val GAP = 16

    /** Inset from the region edge. */
    const val EDGE = 10

    /** The narrowest column worth splitting a region into. */
    const val MIN_COLUMN_WIDTH = 360

    /** The shortest row worth splitting a region into. */
    const val MIN_ROW_HEIGHT = 300

    /** Never more than three columns. */
    const val MAX_COLUMNS = 3

    /** How wide a panel will grow to fill a tile it was handed. */
    const val PREFERRED_TILE_WIDTH = 620

    /** A minimized panel is drawn as its header only. */
    const val MINIMIZED_HEIGHT = 36

    private const val CASCADE_STEP_Y = MINIMIZED_HEIGHT

    /** The usable area of a region: inset by [EDGE] on every side. */
    fun usableRegion(region: DpBox): DpBox = DpBox(
        x = region.x + EDGE,
        y = region.y + EDGE,
        width = (region.width - 2 * EDGE).coerceAtLeast(1),
        height = (region.height - 2 * EDGE).coerceAtLeast(1),
    )

    /**
     * How many readable columns fit across [widthDp], capped at [MAX_COLUMNS].
     *
     * This single expression is the app's one definition of "is there room for
     * another column", and it is the same one the desktop's `tile` uses. Every
     * caller that wants to know whether to show a list beside a detail, a rail
     * beside content, or two panels abreast asks this — never a device name and
     * never a hand-rolled `> 600` comparison.
     *
     * Always at least 1: on a window narrower than one readable panel there is
     * no arrangement that helps, and one cramped column beats none.
     */
    fun columnsThatFit(widthDp: Int): Int =
        ((widthDp + GAP) / (MIN_COLUMN_WIDTH + GAP)).coerceIn(1, MAX_COLUMNS)

    /** How many readable rows fit down [heightDp]. Always at least 1. */
    fun rowsThatFit(heightDp: Int): Int =
        ((heightDp + GAP) / (MIN_ROW_HEIGHT + GAP)).coerceAtLeast(1)

    data class Grid(
        val cells: List<DpBox>,
        val cellWidth: Int,
        val cellHeight: Int,
        val cols: Int,
        val rows: Int,
    )

    /**
     * Split a region into [count] cells.
     *
     * Columns first while the region is wide enough, rows when it is not. Two
     * full-width panels stacked, both entirely visible, beats two overlapping
     * ones at any width where a second column would be 300dp.
     *
     * Returns null when the region cannot hold [count] panels at a readable
     * height — the caller then stacks them, which is the only honest remaining
     * option and is named as such.
     */
    fun tile(count: Int, region: DpBox): Grid? {
        if (count < 1) return null
        val maxCols = columnsThatFit(region.width)
        val maxRows = rowsThatFit(region.height)

        val rows = ceilDiv(count, minOf(count, maxCols))
        if (rows > maxRows) return null

        // Re-derive the column count from the row count so the grid is
        // balanced: four panels become 2x2 rather than three and an orphan.
        val cols = ceilDiv(count, rows)

        val cellWidth = (region.width - (cols - 1) * GAP) / cols
        val cellHeight = (region.height - (rows - 1) * GAP) / rows
        if (cellWidth < 1 || cellHeight < 1) return null

        val cells = (0 until count).map { i ->
            val row = i / cols
            val col = i % cols
            // A short last row is centred, so five answers read as 3 over 2
            // rather than 3 over 2-pushed-left.
            val inRow = minOf(cols, count - row * cols)
            val rowWidth = inRow * cellWidth + (inRow - 1) * GAP
            val rowX = region.x + (region.width - rowWidth) / 2
            DpBox(
                x = rowX + col * (cellWidth + GAP),
                y = region.y + row * (cellHeight + GAP),
                width = cellWidth,
                height = cellHeight,
            )
        }
        return Grid(cells, cellWidth, cellHeight, cols, rows)
    }

    /**
     * Stack [count] panels with an offset, each stepped down by one header
     * height so every title bar stays reachable.
     */
    fun stack(count: Int, region: DpBox, request: PanelRequest): List<DpBox> {
        val width = minOf(region.width, maxOf(request.width, PREFERRED_TILE_WIDTH))
        val roomAfterSteps = region.height - maxOf(0, count - 1) * CASCADE_STEP_Y
        val height = maxOf(
            minOf(request.minHeight, region.height),
            minOf(request.height, maxOf(1, roomAfterSteps)),
        )
        val steps = maxOf(0, (region.height - height) / CASCADE_STEP_Y)
        val x = region.x + (region.width - width) / 2
        return (0 until count).map { i ->
            val step = if (steps > 0) i % (steps + 1) else 0
            DpBox(x, region.y + step * CASCADE_STEP_Y, width, height)
        }
    }

    /**
     * Size a panel into the cell it was given and centre it there horizontally.
     *
     * It grows to fill the cell up to [PREFERRED_TILE_WIDTH] and shrinks without
     * limit if the cell is narrower — a cell narrower than the caller's minimum
     * means the window itself is that narrow, and a panel wider than its window
     * is worse than a cramped one.
     *
     * Heights are not stretched, only shrunk: a row's leftover vertical space is
     * not worth filling with blank panel. Top-aligned, because a row of panels
     * reads as a row when their headers line up and as debris when they do not.
     */
    fun fitCell(cell: DpBox, request: PanelRequest): DpBox {
        val width = minOf(cell.width, maxOf(request.width, PREFERRED_TILE_WIDTH))
        val height = minOf(cell.height, request.height)
        return DpBox(
            x = cell.x + (cell.width - width) / 2,
            y = cell.y,
            width = width,
            height = height,
        )
    }

    enum class ArrivalMode {
        /** A grid: columns while the region is wide enough, rows when it is not. */
        TILED,

        /** No readable grid existed; panels are offset so every header is visible. */
        STACKED,
    }

    data class ArrivalPlan(
        /** One cell per expected panel, in arrival order. Never overlapping. */
        val cells: List<DpBox>,
        val mode: ArrivalMode,
        val cols: Int,
        val rows: Int,
    )

    /**
     * Lay out the panels one turn is about to deliver, inside one pane.
     *
     * [region] is a pane from [LayoutPlan.panes], never the raw window — that
     * is how the hinge gets respected without this function knowing a hinge
     * exists.
     */
    fun planArrival(count: Int, region: DpBox, request: PanelRequest): ArrivalPlan {
        // A pane that was allotted nothing this turn is tiled-with-no-cells, not
        // stacked. `stack(0, ..)` also returns an empty list, so the cells were
        // right either way, but reporting STACKED for an empty pane told callers
        // the layout had given up when it had simply not been asked for
        // anything.
        if (count <= 0) return ArrivalPlan(emptyList(), ArrivalMode.TILED, cols = 0, rows = 0)
        val usable = usableRegion(region)
        val grid = tile(count, usable)
        return if (grid != null) {
            ArrivalPlan(
                cells = grid.cells.map { fitCell(it, request) },
                mode = ArrivalMode.TILED,
                cols = grid.cols,
                rows = grid.rows,
            )
        } else {
            ArrivalPlan(
                cells = stack(count, usable, request),
                mode = ArrivalMode.STACKED,
                cols = 1,
                rows = 1,
            )
        }
    }

    private fun ceilDiv(a: Int, b: Int): Int = (a + b - 1) / b
}

/**
 * What a panel wants.
 *
 * [width]/[height] are its generous size; [minWidth]/[minHeight] are its own
 * floor, the size below which that kind of panel is not worth drawing. The
 * layout may move between the two and may exceed [width] only when filling a
 * tile it was handed.
 */
data class PanelRequest(
    val width: Int,
    val height: Int,
    val minWidth: Int = PanelLayout.MIN_COLUMN_WIDTH,
    val minHeight: Int = PanelLayout.MIN_ROW_HEIGHT,
) {
    companion object {
        /**
         * The default a UADP answer asks for: one preferred tile wide, and tall
         * enough to show a header plus a useful number of rows. Matches the
         * desktop spawners' own 620x620-ish ask.
         */
        val Default = PanelRequest(
            width = PanelLayout.PREFERRED_TILE_WIDTH,
            height = 620,
        )
    }
}
