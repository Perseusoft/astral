package tech.perseusoft.astral.layout

/**
 * A box in density-independent pixels, in window coordinates.
 *
 * Deliberately not `androidx.compose.ui.unit.DpRect` and not
 * `android.graphics.Rect`: this type is the currency of the whole layout engine
 * and the engine has to be testable on the JVM without an Android runtime. The
 * field names and the `x/y/width/height` shape are the ones
 * `apps/desktop/src/lib/panel-layout.ts` uses, because the arithmetic in
 * [PanelLayout] is a transliteration of that file and a reader comparing the two
 * should not have to translate `right` into `x + width` in their head.
 *
 * Integers because every constant it is compared against (360, 300, 16, 10) is
 * an integer, and because a half-dp seam between two panels is a rendering
 * artefact, not a layout decision.
 */
data class DpBox(
    val x: Int,
    val y: Int,
    val width: Int,
    val height: Int,
) {
    val right: Int get() = x + width
    val bottom: Int get() = y + height
    val area: Int get() = width * height
    val isEmpty: Boolean get() = width <= 0 || height <= 0

    fun overlaps(other: DpBox): Boolean =
        x < other.right && other.x < right && y < other.bottom && other.y < bottom

    /** Does this box come closer to [other] than [gap]? */
    fun tooClose(other: DpBox, gap: Int = PanelLayout.GAP): Boolean = !(
        right + gap <= other.x ||
            other.right + gap <= x ||
            bottom + gap <= other.y ||
            other.bottom + gap <= y
        )

    fun inset(by: Int): DpBox = DpBox(
        x = x + by,
        y = y + by,
        width = (width - 2 * by).coerceAtLeast(0),
        height = (height - 2 * by).coerceAtLeast(0),
    )

    companion object {
        fun ofEdges(left: Int, top: Int, right: Int, bottom: Int): DpBox =
            DpBox(left, top, (right - left).coerceAtLeast(0), (bottom - top).coerceAtLeast(0))
    }
}
