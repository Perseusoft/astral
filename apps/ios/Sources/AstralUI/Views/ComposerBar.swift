import SwiftUI
import AstralLayout

/// The sentence the user types, and the only control that is always on screen.
///
/// ### Keyboard
///
/// Attached with `.safeAreaInset(edge: .bottom)` by its container, which is what
/// makes keyboard avoidance correct without any notification observing: SwiftUI
/// treats the keyboard as a safe-area inset, so a bottom inset view rises with
/// it and the canvas above shrinks by exactly the right amount. The common bug
/// — a composer the keyboard covers, or a canvas that scrolls under it — comes
/// from doing this by hand with `UIResponder` notifications.
///
/// ### Home indicator
///
/// The bar paints its background into the bottom safe area and keeps its content
/// out of it, so the blur runs to the edge of the glass while nothing tappable
/// sits under the home indicator — where a swipe would dismiss the app instead
/// of pressing the button.
public struct ComposerBar: View {
    @Environment(\.astralColors) private var colors
    @Environment(\.dynamicTypeSize) private var typeSize

    @Binding private var text: String

    /// Focus is owned by whoever owns the screen, not by this view.
    ///
    /// Passing the binding rather than declaring `@FocusState` here means the
    /// composer is a pure function of its inputs: it can be previewed at any
    /// size without a running app, and the one place that knows whether the
    /// keyboard should be up is the same place that knows whether a turn is in
    /// flight. It also keeps every stateful declaration in `AstralAppShell`.
    private let focused: FocusState<Bool>.Binding

    private let isWorking: Bool
    private let onSubmit: (String) -> Void
    private let onCancel: () -> Void

    public init(
        text: Binding<String>,
        focused: FocusState<Bool>.Binding,
        isWorking: Bool,
        onSubmit: @escaping (String) -> Void,
        onCancel: @escaping () -> Void
    ) {
        self._text = text
        self.focused = focused
        self.isWorking = isWorking
        self.onSubmit = onSubmit
        self.onCancel = onCancel
    }

    public var body: some View {
        // At accessibility text sizes the field and the button stop fitting on
        // one line, so the button moves below the field. iOS does the same thing
        // to its own toolbars at these sizes; an app that does not is where the
        // send button ends up 12pt wide.
        let stacked = typeSize.isAccessibilitySize

        VStack(spacing: AstralSpacing.sm) {
            if stacked {
                field
                actionButton.frame(maxWidth: .infinity)
            } else {
                HStack(spacing: AstralSpacing.sm) {
                    field
                    actionButton
                }
            }
        }
        .padding(.horizontal, AstralSpacing.lg)
        .padding(.top, AstralSpacing.md)
        .padding(.bottom, AstralSpacing.md)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(colors.borderSubtle)
                .frame(height: AstralSpacing.hairline)
        }
    }

    private var field: some View {
        TextField("Ask Astral", text: $text, axis: .vertical)
            .textFieldStyle(.plain)
            .font(AstralFont.body)
            .foregroundStyle(colors.textPrimary)
            .lineLimit(1...5)
            .focused(focused)
            .submitLabel(.send)
            .onSubmit(submit)
            .padding(.horizontal, AstralSpacing.md)
            .padding(.vertical, AstralSpacing.sm)
            .frame(minHeight: PanelLayoutConstants.minimumTouchTarget)
            .background(colors.inputBackground, in: RoundedRectangle(cornerRadius: AstralSpacing.cornerRadius))
            .overlay(
                RoundedRectangle(cornerRadius: AstralSpacing.cornerRadius)
                    .stroke(focused.wrappedValue ? colors.accent : colors.inputBorder, lineWidth: AstralSpacing.hairline)
            )
            .astralAccessibility(
                "Ask Astral",
                hint: "Type what you want, then send. Astral asks the services that can answer."
            )
    }

    @ViewBuilder
    private var actionButton: some View {
        if isWorking {
            Button(action: onCancel) {
                Image(systemName: "stop.fill")
                    .font(AstralFont.bodyEmphasis)
                    .foregroundStyle(colors.textPrimary)
                    .astralTouchTarget()
            }
            .background(colors.surface2, in: RoundedRectangle(cornerRadius: AstralSpacing.cornerRadius))
            .astralAccessibility("Stop", hint: "Stops the current turn.")
        } else {
            Button(action: submit) {
                Image(systemName: "arrow.up")
                    .font(AstralFont.bodyEmphasis)
                    // Dark ink on the accent gradient. `--accent` is a fill token
                    // in both themes and deliberately cannot be used as text, so
                    // the ink is the dark background colour rather than
                    // `textPrimary`, which would be white on orange in dark mode.
                    .foregroundStyle(AstralPalette.Dark.bg)
                    .astralTouchTarget()
            }
            .background(
                LinearGradient(
                    colors: [colors.accent, colors.amber],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                ),
                in: RoundedRectangle(cornerRadius: AstralSpacing.cornerRadius)
            )
            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .astralAccessibility("Send", hint: "Sends your sentence to Astral.")
        }
    }

    private func submit() {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onSubmit(trimmed)
        text = ""
    }
}
