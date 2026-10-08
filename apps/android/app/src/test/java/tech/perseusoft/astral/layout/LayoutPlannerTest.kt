package tech.perseusoft.astral.layout

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What each real window decides.
 *
 * Every assertion below is a *decision*, not a smoke test: how many columns,
 * how wide each one is, which pane the chrome went into, and exactly which
 * rectangle the hinge forbids. The numbers were derived from the constants in
 * [PanelLayout] rather than copied from a run, so a change in the arithmetic
 * breaks them with a number that says what it should have been.
 *
 * All of it runs on the JVM. No device, no emulator, no Robolectric, which is
 * what makes "what does tabletop posture do" a question with a cheap answer.
 */
class LayoutPlannerTest {

    /* ── Phones ──────────────────────────────────────────────────── */

    @Test
    fun `360dp phone gets one column, a bottom bar and no fold`() {
        val plan = LayoutPlanner.plan(Windows.Phone360)

        assertEquals(AstralSizeClass.COMPACT, plan.widthClass)
        assertEquals(Posture.FLAT, plan.posture)
        assertEquals(1, plan.panes.size)
        assertEquals(NavigationKind.BOTTOM_BAR, plan.navigation)
        assertEquals(CanvasMode.SINGLE, plan.canvasMode)
        assertEquals(1, plan.totalColumns)
        assertTrue(plan.forbiddenZones.isEmpty())

        // 360 - 2*EDGE = 340 of usable width. One panel takes all of it: the
        // cell is narrower than PREFERRED_TILE_WIDTH, so the panel shrinks to
        // the cell rather than overflowing the window.
        val cells = plan.arrivalCells(1)
        assertEquals(1, cells.size)
        assertEquals(DpBox(x = 10, y = 10, width = 340, height = 620), cells[0])

        // 800 tall, minus an 80dp bottom bar and a 76dp composer, is 644 of
        // panel region. The bottom bar is where the planner says and nowhere else.
        assertEquals(DpBox(0, 720, 360, 80), plan.navigationBounds())
        assertEquals(DpBox(0, 644, 360, 76), plan.composerBounds())
    }

    @Test
    fun `360dp phone stacks two answers vertically rather than halving the width`() {
        val plans = LayoutPlanner.plan(Windows.Phone360).planArrival(2)

        assertEquals(1, plans.size)
        val grid = plans[0]
        assertEquals(PanelLayout.ArrivalMode.TILED, grid.mode)
        // Rows, not columns: a second column here would be 162dp, which is
        // below MIN_COLUMN_WIDTH and below anything readable.
        assertEquals(1, grid.cols)
        assertEquals(2, grid.rows)
        assertEquals(DpBox(10, 10, 340, 304), grid.cells[0])
        assertEquals(DpBox(10, 330, 340, 304), grid.cells[1])
        // GAP between them, exactly.
        assertEquals(PanelLayout.GAP, grid.cells[1].y - grid.cells[0].bottom)
    }

    @Test
    fun `360dp phone cannot grid three answers and says so`() {
        val grid = LayoutPlanner.plan(Windows.Phone360).planArrival(3)[0]
        // 3 rows of 300dp need 932dp; the region is 624. The fallback is named
        // rather than silent, so the UI can offer the workspace list instead of
        // pretending three panels are visible.
        assertEquals(PanelLayout.ArrivalMode.STACKED, grid.mode)
        assertEquals(3, grid.cells.size)
    }

    @Test
    fun `412dp phone decides exactly as the 360 does, only wider`() {
        val plan = LayoutPlanner.plan(Windows.Pixel9)

        assertEquals(AstralSizeClass.COMPACT, plan.widthClass)
        // 915dp tall is EXPANDED on the height axis. Height class does not buy
        // a column; only width does. Asserted because conflating the two axes
        // is the easiest way to get a tall phone laid out like a tablet.
        assertEquals(AstralSizeClass.EXPANDED, plan.heightClass)
        assertEquals(NavigationKind.BOTTOM_BAR, plan.navigation)
        assertEquals(1, plan.totalColumns)

        assertEquals(DpBox(10, 10, 392, 620), plan.arrivalCells(1)[0])
    }

    /* ── Split-screen ───────────────────────────────────────────── */

