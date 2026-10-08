import CoreGraphics
import Foundation
import AstralLayout

/// Checks that are about a *property* of the layout rather than one window size.
public enum LayoutProperties {

    // MARK: - Stage Manager

    /// Drag a Stage Manager window across every width from 300pt to 1500pt, one
    /// point at a time, and assert the layout never goes backwards.
    ///
    /// Stage Manager resizes a window continuously while the app is on screen,
    /// so the layout is re-evaluated at every intermediate width. Two invariants
    /// have to hold across that drag, and both are the kind of thing a stray
    /// `>` instead of `>=` would break silently:
    ///
    /// - **Capacity never decreases as the window widens.** A wider window can
    ///   never hold fewer readable columns.
    /// - **A grid never becomes a scroll as the window widens.** If the panels
    ///   fit at 900pt they fit at 901pt.
    ///
    /// Run with the sidebar hidden *and* shown, because the sidebar appearing is
    /// the one place the canvas legitimately shrinks while the window grows —
    /// and the invariants still have to survive it.
    public static func stageManagerDragIsMonotonic() -> [String] {
        var out: [String] = []
        for sidebarVisible in [false, true] {
            for panels in [1, 2, 3] {
                var lastCapacity = 0
                var sawScrollingAfterGrid = false
                var lastWasGrid = false
                for w in stride(from: CGFloat(300), through: 1500, by: 1) {
                    let window = WindowMetrics.iPadStageManagerAwkward.resized(width: w, height: 900)
                    let d = LayoutPlanner.plan(panelCount: panels, in: window, sidebarVisible: sidebarVisible)
                    if d.capacity < lastCapacity {
                        out.append("  capacity fell from \(lastCapacity) to \(d.capacity) at width \(Int(w)) "
                            + "(panels=\(panels), sidebarVisible=\(sidebarVisible))")
                        break
                    }
                    lastCapacity = d.capacity
                    if d.arrangement == .scrolling && lastWasGrid && !sawScrollingAfterGrid {
                        sawScrollingAfterGrid = true
                        out.append("  grid became a scroll at width \(Int(w)) "
                            + "(panels=\(panels), sidebarVisible=\(sidebarVisible))")
                    }
                    lastWasGrid = d.arrangement == .grid
                }
            }
        }
        return out
    }

    /// The exact widths at which a column is won.
    ///
    /// A threshold is the one number a layout engine has to get right to the
    /// point, because it is where a user sees the jump. These are derived from
    /// the arithmetic — `n` columns need `n * 360 + (n - 1) * 16` of canvas, and
    /// the canvas is the window minus 20pt of edge inset — and then asserted one
    /// point either side, which is the only way to catch an off-by-one.
    public static func columnThresholdsAreExact() -> [String] {
        var out: [String] = []
        // Measured on an iPad-shaped window with no horizontal insets and the
        // sidebar hidden, so the only variable is width.
        func capacity(at width: CGFloat) -> Int {
            LayoutPlanner.plan(
                panelCount: 1,
                in: WindowMetrics.iPadProLandscape.resized(width: width, height: 1024),
                sidebarVisible: false
            ).capacity
        }
        // 2 columns: canvas >= 2*360 + 16 = 736, window >= 756.
        if capacity(at: 755) != 1 { out.append("  755pt should hold 1 column, held \(capacity(at: 755))") }
        if capacity(at: 756) != 2 { out.append("  756pt should hold 2 columns, held \(capacity(at: 756))") }
        // 3 columns: canvas >= 3*360 + 32 = 1112, window >= 1132.
        if capacity(at: 1131) != 2 { out.append("  1131pt should hold 2 columns, held \(capacity(at: 1131))") }
        if capacity(at: 1132) != 3 { out.append("  1132pt should hold 3 columns, held \(capacity(at: 1132))") }
        // Never four, however wide the window gets.
        if capacity(at: 4000) != 3 { out.append("  4000pt should still cap at 3 columns, held \(capacity(at: 4000))") }
        return out
    }

    /// The sidebar threshold, to the point.
    ///
    /// A sidebar is earned when the usable region fits the sidebar, a gap, and
    /// one readable column: 320 + 16 + 360 = 696, so a window of 716pt with no
    /// horizontal insets. Asserted either side, with a regular size class so the
    /// system's veto is not what is being measured.
    public static func sidebarThresholdIsExact() -> [String] {
        var out: [String] = []
        func nav(at width: CGFloat) -> NavigationShape {
            LayoutPlanner.navigation(for: WindowMetrics(
                size: CGSize(width: width, height: 1024),
                safeArea: .zero,
                horizontalSizeClass: .regular,
                verticalSizeClass: .regular
            ))
        }
        if nav(at: 715) != .stack {
            out.append("  715pt should not earn a sidebar, got \(nav(at: 715))")
        }
        if nav(at: 716) != .splitView(sidebarWidth: 320) {
            out.append("  716pt should earn a 320pt sidebar, got \(nav(at: 716))")
        }
        return out
    }

