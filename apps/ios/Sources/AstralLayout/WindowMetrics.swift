import CoreGraphics

/// A size class, mirrored out of SwiftUI so this module stays testable.
public enum WindowSizeClass: Sendable, Equatable, CustomStringConvertible {
    case compact, regular
    public var description: String { self == .compact ? "compact" : "regular" }
}

/// Insets the system has already spoken for: the dynamic island and the status
/// bar at the top, the home indicator at the bottom, and — in landscape on a
/// notched device — the sensor housing at one side.
public struct SafeAreaInsets: Sendable, Equatable {
    public var top: CGFloat
    public var leading: CGFloat
    public var bottom: CGFloat
    public var trailing: CGFloat

    public init(top: CGFloat = 0, leading: CGFloat = 0, bottom: CGFloat = 0, trailing: CGFloat = 0) {
        self.top = top; self.leading = leading; self.bottom = bottom; self.trailing = trailing
    }

    public static let zero = SafeAreaInsets()

    public var horizontal: CGFloat { leading + trailing }
    public var vertical: CGFloat { top + bottom }
}

/// Everything the layout is allowed to know.
///
/// ## The rule this type exists to enforce
///
/// **Device class is an output of measuring the current window, never an input.**
///
/// There is deliberately no `idiom`, no `isPad`, no `deviceName` and no model
/// list on this struct, and none anywhere else in `AstralLayout`. That is not
/// stylistic tidiness; it is the only way to get iPadOS right, because on iPadOS
/// the window your app gets is not the device:
///
/// - An iPad in **Slide Over** hands you a ~320pt window — narrower than any
///   iPhone Astral supports.
/// - An iPad in **Split View** hands you anything from a third to two thirds of
///   the screen, and reports a *compact* horizontal size class at the narrow
///   settings even though `userInterfaceIdiom` still says `.pad`.
/// - **Stage Manager** hands you a window the user drags to an arbitrary size,
///   continuously, while your views are on screen. Every frame of that drag is a
///   new measurement and the layout has to follow it without a jump.
/// - An iPhone Pro Max in landscape (932pt) is wider than an iPad mini in
///   portrait (744pt), so even "phone vs tablet" does not order the widths.
///
/// `if UIDevice.current.userInterfaceIdiom == .pad` is wrong in all four cases,
/// and it is the single most common way an iPad layout breaks. A test in
/// `AstralLayoutChecks` greps this module's own sources for those symbols and
/// fails if one appears, so the rule is enforced rather than remembered.
///
/// ## What is measured
///
/// - ``size`` — the window's size, from a `GeometryReader` at the root. Under
///   Stage Manager this changes continuously.
/// - ``safeArea`` — subtracted before any arithmetic, so a dynamic island never
///   eats a column's worth of width silently.
/// - ``horizontalSizeClass`` / ``verticalSizeClass`` — the system's own opinion.
///   Corroborating input, not the decision: see ``LayoutPlanner`` for the one
///   place it is allowed to override the arithmetic, and why.
/// - ``typeStep`` — the user's Dynamic Type setting, which changes how wide a
///   column has to be to stay readable.
public struct WindowMetrics: Sendable, Equatable {
    public var size: CGSize
    public var safeArea: SafeAreaInsets
    public var horizontalSizeClass: WindowSizeClass?
    public var verticalSizeClass: WindowSizeClass?
    public var typeStep: DynamicTypeStep

    public init(
        size: CGSize,
        safeArea: SafeAreaInsets = .zero,
        horizontalSizeClass: WindowSizeClass? = nil,
        verticalSizeClass: WindowSizeClass? = nil,
        typeStep: DynamicTypeStep = .default
    ) {
        self.size = size
        self.safeArea = safeArea
        self.horizontalSizeClass = horizontalSizeClass
        self.verticalSizeClass = verticalSizeClass
        self.typeStep = typeStep
    }

    /// The window inset by the safe area and then by ``PanelLayoutConstants/edge``
    /// on every side — the desktop's `usableRegion`, with the safe area added,
    /// because a desktop window does not have a home indicator across its bottom.
    public var usableRegion: CGSize {
        CGSize(
            width: max(1, size.width - safeArea.horizontal - 2 * PanelLayoutConstants.edge),
            height: max(1, size.height - safeArea.vertical - 2 * PanelLayoutConstants.edge)
        )
    }

    /// ``PanelLayoutConstants/minColumnWidth`` at this window's text size.
    public var effectiveMinColumnWidth: CGFloat {
        (PanelLayoutConstants.minColumnWidth * typeStep.widthMultiplier).rounded()
    }

    /// ``PanelLayoutConstants/minRowHeight`` at this window's text size.
    public var effectiveMinRowHeight: CGFloat {
        (PanelLayoutConstants.minRowHeight * typeStep.heightMultiplier).rounded()
    }

    /// ``PanelLayoutConstants/preferredTileWidth`` at this window's text size.
    /// A comfortable measure is a count of characters, not of points, so the cap
    /// on how wide a panel grows has to move with the glyphs.
    public var effectivePreferredTileWidth: CGFloat {
        (PanelLayoutConstants.preferredTileWidth * typeStep.widthMultiplier).rounded()
    }

    /// The sidebar width this window would use if it showed one, scaled for text
    /// size and then capped so the sidebar can never eat the canvas.
    public var effectiveSidebarWidth: CGFloat {
        min(
            PanelLayoutConstants.maxSidebarWidth,
            (PanelLayoutConstants.sidebarWidth * typeStep.widthMultiplier).rounded()
        )
    }
}
