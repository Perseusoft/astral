import CoreGraphics
import AstralLayout

/// What a window of a given size is expected to decide.
///
/// Every field is optional and only the stated ones are checked, so a case can
/// assert "two columns, 366pt each" without also having to restate the chrome.
public struct LayoutExpectation: Sendable {
    public var columns: Int?
    public var rows: Int?
    public var columnWidth: CGFloat?
    public var rowHeight: CGFloat?
    public var panelWidth: CGFloat?
    public var arrangement: PanelArrangement?
    public var navigation: NavigationShape?
    public var chrome: ChromeShape?
    public var capacity: Int?
    public var shape: CanvasShape?
    public var canvasWidth: CGFloat?

    public init(
        columns: Int? = nil, rows: Int? = nil,
        columnWidth: CGFloat? = nil, rowHeight: CGFloat? = nil, panelWidth: CGFloat? = nil,
        arrangement: PanelArrangement? = nil, navigation: NavigationShape? = nil,
        chrome: ChromeShape? = nil, capacity: Int? = nil, shape: CanvasShape? = nil,
        canvasWidth: CGFloat? = nil
    ) {
        self.columns = columns; self.rows = rows
        self.columnWidth = columnWidth; self.rowHeight = rowHeight; self.panelWidth = panelWidth
        self.arrangement = arrangement; self.navigation = navigation
        self.chrome = chrome; self.capacity = capacity; self.shape = shape
        self.canvasWidth = canvasWidth
    }
}

/// One row of the table: a window, a panel count, and the decision it owes.
public struct LayoutCase: Sendable {
    public let name: String
    public let window: WindowMetrics
    public let panelCount: Int
    public let sidebarVisible: Bool
    public let expect: LayoutExpectation

    public init(
        _ name: String,
        _ window: WindowMetrics,
        panels: Int,
        sidebarVisible: Bool = true,
        expect: LayoutExpectation
    ) {
        self.name = name
        self.window = window
        self.panelCount = panels
        self.sidebarVisible = sidebarVisible
        self.expect = expect
    }

    /// Check this case, returning one line per mismatch and nothing on success.
    public func failures() -> [String] {
        let d = LayoutPlanner.plan(panelCount: panelCount, in: window, sidebarVisible: sidebarVisible)
        var out: [String] = []
        func cmp<T: Equatable>(_ label: String, _ expected: T?, _ actual: T) {
            guard let expected else { return }
            if expected != actual { out.append("  \(label): expected \(expected), got \(actual)") }
        }
        cmp("columns", expect.columns, d.columns)
        cmp("rows", expect.rows, d.rows)
        cmp("columnWidth", expect.columnWidth, d.columnWidth)
        cmp("rowHeight", expect.rowHeight, d.rowHeight)
        cmp("panelWidth", expect.panelWidth, d.panelWidth)
        cmp("arrangement", expect.arrangement, d.arrangement)
        cmp("navigation", expect.navigation, d.navigation)
        cmp("chrome", expect.chrome, d.chrome)
        cmp("capacity", expect.capacity, d.capacity)
        cmp("shape", expect.shape, d.shape)
        cmp("canvasWidth", expect.canvasWidth, d.canvas.width)
        if !out.isEmpty { out.insert("  actual: \(d.summary)", at: 0) }
        return out
    }
}
