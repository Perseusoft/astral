import CoreGraphics
import Foundation

/// Where panels go, as arithmetic — the iOS half of
/// `apps/desktop/src/lib/panel-layout.ts`.
///
/// The desktop module's `tile()` is ported here line for line, because the
/// product claim is that Astral makes the *same* layout decision on every
/// surface: a user who sees two panels side by side on an iPad should see the
/// arrangement the desktop would choose for a canvas of that width. If the two
/// implementations drifted, that claim would quietly stop being true and nothing
/// would catch it — so the formulas below are the same formulas, with the same
/// `floor`s in the same places, and the constants come from the same source.
///
/// Three things iOS adds, all of them measured rather than guessed:
///
/// 1. **The safe area is subtracted first.** A desktop window does not have a
///    dynamic island or a home indicator; an iPhone's usable region is smaller
///    than its window and the difference is a column's worth of width in
///    landscape.
/// 2. **Dynamic Type scales the floors.** 360pt is readable at the default text
///    size. At `.accessibility3` it is not, and the correct response is one
///    column of 748pt rather than two columns of 366pt.
/// 3. **The sidebar is subtracted before tiling.** The desktop's `planArrival`
///    is handed the *canvas*, not the window. On iOS the canvas is the detail
///    column of a `NavigationSplitView`, so the sidebar comes off the top before
///    any column arithmetic — which is what makes the two surfaces agree for
///    equal canvas widths instead of equal window widths.
public enum LayoutPlanner {
    /// How many readable columns fit in `width`.
    ///
    /// `floor((width + gap) / (minColumnWidth + gap))`, clamped to
    /// `1...maxColumns`. The `+ gap` is not decoration: n columns need
    /// `n * min + (n - 1) * gap`, and adding one gap to both sides turns that
    /// into a clean division. The clamp to at least 1 matches the desktop's
    /// `Math.max(1, ...)`: on a canvas narrower than one readable panel there is
    /// no arrangement that helps, and a single cramped column is still better
    /// than a panel hanging off the edge.
    public static func columnsThatFit(in width: CGFloat, minColumnWidth: CGFloat) -> Int {
        guard width > 0, minColumnWidth > 0 else { return 1 }
        let fit = Int(((width + PanelLayoutConstants.gap) / (minColumnWidth + PanelLayoutConstants.gap)).rounded(.down))
        return max(1, min(fit, PanelLayoutConstants.maxColumns))
    }

    /// How many readable rows fit in `height`. Not clamped to a maximum: the
    /// desktop does not cap rows either, because a tall narrow canvas stacking
    /// four full-width panels is a good outcome.
    public static func rowsThatFit(in height: CGFloat, minRowHeight: CGFloat) -> Int {
        guard height > 0, minRowHeight > 0 else { return 1 }
        let fit = Int(((height + PanelLayoutConstants.gap) / (minRowHeight + PanelLayoutConstants.gap)).rounded(.down))
        return max(1, fit)
    }

    /// Does this window earn a sidebar?
    ///
    /// Two conditions, and both have to hold.
    ///
    /// **The arithmetic.** The usable region must fit a sidebar, a gap, and at
    /// least one *readable* column after it. Anything less and the sidebar is
    /// taking width from the only thing the user came for. Because the floor
    /// scales with Dynamic Type and the sidebar does too, this threshold moves:
    /// an iPad in portrait earns a sidebar at the default text size and does not
    /// at `.accessibility3`, which is correct and is asserted in the checks.
    ///
    /// **The system's opinion.** When the horizontal size class is `compact`,
    /// iPadOS and iOS will collapse a `NavigationSplitView` to a stack whatever
    /// we ask for, so claiming `.splitView` there would mean the decision this
    /// type reports and the view actually built had drifted apart. The size class
    /// is therefore allowed to veto, and only to veto — it can never *grant* a
    /// sidebar the width arithmetic refused. It is also not a device check: a
    /// compact horizontal class is the system telling us the window is narrow,
    /// which is a measurement, and in practice the two conditions agree (an iPad
    /// at 320pt in Slide Over reports compact *and* fails the arithmetic).
    public static func navigation(for window: WindowMetrics) -> NavigationShape {
        let sidebar = window.effectiveSidebarWidth
        let needed = sidebar + PanelLayoutConstants.gap + window.effectiveMinColumnWidth
        guard window.usableRegion.width >= needed else { return .stack }
        if window.horizontalSizeClass == .compact { return .stack }
        return .splitView(sidebarWidth: sidebar)
    }