    @Test
    fun `a tablet in split-screen at 320dp is treated as narrower than any phone`() {
        val plan = LayoutPlanner.plan(Windows.SplitScreen320)

        // This is the case that makes device identity useless: the hardware is a
        // 1280dp tablet and the correct layout is tighter than a 360dp phone's.
        assertEquals(AstralSizeClass.COMPACT, plan.widthClass)
        assertEquals(NavigationKind.BOTTOM_BAR, plan.navigation)
        assertEquals(1, plan.totalColumns)
        assertEquals(CanvasMode.SINGLE, plan.canvasMode)

        // 300dp of panel, below MIN_COLUMN_WIDTH. The panel shrinks past its own
        // floor rather than overflowing: a panel wider than its window would put
        // its close button off screen.
        val cell = plan.arrivalCells(1)[0]
        assertEquals(300, cell.width)
        assertTrue(cell.width < PanelLayout.MIN_COLUMN_WIDTH)
        assertEquals(320, cell.right + PanelLayout.EDGE)
    }

    /* ── Phablets and tablets ────────────────────────────────────── */

    @Test
    fun `600dp phablet earns a rail but still only one column`() {
        val plan = LayoutPlanner.plan(Windows.Phablet600)

        assertEquals(AstralSizeClass.MEDIUM, plan.widthClass)
        assertEquals(NavigationKind.RAIL, plan.navigation)
        // 600 - 80 rail - 20 edge = 500dp. Two columns need 736. So: a rail,
        // because the hand can reach it and the bottom edge is better spent on
        // the composer, and still one answer at a time.
        assertEquals(1, plan.totalColumns)
        assertEquals(CanvasMode.SINGLE, plan.canvasMode)
        assertEquals(DpBox(0, 0, 80, 960), plan.navigationBounds())
        assertEquals(DpBox(90, 10, 500, 620), plan.arrivalCells(1)[0])
    }

    @Test
    fun `840dp tablet gets two columns, and the drawer is refused for costing one`() {
        val plan = LayoutPlanner.plan(Windows.Tablet840)

        assertEquals(AstralSizeClass.EXPANDED, plan.widthClass)
        // The size class asked for a DRAWER. 840 - 240 - 20 = 580dp holds one
        // column; 840 - 80 - 20 = 740dp holds two. Navigation does not cost a
        // column, so the rail wins and the tablet shows two answers.
        assertEquals(NavigationKind.RAIL, plan.navigation)
        assertEquals(2, plan.totalColumns)
        assertEquals(CanvasMode.LIST_DETAIL, plan.canvasMode)

        val grid = plan.planArrival(2)[0]
        assertEquals(2, grid.cols)
        assertEquals(1, grid.rows)
        assertEquals(DpBox(90, 10, 362, 620), grid.cells[0])
        assertEquals(DpBox(468, 10, 362, 620), grid.cells[1])
        assertEquals(PanelLayout.GAP, grid.cells[1].x - grid.cells[0].right)
        assertTrue(grid.cells[0].width >= PanelLayout.MIN_COLUMN_WIDTH)
    }

    @Test
    fun `840dp tablet lays four answers out two by two and centres a short last row`() {
        val plan = LayoutPlanner.plan(Windows.Tablet840)

        val four = plan.planArrival(4)[0]
        assertEquals(2, four.cols)
        assertEquals(2, four.rows)

        val three = plan.planArrival(3)[0]
        assertEquals(2, three.cols)
        assertEquals(2, three.rows)
        // Third panel centred under the two above it, not pushed left: the same
        // rule the desktop applies so five answers read as 3 over 2.
        val rowOneCentre = (three.cells[0].x + three.cells[1].right) / 2
        assertEquals(rowOneCentre, three.cells[2].x + three.cells[2].width / 2)
    }

    @Test
    fun `1280dp tablet in landscape gets three columns and stops there`() {
        val plan = LayoutPlanner.plan(Windows.GalaxyTabS9)

        assertEquals(3, plan.totalColumns)
        assertEquals(CanvasMode.TILED, plan.canvasMode)

        val grid = plan.planArrival(3)[0]
        assertEquals(3, grid.cols)
        assertEquals(1, grid.rows)
        assertEquals(382, grid.cells[0].width)

        // MAX_COLUMNS is 3. A fourth answer becomes a second row, not a fourth
        // 288dp column.
        val four = plan.planArrival(4)[0]
        assertEquals(2, four.cols)
        assertEquals(2, four.rows)
    }

