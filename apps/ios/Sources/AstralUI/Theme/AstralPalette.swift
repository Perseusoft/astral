import SwiftUI

/// Astral's colours, in both appearances.
///
/// Every value is transcribed from `apps/desktop/src/index.css` — the `:root`
/// block is dark and the `[data-theme="light"]` block is light — rather than
/// picked again for iOS. The light values in particular are not eyeballed
/// counterparts of the dark ones: that file's comments record that an earlier
/// light palette measured 2.33:1 to 4.14:1 and failed WCAG AA nearly everywhere,
/// and the current values were solved against the theme's most demanding
/// surface. Re-deriving them here would have thrown that work away.
///
/// ### Why Swift and not an asset catalog
///
/// Asset catalogs are the idiomatic place for a dynamic colour, and they are
/// also a compiled binary blob that only Xcode can produce, invisible in a diff
/// and impossible to compare against the CSS. Keeping the hexes in Swift means a
/// reviewer can put this file and `index.css` side by side, and it means the
/// package builds without Xcode.
///
/// ### Appearance
///
/// iOS follows the system appearance here, which is the platform convention and
/// what the HIG expects. This is a deliberate difference from the desktop, which
/// has its own in-app theme toggle and therefore declares `color-scheme`
/// explicitly rather than inferring it. On iOS the switch is in Settings and an
/// app that ignores it is the one behaving oddly. The in-app override exists in
/// ``AstralAppearance`` for when a user wants it, defaulting to `.system`.
public enum AstralPalette {

    // MARK: - Dark (`:root` in index.css)

    public enum Dark {
        public static let bg = Color(hex: 0x0A0A14)
        public static let surface1 = Color(white: 1, opacity: 0.04)
        public static let surface2 = Color(white: 1, opacity: 0.07)
        /// Panels have to occlude what is behind them; `surface1` at 4% bleeds
        /// where panels overlap, so the panel background is effectively opaque.
        public static let panel = Color(red: 14/255, green: 10/255, blue: 24/255, opacity: 0.92)
        public static let borderSubtle = Color(white: 1, opacity: 0.06)
        public static let borderDefault = Color(white: 1, opacity: 0.10)
        public static let textPrimary = Color(white: 1, opacity: 1.0)
        public static let textSecondary = Color(white: 1, opacity: 0.75)
        public static let textMuted = Color(white: 1, opacity: 0.45)
        public static let textGhost = Color(white: 1, opacity: 0.30)
        public static let accent = Color(hex: 0xFF7A3D)
        public static let accentBackground = Color(red: 255/255, green: 122/255, blue: 61/255, opacity: 0.12)
        /// The token that exists to be text. Separate from `accent` because no
        /// single value can both carry dark ink as a fill and read as text.
        public static let accentText = Color(hex: 0xFFB84D)
        public static let amber = Color(hex: 0xFFB84D)
        public static let tangerine = Color(hex: 0xFF7A3D)
        public static let horizon = Color(hex: 0x00C9DB)
        public static let green = Color(hex: 0x1D9E75)
        public static let red = Color(hex: 0xE24B4A)
        public static let inputBackground = Color(white: 1, opacity: 0.03)
        public static let inputBorder = Color(white: 1, opacity: 0.08)
    }

    // MARK: - Light (`[data-theme="light"]` in index.css)

    public enum Light {
        public static let bg = Color(hex: 0xF5F5F7)
        public static let surface1 = Color(white: 0, opacity: 0.03)
        public static let surface2 = Color(white: 0, opacity: 0.06)
        public static let panel = Color(red: 245/255, green: 245/255, blue: 247/255, opacity: 0.94)
        public static let borderSubtle = Color(white: 0, opacity: 0.06)
        public static let borderDefault = Color(white: 0, opacity: 0.12)
        public static let textPrimary = Color(white: 0, opacity: 0.87)
        public static let textSecondary = Color(white: 0, opacity: 0.55)
        public static let textMuted = Color(white: 0, opacity: 0.35)
        public static let textGhost = Color(white: 0, opacity: 0.18)
        public static let accent = Color(hex: 0xC45B24)
        public static let accentBackground = Color(red: 196/255, green: 91/255, blue: 36/255, opacity: 0.10)
        public static let accentText = Color(hex: 0xA54C1C)
        public static let amber = Color(hex: 0xA46F1E)
        public static let tangerine = Color(hex: 0xC45B24)
        public static let horizon = Color(hex: 0x00707C)
        public static let green = Color(hex: 0x0B744F)
        public static let red = Color(hex: 0xC32828)
        public static let inputBackground = Color(white: 0, opacity: 0.02)
        public static let inputBorder = Color(white: 0, opacity: 0.08)
    }
}

