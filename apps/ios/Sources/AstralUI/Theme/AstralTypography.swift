import SwiftUI

/// Astral's type scale, mapped onto Dynamic Type.
///
/// The desktop's scale is fixed pixels (`--font-display: 22px`, `--font-body:
/// 14px`, and so on). Transcribing those as fixed point sizes on iOS would break
/// Dynamic Type outright, which is the one accessibility feature users actually
/// change — so each desktop token is mapped to the `TextStyle` whose default size
/// is nearest, and the system scales from there.
///
/// | Desktop token      | px | iOS text style | default |
/// |--------------------|----|----------------|---------|
/// | `--font-display`   | 22 | `.title2`      | 22pt    |
/// | `--font-h1`        | 18 | `.title3`      | 20pt    |
/// | `--font-h2`        | 16 | `.headline`    | 17pt    |
/// | `--font-body`      | 14 | `.subheadline` | 15pt    |
/// | `--font-small`     | 12 | `.footnote`    | 13pt    |
/// | `--font-caption`   | 11 | `.caption`     | 12pt    |
///
/// Nothing here hardcodes a size, so every one of them grows with the user's
/// setting and `AstralLayout` widens the columns to match.
public enum AstralFont {
    public static let display = Font.title2.weight(.bold)
    public static let heading1 = Font.title3.weight(.semibold)
    public static let heading2 = Font.headline.weight(.semibold)
    public static let body = Font.subheadline
    public static let bodyEmphasis = Font.subheadline.weight(.medium)
    public static let small = Font.footnote
    public static let caption = Font.caption
    /// For amounts, ids and anything columnar. `.monospacedDigit()` rather than a
    /// monospaced face, so digits align without the body text changing shape.
    public static let numeric = Font.subheadline.monospacedDigit()
}

/// Spacing, in a scale the whole app shares.
///
/// `gap` and `edge` are the layout's own numbers, repeated here so a view does
/// not reach into `PanelLayoutConstants` for padding that happens to be 16 and
/// then drift when the layout's gap changes for a layout reason.
public enum AstralSpacing {
    public static let hairline: CGFloat = 1
    public static let xs: CGFloat = 4
    public static let sm: CGFloat = 8
    public static let md: CGFloat = 12
    public static let lg: CGFloat = 16
    public static let xl: CGFloat = 24
    public static let xxl: CGFloat = 32
    public static let cornerRadius: CGFloat = 14
    public static let panelCornerRadius: CGFloat = 18
}