    @Test
    fun `a drawer appears only once it is free, which the constants put at 1372dp`() {
        assertEquals(NavigationKind.DRAWER, LayoutPlanner.plan(Windows.Desktop1440).navigation)
        assertEquals(3, LayoutPlanner.plan(Windows.Desktop1440).totalColumns)

        // The threshold is 3*360 + 2*GAP + 240 + 2*EDGE. Nobody picked it; it
        // falls out of the constants, and it moves on its own if they move.
        val threshold =
            3 * PanelLayout.MIN_COLUMN_WIDTH + 2 * PanelLayout.GAP +
                NavigationKind.DRAWER.thicknessDp + 2 * PanelLayout.EDGE
        assertEquals(1372, threshold)
        assertEquals(
            NavigationKind.DRAWER,
            LayoutPlanner.plan(WindowGeometry(threshold, 900)).navigation,
        )
        assertEquals(
            NavigationKind.RAIL,
            LayoutPlanner.plan(WindowGeometry(threshold - 1, 900)).navigation,
        )
        // And the refusal is doing its job: at one dp below the threshold the
        // rail keeps all three columns.
        assertEquals(3, LayoutPlanner.plan(WindowGeometry(threshold - 1, 900)).totalColumns)
    }

    /* ── Foldables ─────────────────────────────────────────────── */

    @Test
    fun `a closed Fold is a phone and is told nothing else`() {
        val plan = LayoutPlanner.plan(Windows.FoldClosed)

        assertEquals(Posture.FLAT, plan.posture)
        assertEquals(1, plan.panes.size)
        assertEquals(NavigationKind.BOTTOM_BAR, plan.navigation)
        assertEquals(1, plan.totalColumns)
        assertTrue(plan.forbiddenZones.isEmpty())
        assertEquals(DpBox(10, 10, 354, 620), plan.arrivalCells(1)[0])
    }

    @Test
    fun `an open Fold lying flat is one window, because the hinge is not separating`() {
        val plan = LayoutPlanner.plan(Windows.FoldOpenFlat)

        // The device reports a FoldingFeature and the correct response is to
        // ignore it. A seam drawn down the middle of a screen the user is
        // holding as one screen is the foldable bug users complain about.
        assertEquals(Posture.FLAT, plan.posture)
        assertEquals(1, plan.panes.size)
        assertEquals(674, plan.contentPane.bounds.width)
        assertTrue(plan.forbiddenZones.isEmpty())
        assertNull(plan.geometry.separatingFold)
        // 674 - 80 rail - 20 edge = 574. One column, and one panel across the
        // whole open device.
        assertEquals(NavigationKind.RAIL, plan.navigation)
        assertEquals(1, plan.totalColumns)
        assertEquals(DpBox(90, 10, 574, 620), plan.arrivalCells(1)[0])
    }

    @Test
    fun `an open Fold in book posture becomes two pages and forbids the hinge`() {
        val plan = LayoutPlanner.plan(Windows.FoldBook)

        assertEquals(Posture.BOOK, plan.posture)
        assertEquals(2, plan.panes.size)
        assertEquals(listOf(PaneRole.CONTENT, PaneRole.CONTENT), plan.panes.map { it.role })

        // Panes derived from the hinge bounds, not from the window midpoint:
        // 0..327 and 347..674, with 20dp of hinge between them that belongs to
        // neither.
        assertEquals(DpBox(0, 0, 327, 842), plan.panes[0].bounds)
        assertEquals(DpBox(347, 0, 327, 842), plan.panes[1].bounds)
        assertEquals(listOf(DpBox(327, 0, 20, 842)), plan.forbiddenZones)

        // The window is MEDIUM. Each page is COMPACT. This is the assertion that
        // an activity-level WindowSizeClass could not make.
        assertEquals(AstralSizeClass.MEDIUM, plan.widthClass)
        assertEquals(AstralSizeClass.COMPACT, plan.panes[0].widthClass)
        assertEquals(AstralSizeClass.COMPACT, plan.panes[1].widthClass)
        // And so the navigation is a bottom bar, on the left page, because that
        // is what a 327dp pane deserves.
        assertEquals(NavigationKind.BOTTOM_BAR, plan.navigation)
        assertEquals(plan.panes[0], plan.chromePane)
    }