/// The resolved palette for one appearance.
///
/// Views read this out of the environment rather than branching on
/// `colorScheme` at each use, so a new token is added in one place and a view
/// that forgets to handle light mode cannot compile.
public struct AstralColors: Sendable {
    public let bg: Color
    public let surface1: Color
    public let surface2: Color
    public let panel: Color
    public let borderSubtle: Color
    public let borderDefault: Color
    public let textPrimary: Color
    public let textSecondary: Color
    public let textMuted: Color
    public let textGhost: Color
    public let accent: Color
    public let accentBackground: Color
    public let accentText: Color
    public let amber: Color
    public let horizon: Color
    public let green: Color
    public let red: Color
    public let inputBackground: Color
    public let inputBorder: Color

    public static let dark = AstralColors(
        bg: AstralPalette.Dark.bg,
        surface1: AstralPalette.Dark.surface1,
        surface2: AstralPalette.Dark.surface2,
        panel: AstralPalette.Dark.panel,
        borderSubtle: AstralPalette.Dark.borderSubtle,
        borderDefault: AstralPalette.Dark.borderDefault,
        textPrimary: AstralPalette.Dark.textPrimary,
        textSecondary: AstralPalette.Dark.textSecondary,
        textMuted: AstralPalette.Dark.textMuted,
        textGhost: AstralPalette.Dark.textGhost,
        accent: AstralPalette.Dark.accent,
        accentBackground: AstralPalette.Dark.accentBackground,
        accentText: AstralPalette.Dark.accentText,
        amber: AstralPalette.Dark.amber,
        horizon: AstralPalette.Dark.horizon,
        green: AstralPalette.Dark.green,
        red: AstralPalette.Dark.red,
        inputBackground: AstralPalette.Dark.inputBackground,
        inputBorder: AstralPalette.Dark.inputBorder
    )

    public static let light = AstralColors(
        bg: AstralPalette.Light.bg,
        surface1: AstralPalette.Light.surface1,
        surface2: AstralPalette.Light.surface2,
        panel: AstralPalette.Light.panel,
        borderSubtle: AstralPalette.Light.borderSubtle,
        borderDefault: AstralPalette.Light.borderDefault,
        textPrimary: AstralPalette.Light.textPrimary,
        textSecondary: AstralPalette.Light.textSecondary,
        textMuted: AstralPalette.Light.textMuted,
        textGhost: AstralPalette.Light.textGhost,
        accent: AstralPalette.Light.accent,
        accentBackground: AstralPalette.Light.accentBackground,
        accentText: AstralPalette.Light.accentText,
        amber: AstralPalette.Light.amber,
        horizon: AstralPalette.Light.horizon,
        green: AstralPalette.Light.green,
        red: AstralPalette.Light.red,
        inputBackground: AstralPalette.Light.inputBackground,
        inputBorder: AstralPalette.Light.inputBorder
    )

    public static func resolved(for scheme: ColorScheme) -> AstralColors {
        scheme == .dark ? .dark : .light
    }
}

public extension Color {
    /// `Color(hex: 0xFF7A3D)`, so the Swift reads like the CSS it came from.
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }
}

private struct AstralColorsKey: EnvironmentKey {
    static let defaultValue = AstralColors.dark
}

public extension EnvironmentValues {
    /// Astral's palette, already resolved for the current appearance.
    var astralColors: AstralColors {
        get { self[AstralColorsKey.self] }
        set { self[AstralColorsKey.self] = newValue }
    }
}

/// Which appearance Astral paints in.
///
/// `.system` is the default and the right answer on iOS. The overrides exist
/// because the desktop has them and a user who has set Astral to light on their
/// laptop may expect the same on their iPad.
public enum AstralAppearance: String, CaseIterable, Sendable, Identifiable {
    case system, light, dark
    public var id: String { rawValue }

    public var label: String {
        switch self {
        case .system: return "System"
        case .light: return "Light"
        case .dark: return "Dark"
        }
    }

    /// `nil` means "do not override", which is what `.preferredColorScheme`
    /// wants in order to follow the system.
    public var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

public extension View {
    /// Resolve Astral's palette for the current appearance and put it in the
    /// environment. Applied once, at the root.
    func astralTheme() -> some View {
        modifier(AstralThemeModifier())
    }
}

private struct AstralThemeModifier: ViewModifier {
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        let colors = AstralColors.resolved(for: colorScheme)
        return content
            .environment(\.astralColors, colors)
            .tint(colors.accent)
            .background(colors.bg)
    }
}
