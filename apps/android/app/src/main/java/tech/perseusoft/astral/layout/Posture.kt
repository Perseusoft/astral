package tech.perseusoft.astral.layout

/**
 * What the device is doing right now, as opposed to what it is.
 *
 * A Fold is four different postures over the course of a minute and the only
 * honest way to describe it is as a state the window is *in*. This enum is
 * produced by measuring ([LayoutPlanner.plan]); it is never supplied by a caller
 * and never stored.
 */
enum class Posture {
    /**
     * One continuous area. A phone, a tablet, a closed Fold, and an open Fold
     * lying flat on a table with a non-separating hinge are all FLAT, and all
     * get the same treatment: lay out in the whole window.
     */
    FLAT,

    /**
     * Vertical hinge, half-opened: the device is held like a book. Two
     * side-by-side pages, each its own column.
     */
    BOOK,

    /**
     * Horizontal hinge, half-opened: the bottom half lies on the table, the top
     * half stands up. The top pane is for looking at and the bottom pane is for
     * touching — the user's hands are resting beside the lower half and reaching
     * up to the vertical screen is both uncomfortable and wobbles the device.
     */
    TABLETOP,

    /**
     * Flat, but the hinge still separates the window — a dual-screen device, or
     * a fold androidx reports as separating while open. Visually one surface, so
     * no book metaphor, but content still must not cross the seam.
     */
    SEPARATED,
    ;

    /** Does this posture divide the window into more than one pane? */
    val isSplit: Boolean get() = this != FLAT
}