    @Test
    fun `book posture puts one answer on each page and never across the hinge`() {
        val plan = LayoutPlanner.plan(Windows.FoldBook)

        assertEquals(listOf(1, 1), plan.distribute(2))
        val cells = plan.arrivalCells(2)
        assertEquals(2, cells.size)
        assertEquals(DpBox(10, 10, 307, 620), cells[0])
        assertEquals(DpBox(357, 10, 307, 620), cells[1])

        // The load-bearing assertion of this whole module.
        cells.forEach { cell ->
            assertFalse("$cell lands on the hinge", plan.isForbidden(cell))
        }
        // Left page ends before the hinge; right page starts after it.
        assertTrue(cells[0].right <= 327)
        assertTrue(cells[1].x >= 347)
    }

    @Test
    fun `book posture gives the busier page the extra answer`() {
        val plan = LayoutPlanner.plan(Windows.FoldBook)
        assertEquals(listOf(1, 0), plan.distribute(1))
        assertEquals(listOf(2, 1), plan.distribute(3))
        assertEquals(listOf(2, 2), plan.distribute(4))

        // Three answers: two stacked on the left page, one on the right. No cell
        // on the hinge, at any count.
        (1..6).forEach { n ->
            plan.arrivalCells(n).forEach { cell ->
                assertFalse("n=$n cell=$cell on hinge", plan.isForbidden(cell))
            }
        }
    }

    @Test
    fun `tabletop posture makes the top half content and the bottom half controls`() {
        val plan = LayoutPlanner.plan(Windows.FoldTabletop)

        assertEquals(Posture.TABLETOP, plan.posture)
        assertEquals(listOf(PaneRole.CONTENT, PaneRole.CONTROL), plan.panes.map { it.role })
        assertEquals(DpBox(0, 0, 674, 411), plan.contentPane.bounds)
        assertEquals(DpBox(0, 431, 674, 411), plan.controlPane!!.bounds)
        assertEquals(listOf(DpBox(0, 411, 674, 20)), plan.forbiddenZones)

        // The chrome goes where the hands are: the half lying flat on the table.
        assertEquals(plan.controlPane, plan.chromePane)

        // The composer is inside the control pane, not 76dp past the bottom of
        // the window. This is the regression that the panelRegion/afterNavigation
        // split exists to prevent.
        val composer = plan.composerBounds()
        assertEquals(DpBox(80, 766, 594, 76), composer)
        assertTrue(composer.bottom <= plan.geometry.heightDp)
        assertTrue(composer.y >= plan.controlPane!!.bounds.y)
        assertFalse(plan.isForbidden(composer))

        // Content stays entirely above the hinge.
        val cells = plan.arrivalCells(1)
        assertEquals(DpBox(27, 10, 620, 391), cells[0])
        assertTrue(cells[0].bottom <= 411)
        assertFalse(plan.isForbidden(cells[0]))
    }

    @Test
    fun `tabletop posture does not steal the content half for a composer that is elsewhere`() {
        val plan = LayoutPlanner.plan(Windows.FoldTabletop)
        // The content pane is 411dp tall and all 411 of it is available, because
        // the composer lives in the other pane.
        assertEquals(411, plan.panelRegion(plan.contentPane).height)
    }

    @Test
    fun `a dual screen is separated, not a book, and still keeps off the seam`() {
        val plan = LayoutPlanner.plan(Windows.DualScreen)

        // Same two panes as book posture, different posture: nothing is standing
        // up, so none of the book affordances apply — but the seam is still a
        // seam.
        assertEquals(Posture.SEPARATED, plan.posture)
        assertTrue(plan.posture.isSplit)
        assertEquals(2, plan.panes.size)
        assertEquals(listOf(DpBox(327, 0, 20, 842)), plan.forbiddenZones)
        plan.arrivalCells(2).forEach { assertFalse(plan.isForbidden(it)) }
    }

    /* ── Edges the real world produces ──────────────────────────────── */

    @Test
    fun `a fold that does not cross the window is an obstacle, not a divider`() {
        // Multi-window on a foldable: the app's window sits over part of the
        // hinge. Splitting at it would produce a pane of negative width.
        val geometry = WindowGeometry(
            widthDp = 500,
            heightDp = 800,
            folds = listOf(
                Hinge(
                    bounds = DpBox(x = 240, y = 100, width = 20, height = 300),
                    orientation = HingeOrientation.VERTICAL,
                    state = HingeState.HALF_OPENED,
                    isSeparating = true,
                ),
            ),
        )
        val plan = LayoutPlanner.plan(geometry)

        assertNull(geometry.separatingFold)
        assertEquals(Posture.FLAT, plan.posture)
        assertEquals(1, plan.panes.size)
        // Still forbidden: there are no pixels there even if it divides nothing.
        assertEquals(listOf(DpBox(240, 100, 20, 300)), plan.forbiddenZones)
    }

