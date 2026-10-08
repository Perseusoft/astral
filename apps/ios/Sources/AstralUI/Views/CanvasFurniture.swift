import SwiftUI
import AstralContracts
import AstralLayout

/// What the canvas says before anything has been asked.
public struct EmptyCanvas: View {
    public init() {}

    @Environment(\.astralColors) private var colors
    @Environment(\.windowMetrics) private var window

    public var body: some View {
        VStack(spacing: AstralSpacing.md) {
            Text("Ask for something")
                .font(AstralFont.display)
                .foregroundStyle(colors.textPrimary)
            Text("Astral asks the services that can answer and lays their answers out side by side.")
                .font(AstralFont.body)
                .foregroundStyle(colors.textMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            LayoutReadout()
        }
        .padding(AstralSpacing.xl)
        .frame(maxWidth: 520)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// What this window decided, on screen.
///
/// Kept in the shipping empty state rather than hidden behind a debug flag,
/// because the fastest way to find a layout bug on a device you do not have is
/// to have the user read you this line. It is also the quickest way to see
/// Stage Manager working: drag the window and watch the numbers move.
public struct LayoutReadout: View {
    public init() {}

    @Environment(\.astralColors) private var colors
    @Environment(\.windowMetrics) private var window

    public var body: some View {
        let decision = LayoutPlanner.plan(panelCount: 2, in: window)
        VStack(spacing: 2) {
            Text("\(Int(window.size.width))x\(Int(window.size.height))pt window")
            Text("\(decision.shape.description) canvas, \(decision.columns) column"
                 + (decision.columns == 1 ? "" : "s")
                 + " at \(Int(decision.columnWidth))pt")
            Text(verbatim: window.typeStep.isAccessibilitySize ? "text size \(window.typeStep.description)" : "")
        }
        .font(AstralFont.caption)
        .foregroundStyle(colors.textGhost)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Text(
            "This window is \(Int(window.size.width)) by \(Int(window.size.height)) points "
            + "and holds \(decision.columns) panel column"
            + (decision.columns == 1 ? "" : "s")))
    }
}

/// Says, on screen, that the data is fixtures.
public struct StubBanner: View {
    public init() {}

    @Environment(\.astralColors) private var colors

    public var body: some View {
        if StubCore.isStub {
            Text("Stub data — the shared core is not wired up yet")
                .font(AstralFont.caption)
                .foregroundStyle(colors.amber)
                .padding(.horizontal, AstralSpacing.md)
                .padding(.vertical, AstralSpacing.xs)
                .background(colors.accentBackground, in: Capsule())
                .padding(.top, AstralSpacing.sm)
                .accessibilityLabel(Text("Showing stub data. The shared core is not connected yet."))
        }
    }
}
