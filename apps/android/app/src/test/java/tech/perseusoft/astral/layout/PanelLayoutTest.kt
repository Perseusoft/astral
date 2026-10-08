package tech.perseusoft.astral.layout

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The arithmetic, on its own, against the desktop it was transliterated from.
 *
 * The first test is the important one: it pins every constant to the value in
 * `apps/desktop/src/lib/panel-layout.ts`. If somebody tunes 360 to 320 here to
 * make a phone look better, this fails and tells them the desktop has the same
 * number and the reasoning for it. One product, one set of numbers.
 */
class PanelLayoutTest {

    @Test
    fun `constants match apps-desktop-src-lib-panel-layout-ts exactly`() {
        assertEquals(360, PanelLayout.MIN_COLUMN_WIDTH)
        assertEquals(300, PanelLayout.MIN_ROW_HEIGHT)
        assertEquals(3, PanelLayout.MAX_COLUMNS)
        assertEquals(620, PanelLayout.PREFERRED_TILE_WIDTH)
        assertEquals(16, PanelLayout.GAP)
        assertEquals(10, PanelLayout.EDGE)
        assertEquals(36, PanelLayout.MINIMIZED_HEIGHT)
    }

    @Test
    fun `columnsThatFit is the one answer to is there room for another column`() {
        // Derived, not sampled: n columns need n*360 + (n-1)*16.
        assertEquals(1, PanelLayout.columnsThatFit(360))
        assertEquals(1, PanelLayout.columnsThatFit(735))
        assertEquals(2, PanelLayout.columnsThatFit(736)) // 2*360 + 16
        assertEquals(2, PanelLayout.columnsThatFit(1111))
        assertEquals(3, PanelLayout.columnsThatFit(1112)) // 3*360 + 2*16
        // Capped at MAX_COLUMNS: a fourth column would be 288dp on the window
        // where the product is being demonstrated.
        assertEquals(3, PanelLayout.columnsThatFit(4000))
        // Never zero: a window narrower than one readable panel still gets one.
        assertEquals(1, PanelLayout.columnsThatFit(0))
        assertEquals(1, PanelLayout.columnsThatFit(100))
    }

    @Test
    fun `rowsThatFit follows the same shape on the other axis`() {
        assertEquals(1, PanelLayout.rowsThatFit(300))
        assertEquals(1, PanelLayout.rowsThatFit(615))
        assertEquals(2, PanelLayout.rowsThatFit(616)) // 2*300 + 16
        assertEquals(3, PanelLayout.rowsThatFit(932)) // 3*300 + 2*16
        assertEquals(1, PanelLayout.rowsThatFit(0))
    }

    @Test
    fun `tile puts four panels two by two rather than three and an orphan`() {
        val region = DpBox(0, 0, 1200, 1200)
        val grid = PanelLayout.tile(4, region)!!
        assertEquals(2, grid.cols)
        assertEquals(2, grid.rows)
        // The region is wide enough for three columns, and four panels still go
        // 2x2: the column count is re-derived from the row count so the grid is
        // balanced.
        assertEquals(3, PanelLayout.columnsThatFit(region.width))
    }

    @Test
    fun `tile refuses a region too short for the rows it would need`() {
        // Two panels, one column's worth of width, and only one row of height.
        assertNull(PanelLayout.tile(2, DpBox(0, 0, 400, 400)))
        assertNotNull(PanelLayout.tile(2, DpBox(0, 0, 400, 616)))
        assertNull(PanelLayout.tile(0, DpBox(0, 0, 1200, 1200)))
    }

    @Test
    fun `tile leaves exactly GAP between neighbours and never exceeds the region`() {
        val region = DpBox(x = 10, y = 10, width = 1200, height = 1200)
        val grid = PanelLayout.tile(6, region)!!
        assertEquals(3, grid.cols)
        assertEquals(2, grid.rows)
        assertEquals(PanelLayout.GAP, grid.cells[1].x - grid.cells[0].right)
        assertEquals(PanelLayout.GAP, grid.cells[3].y - grid.cells[0].bottom)
        grid.cells.forEach {
            assertTrue("$it escapes $region", it.x >= region.x && it.right <= region.right)
            assertTrue("$it escapes $region", it.y >= region.y && it.bottom <= region.bottom)
        }
    }

    @Test
    fun `fitCell grows a panel to its tile but stops at PREFERRED_TILE_WIDTH`() {
        val request = PanelRequest(width = 480, height = 620, minWidth = 360, minHeight = 300)

        // A roomy cell: the panel exceeds its own 480 cap up to 620, because two
        // 480dp panels with a 146dp hole between them read as an accident.
        val roomy = PanelLayout.fitCell(DpBox(0, 0, 900, 900), request)
        assertEquals(PanelLayout.PREFERRED_TILE_WIDTH, roomy.width)
        // Centred, so the surplus becomes margin rather than a left-aligned panel.
        assertEquals((900 - 620) / 2, roomy.x)

        // A tight cell: it shrinks past its own minimum rather than overflowing.
        val tight = PanelLayout.fitCell(DpBox(0, 0, 300, 900), request)
        assertEquals(300, tight.width)

        // Heights shrink but never stretch: a row's leftover vertical space is
        // not worth filling with blank panel.
        assertEquals(620, roomy.height)
        assertEquals(400, PanelLayout.fitCell(DpBox(0, 0, 900, 400), request).height)
    }

    @Test
    fun `fitCell top-aligns so a row of panels lines its headers up`() {
        val cell = DpBox(x = 40, y = 70, width = 900, height = 900)
        val short = PanelLayout.fitCell(cell, PanelRequest(620, 300))
        val tall = PanelLayout.fitCell(cell, PanelRequest(620, 800))
        assertEquals(cell.y, short.y)
        assertEquals(cell.y, tall.y)
    }

    @Test
    fun `stack steps each panel down by one header height so every title shows`() {
        val cells = PanelLayout.stack(3, DpBox(0, 0, 400, 900), PanelRequest(620, 620))
        assertEquals(3, cells.size)
        val step = cells[1].y - cells[0].y
        assertEquals(PanelLayout.MINIMIZED_HEIGHT, step)
        assertEquals(cells[0].y + 2 * step, cells[2].y)
    }

    @Test
    fun `usableRegion insets by EDGE on every side and never goes negative`() {
        assertEquals(DpBox(10, 10, 340, 780), PanelLayout.usableRegion(DpBox(0, 0, 360, 800)))
        val tiny = PanelLayout.usableRegion(DpBox(0, 0, 4, 4))
        assertTrue(tiny.width >= 1 && tiny.height >= 1)
    }

    @Test
    fun `geometry overlap and proximity agree with the desktop definitions`() {
        val a = DpBox(0, 0, 100, 100)
        assertTrue(a.overlaps(DpBox(99, 99, 10, 10)))
        // Touching is not overlapping.
        assertTrue(!a.overlaps(DpBox(100, 0, 10, 10)))
        // But touching IS too close, because panels want GAP between them.
        assertTrue(a.tooClose(DpBox(100, 0, 10, 10)))
        assertTrue(!a.tooClose(DpBox(116, 0, 10, 10)))
    }
}