    @Test
    fun `an off-centre hinge that leaves a sliver is not split on`() {
        val geometry = WindowGeometry(
            widthDp = 674,
            heightDp = 842,
            folds = listOf(
                Hinge(
                    // 180dp left, 474dp right. The left page is below MIN_PANE_DP
                    // and two unusable halves are worse than one whole window.
                    bounds = DpBox(x = 180, y = 0, width = 20, height = 842),
                    orientation = HingeOrientation.VERTICAL,
                    state = HingeState.HALF_OPENED,
                    isSeparating = true,
                ),
            ),
        )
        val plan = LayoutPlanner.plan(geometry)

        assertEquals(Posture.FLAT, plan.posture)
        assertEquals(1, plan.panes.size)
        assertEquals(674, plan.contentPane.bounds.width)
        // The hinge is still a hole, so an overlay still has to dodge it.
        assertEquals(1, plan.forbiddenZones.size)
        assertTrue(LayoutPlanner.MIN_PANE_DP > 180)
    }

    @Test
    fun `a pane allotted no answers reports no cells rather than a failed stack`() {
        val plan = LayoutPlanner.plan(Windows.FoldBook)
        val arrivals = plan.planArrival(1)
        assertEquals(PanelLayout.ArrivalMode.TILED, arrivals[1].mode)
        assertTrue(arrivals[1].cells.isEmpty())
    }

    @Test
    fun `every window produces at least one pane and a usable panel region`() {
        // Includes absurd ones: a 1dp window must still return something a
        // composable can draw into without crashing on a negative size.
        val windows = listOf(
            Windows.Phone360, Windows.Pixel9, Windows.Phablet600, Windows.Tablet840,
            Windows.GalaxyTabS9, Windows.Desktop1440, Windows.SplitScreen320,
            Windows.FoldClosed, Windows.FoldOpenFlat, Windows.FoldBook,
            Windows.FoldTabletop, Windows.DualScreen,
            WindowGeometry(1, 1), WindowGeometry(200, 200), WindowGeometry(4000, 2000),
        )
        windows.forEach { geometry ->
            val plan = LayoutPlanner.plan(geometry)
            assertTrue("$geometry produced no pane", plan.panes.isNotEmpty())
            assertTrue("$geometry has no content pane", plan.contentPanes.isNotEmpty())
            assertTrue(plan.totalColumns >= 1)
            plan.panes.forEach { pane ->
                val region = plan.panelRegion(pane)
                assertTrue("$geometry ${pane.index} negative width", region.width >= 0)
                assertTrue("$geometry ${pane.index} negative height", region.height >= 0)
            }
            val composer = plan.composerBounds()
            assertTrue("$geometry composer off window", composer.bottom <= geometry.heightDp)
            assertTrue("$geometry composer negative", composer.height >= 0)
        }
    }

    @Test
    fun `panes never overlap each other`() {
        listOf(Windows.FoldBook, Windows.FoldTabletop, Windows.DualScreen).forEach { geometry ->
            val panes = LayoutPlanner.plan(geometry).panes
            panes.forEachIndexed { i, a ->
                panes.drop(i + 1).forEach { b ->
                    assertFalse("$geometry panes overlap", a.bounds.overlaps(b.bounds))
                }
            }
        }
    }

    @Test
    fun `arriving panels from one turn never overlap each other`() {
        val windows = listOf(
            Windows.Phone360, Windows.Tablet840, Windows.GalaxyTabS9,
            Windows.FoldBook, Windows.FoldTabletop, Windows.SplitScreen320,
        )
        windows.forEach { geometry ->
            val plan = LayoutPlanner.plan(geometry)
            (1..4).forEach { n ->
                // Only tiled arrivals promise this; a stack deliberately overlaps
                // and says so, which is the honest fallback.
                plan.planArrival(n)
                    .filter { it.mode == PanelLayout.ArrivalMode.TILED }
                    .forEach { grid ->
                        grid.cells.forEachIndexed { i, a ->
                            grid.cells.drop(i + 1).forEach { b ->
                                assertFalse("$geometry n=$n $a vs $b", a.overlaps(b))
                            }
                        }
                    }
            }
        }
    }
}
