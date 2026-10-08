package tech.perseusoft.astral.layout

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The breakpoints, pinned.
 *
 * These are androidx's published `WindowSizeClass` breakpoints, and they are
 * asserted here because this app computes the class itself (from any box, not
 * only the Activity's window) and a transcription that drifts from the platform
 * is worse than not transcribing it: the app would disagree with Material's own
 * components about what size it is.
 */
class AstralSizeClassTest {

    @Test
    fun `width breakpoints are 600 and 840`() {
        assertEquals(AstralSizeClass.COMPACT, AstralSizeClass.ofWidth(0))
        assertEquals(AstralSizeClass.COMPACT, AstralSizeClass.ofWidth(599))
        assertEquals(AstralSizeClass.MEDIUM, AstralSizeClass.ofWidth(600))
        assertEquals(AstralSizeClass.MEDIUM, AstralSizeClass.ofWidth(839))
        assertEquals(AstralSizeClass.EXPANDED, AstralSizeClass.ofWidth(840))
    }

    @Test
    fun `height breakpoints are 480 and 900`() {
        assertEquals(AstralSizeClass.COMPACT, AstralSizeClass.ofHeight(479))
        assertEquals(AstralSizeClass.MEDIUM, AstralSizeClass.ofHeight(480))
        assertEquals(AstralSizeClass.MEDIUM, AstralSizeClass.ofHeight(899))
        assertEquals(AstralSizeClass.EXPANDED, AstralSizeClass.ofHeight(900))
    }

    @Test
    fun `a pane answers for itself and not for the window it is in`() {
        // The open Fold: an EXPANDED-adjacent window made of two COMPACT panes.
        // This asymmetry is the reason the size class is computed from a box.
        val plan = LayoutPlanner.plan(Windows.FoldBook)
        assertEquals(AstralSizeClass.MEDIUM, plan.widthClass)
        plan.panes.forEach { assertEquals(AstralSizeClass.COMPACT, it.widthClass) }
    }

    @Test
    fun `the same window always decides the same thing`() {
        // Trivially true of a pure function, and worth stating: there is no
        // cached device type, no first-launch probe and no stored preference in
        // the path from a measurement to a layout.
        val a = LayoutPlanner.plan(Windows.Tablet840)
        val b = LayoutPlanner.plan(Windows.Tablet840.copy())
        assertEquals(a, b)
    }
}
