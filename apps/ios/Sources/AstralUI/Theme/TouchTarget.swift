import SwiftUI
import AstralLayout

public extension View {
    /// Guarantee this control is at least 44x44pt, the HIG's floor.
    ///
    /// Applied as a modifier rather than left to each call site because the
    /// failure mode is silent: a 24pt icon button looks correct in a screenshot
    /// and is a coin toss to hit with a thumb. `contentShape` is the part people
    /// forget — without it the *visible* 24pt is still the only tappable region,
    /// and the frame does nothing.
    func astralTouchTarget() -> some View {
        frame(
            minWidth: PanelLayoutConstants.minimumTouchTarget,
            minHeight: PanelLayoutConstants.minimumTouchTarget
        )
        .contentShape(Rectangle())
    }

    /// A label and a hint for VoiceOver, as one call so neither gets forgotten.
    func astralAccessibility(
        _ label: String,
        hint: String? = nil,
        traits: AccessibilityTraits = []
    ) -> some View {
        accessibilityLabel(Text(label))
            .accessibilityHint(hint.map { Text($0) } ?? Text(""))
            .accessibilityAddTraits(traits)
    }
}