    /// Lay out `panelCount` panels in this window.
    ///
    /// - Parameters:
    ///   - panelCount: how many panels this turn is about to deliver. The
    ///     desktop over-counts rather than under-counts for the same reason: a
    ///     slightly narrower panel is a far cheaper mistake than an overlap.
    ///   - window: the current measurement. Not the device.
    ///   - sidebarVisible: whether the sidebar is on screen right now.
    ///     `NavigationSplitView` lets the user collapse it on iPad, and when they
    ///     do, the canvas grows and the grid has to re-plan — that is the whole
    ///     point of planning from a measurement. Collapsing the sidebar on a
    ///     12.9" iPad in landscape is, in fact, the only way to reach three
    ///     columns on any iPad made.
    public static func plan(
        panelCount: Int,
        in window: WindowMetrics,
        sidebarVisible: Bool = true
    ) -> LayoutDecision {
        let count = max(1, panelCount)
        let region = window.usableRegion
        let nav = navigation(for: window)
        let minCol = window.effectiveMinColumnWidth
        let minRow = window.effectiveMinRowHeight

        // The canvas: the usable region minus the sidebar, when a sidebar is both
        // earned and on screen. This is the width that must agree with a desktop
        // canvas of the same size.
        let sidebarCost = (nav.showsSidebar && sidebarVisible)
            ? nav.sidebarWidth + PanelLayoutConstants.gap
            : 0
        let canvas = CGSize(
            width: max(1, region.width - sidebarCost),
            height: region.height
        )

        let capacity = columnsThatFit(in: canvas.width, minColumnWidth: minCol)
        let maxRows = rowsThatFit(in: canvas.height, minRowHeight: minRow)

        // Ported from `tile()`: rows first from the columns available, then the
        // column count re-derived from the rows so the grid is balanced. Four
        // panels become 2x2 rather than three on top and one orphan below; five
        // become 3 over 2.
        let rows = Int((Double(count) / Double(min(count, capacity))).rounded(.up))

        guard rows <= maxRows else {
            // No readable grid exists. One scrolling column of panels at their
            // natural height — see `PanelArrangement.scrolling` for why this and
            // not the desktop's cascade.
            let width = canvas.width
            return LayoutDecision(
                columns: 1,
                rows: 1,
                columnWidth: width,
                rowHeight: max(minRow, canvas.height),
                panelWidth: min(width, window.effectivePreferredTileWidth),
                arrangement: .scrolling,
                navigation: nav,
                chrome: nav.showsSidebar ? .regular : .compact,
                capacity: capacity,
                canvas: canvas,
                minColumnWidth: minCol,
                minRowHeight: minRow
            )
        }

        let cols = Int((Double(count) / Double(rows)).rounded(.up))
        let gaps = CGFloat(cols - 1) * PanelLayoutConstants.gap
        let columnWidth = ((canvas.width - gaps) / CGFloat(cols)).rounded(.down)
        let rowGaps = CGFloat(rows - 1) * PanelLayoutConstants.gap
        let rowHeight = ((canvas.height - rowGaps) / CGFloat(rows)).rounded(.down)

        return LayoutDecision(
            columns: cols,
            rows: rows,
            columnWidth: max(1, columnWidth),
            rowHeight: max(1, rowHeight),
            // `fitCell`: grow into the cell up to the preferred tile width, and
            // shrink without limit below the floor if the cell is narrower —
            // a panel wider than its canvas is worse than a cramped one, because
            // half its header would be off screen.
            panelWidth: min(max(1, columnWidth), window.effectivePreferredTileWidth),
            arrangement: .grid,
            navigation: nav,
            chrome: nav.showsSidebar ? .regular : .compact,
            capacity: capacity,
            canvas: canvas,
            minColumnWidth: minCol,
            minRowHeight: minRow
        )
    }
}
