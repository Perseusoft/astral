import CoreGraphics

/// How the panels of one turn are arranged.
public enum PanelArrangement: Sendable, Equatable, CustomStringConvertible {
    /// `columns` × `rows`, all of it on screen at once.
    case grid
    /// No readable grid existed, so the canvas becomes one scrolling column of
    /// panels at their natural height.
    ///
    /// This is the one place iOS deliberately parts from the desktop. The desktop
    /// reaches the same condition — "this canvas cannot hold this many readable
    /// rows" — and answers it by cascading floating panels with a 36pt offset so
    /// every title bar stays grabbable. That answer needs a pointer and a drag.
    /// On a touch canvas the equivalent is a scroll, so the *condition* is shared
    /// arithmetic and only the response differs.
    case scrolling

    public var description: String { self == .grid ? "grid" : "scrolling" }
}

/// Whether the window can pay for a sidebar.
public enum NavigationShape: Sendable, Equatable, CustomStringConvertible {
    /// One column, pushed and popped. A sidebar here would starve the content.
    case stack
    /// A `NavigationSplitView`, with a sidebar of this width.
    case splitView(sidebarWidth: CGFloat)

    public var showsSidebar: Bool {
        if case .splitView = self { return true }
        return false
    }

    public var sidebarWidth: CGFloat {
        if case .splitView(let w) = self { return w }
        return 0
    }

    public var description: String {
        switch self {
        case .stack: return "stack"
        case .splitView(let w): return "splitView(\(Int(w)))"
        }
    }
}

/// Where the composer and the service controls live.
public enum ChromeShape: Sendable, Equatable, CustomStringConvertible {
    /// A full-width bar across the bottom, above the home indicator.
    case compact
    /// Beside the canvas, because the window has a sidebar to put it in.
    case regular
    public var description: String { self == .compact ? "compact" : "regular" }
}

/// How many readable columns this canvas holds — the measured answer to the
/// question `UIDevice` is usually asked.
///
/// This is an **output**. A 320pt Slide Over window on a 12.9" iPad Pro is
/// ``single``; a 1366pt window on the same iPad with its sidebar collapsed is
/// ``triple``; the device did not change between those two sentences.
public enum CanvasShape: Sendable, Equatable, CustomStringConvertible {
    case single, dual, triple

    public init(capacity: Int) {
        switch max(1, min(capacity, PanelLayoutConstants.maxColumns)) {
        case 1: self = .single
        case 2: self = .dual
        default: self = .triple
        }
    }

    public var columns: Int {
        switch self {
        case .single: return 1
        case .dual: return 2
        case .triple: return 3
        }
    }

    public var description: String {
        switch self {
        case .single: return "single"
        case .dual: return "dual"
        case .triple: return "triple"
        }
    }
}

/// The complete layout answer for one window measurement and one panel count.
///
/// Everything a view needs, and nothing a view has to re-derive. A view that
/// finds itself computing a width from `decision` has found a missing field.
public struct LayoutDecision: Sendable, Equatable {
    /// Columns the canvas is split into for *this* panel count.
    public let columns: Int
    /// Rows the canvas is split into for this panel count. 1 when ``arrangement``
    /// is ``PanelArrangement/scrolling``, since the scroll view owns the rows.
    public let rows: Int
    /// The width of one cell.
    public let columnWidth: CGFloat
    /// The height of one cell. Meaningless when scrolling.
    public let rowHeight: CGFloat
    /// What a panel actually draws at: ``columnWidth`` capped at the preferred
    /// tile width, with the remainder left as margin.
    public let panelWidth: CGFloat
    public let arrangement: PanelArrangement
    public let navigation: NavigationShape
    public let chrome: ChromeShape
    /// Columns this canvas *could* hold, independent of how many panels arrived.
    public let capacity: Int
    /// ``capacity`` named.
    public let shape: CanvasShape
    /// The canvas the grid was laid out in: the usable region, minus the sidebar
    /// when one is shown.
    public let canvas: CGSize
    /// The floors actually used, after Dynamic Type scaling — carried so a
    /// surprising decision can be explained without recomputing it.
    public let minColumnWidth: CGFloat
    public let minRowHeight: CGFloat

    public init(
        columns: Int, rows: Int, columnWidth: CGFloat, rowHeight: CGFloat, panelWidth: CGFloat,
        arrangement: PanelArrangement, navigation: NavigationShape, chrome: ChromeShape,
        capacity: Int, canvas: CGSize, minColumnWidth: CGFloat, minRowHeight: CGFloat
    ) {
        self.columns = columns
        self.rows = rows
        self.columnWidth = columnWidth
        self.rowHeight = rowHeight
        self.panelWidth = panelWidth
        self.arrangement = arrangement
        self.navigation = navigation
        self.chrome = chrome
        self.capacity = capacity
        self.shape = CanvasShape(capacity: capacity)
        self.canvas = canvas
        self.minColumnWidth = minColumnWidth
        self.minRowHeight = minRowHeight
    }

    /// A one-line form, for test failure messages and for the debug overlay.
    public var summary: String {
        "\(columns)x\(rows) @\(Int(columnWidth))pt panel=\(Int(panelWidth))pt "
            + "\(arrangement) \(navigation) \(chrome) shape=\(shape) canvas=\(Int(canvas.width))x\(Int(canvas.height))"
    }
}
