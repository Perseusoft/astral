import CoreGraphics

/// A Dynamic Type setting, as a number the layout can do arithmetic with.
///
/// SwiftUI's `DynamicTypeSize` lives in SwiftUI, and this module is deliberately
/// free of it so the layout decision can be tested without a view hierarchy or a
/// simulator. `AstralUI` bridges one to the other in exactly one place
/// (`DynamicTypeStep.init(_: DynamicTypeSize)`).
///
/// ### Why the layout cares at all
///
/// `minColumnWidth` of 360 is the width a *card list at the default text size*
/// is readable at. At `.accessibility3` every string in that card is 1.6× taller
/// and correspondingly longer on screen, so 360pt stops being readable and the
/// honest answer is fewer columns, not smaller type. This is the part most apps
/// skip: they scale the font and leave the grid alone, and the result is three
/// columns of three-word lines.
public enum DynamicTypeStep: Int, CaseIterable, Sendable, Comparable, CustomStringConvertible {
    case xSmall, small, medium, large, xLarge, xxLarge, xxxLarge
    case accessibility1, accessibility2, accessibility3, accessibility4, accessibility5

    /// The system default, and the step every unscaled number in
    /// ``PanelLayoutConstants`` is expressed at.
    public static let `default`: DynamicTypeStep = .large

    public static func < (lhs: DynamicTypeStep, rhs: DynamicTypeStep) -> Bool {
        lhs.rawValue < rhs.rawValue
    }

    /// True for the five sizes behind the accessibility switch, where iOS itself
    /// changes layout behaviour (toolbars stack, labels move below icons).
    public var isAccessibilitySize: Bool { self >= .accessibility1 }

    /// How much wider a column has to be to stay readable at this step.
    ///
    /// These track the ratio of each step's body point size to `.large`'s 17pt,
    /// rounded to something a human can check: a column is not required to grow
    /// exactly as fast as the glyphs, because longer lines also wrap later. The
    /// accessibility steps are the ones that matter — they are what turn an iPad
    /// in portrait from two columns into one.
    public var widthMultiplier: CGFloat {
        switch self {
        case .xSmall, .small, .medium, .large: return 1.00
        case .xLarge: return 1.05
        case .xxLarge: return 1.10
        case .xxxLarge: return 1.15
        case .accessibility1: return 1.30
        case .accessibility2: return 1.45
        case .accessibility3: return 1.60
        case .accessibility4: return 1.75
        case .accessibility5: return 1.90
        }
    }

    /// Rows scale with the same factor: a panel body at `.accessibility5` needs
    /// nearly twice the height to show the same three rows it showed at `.large`,
    /// and a 300pt row there is a header and one clipped line.
    public var heightMultiplier: CGFloat { widthMultiplier }

    public var description: String {
        switch self {
        case .xSmall: return "xSmall"
        case .small: return "small"
        case .medium: return "medium"
        case .large: return "large"
        case .xLarge: return "xLarge"
        case .xxLarge: return "xxLarge"
        case .xxxLarge: return "xxxLarge"
        case .accessibility1: return "accessibility1"
        case .accessibility2: return "accessibility2"
        case .accessibility3: return "accessibility3"
        case .accessibility4: return "accessibility4"
        case .accessibility5: return "accessibility5"
        }
    }
}