    /// A compact horizontal size class can veto a sidebar and can never grant one.
    ///
    /// The system collapses a `NavigationSplitView` at a compact horizontal size
    /// class whatever the app asks for, so a decision that claimed `.splitView`
    /// there would have drifted from the view actually on screen. This is also
    /// the asymmetry that keeps the size class from becoming a device check: it
    /// is only ever allowed to take a sidebar away.
    public static func sizeClassOnlyVetoes() -> [String] {
        var out: [String] = []
        let wide = CGSize(width: 1200, height: 1000)
        let compactWide = WindowMetrics(size: wide, horizontalSizeClass: .compact)
        if LayoutPlanner.navigation(for: compactWide).showsSidebar {
            out.append("  a compact size class at 1200pt should still collapse to a stack")
        }
        // And a regular size class on a narrow window cannot conjure one.
        let regularNarrow = WindowMetrics(size: CGSize(width: 400, height: 1000), horizontalSizeClass: .regular)
        if LayoutPlanner.navigation(for: regularNarrow).showsSidebar {
            out.append("  a regular size class at 400pt should not earn a sidebar")
        }
        // An unknown size class (nil) falls back to the arithmetic alone.
        let unknown = WindowMetrics(size: wide, horizontalSizeClass: nil)
        if !LayoutPlanner.navigation(for: unknown).showsSidebar {
            out.append("  with no size class reported, 1200pt should earn a sidebar on arithmetic alone")
        }
        return out
    }

    /// Accessibility sizes take columns away, monotonically.
    ///
    /// Walking up the Dynamic Type steps must never *add* a column: more text
    /// cannot mean more columns. The widest iPad is the only window with room to
    /// lose any, which is why it is the one measured.
    public static func largerTextNeverAddsColumns() -> [String] {
        var out: [String] = []
        var last = Int.max
        for step in DynamicTypeStep.allCases {
            let d = LayoutPlanner.plan(
                panelCount: 3,
                in: WindowMetrics.iPadProLandscape.withTypeStep(step),
                sidebarVisible: false
            )
            if d.capacity > last {
                out.append("  capacity rose from \(last) to \(d.capacity) at \(step)")
            }
            last = d.capacity
        }
        if last != 1 {
            out.append("  the largest accessibility size should leave one column, left \(last)")
        }
        return out
    }

    /// Planning is a pure function of the measurement.
    ///
    /// Nothing about the decision may depend on time, on a device, or on what was
    /// planned before. If this ever fails, some global crept in.
    public static func planningIsPure() -> [String] {
        var out: [String] = []
        for c in LayoutCases.all {
            let a = LayoutPlanner.plan(panelCount: c.panelCount, in: c.window, sidebarVisible: c.sidebarVisible)
            let b = LayoutPlanner.plan(panelCount: c.panelCount, in: c.window, sidebarVisible: c.sidebarVisible)
            if a != b { out.append("  \(c.name) planned differently twice") }
        }
        return out
    }

    /// A panel is never laid out wider than its canvas.
    ///
    /// The floor of 360 is a floor on *splitting* a canvas, not on drawing a
    /// panel — below it the panel shrinks rather than hanging its header off the
    /// edge. That distinction is easy to lose in a refactor, so it is asserted
    /// across every case in the table plus a sweep of very narrow windows.
    public static func panelsNeverExceedTheirCanvas() -> [String] {
        var out: [String] = []
        func check(_ label: String, _ d: LayoutDecision) {
            let used = CGFloat(d.columns) * d.columnWidth + CGFloat(d.columns - 1) * PanelLayoutConstants.gap
            if used > d.canvas.width + 1 {
                out.append("  \(label): grid uses \(Int(used))pt of a \(Int(d.canvas.width))pt canvas")
            }
            if d.panelWidth > d.columnWidth {
                out.append("  \(label): panel \(Int(d.panelWidth))pt in a \(Int(d.columnWidth))pt column")
            }
        }
        for c in LayoutCases.all {
            check(c.name, LayoutPlanner.plan(panelCount: c.panelCount, in: c.window, sidebarVisible: c.sidebarVisible))
        }
        for w in stride(from: CGFloat(120), through: 400, by: 7) {
            for panels in [1, 2, 4] {
                let window = WindowMetrics(size: CGSize(width: w, height: 600), horizontalSizeClass: .compact)
                check("narrow \(Int(w))pt x\(panels)", LayoutPlanner.plan(panelCount: panels, in: window))
            }
        }
        return out
    }

    /// 44pt touch targets, from the HIG, asserted so nobody tidies the constant
    /// away.
    public static func touchTargetFloorIsHIG() -> [String] {
        PanelLayoutConstants.minimumTouchTarget == 44
            ? []
            : ["  minimumTouchTarget is \(PanelLayoutConstants.minimumTouchTarget)pt, should be 44pt"]
    }
}
