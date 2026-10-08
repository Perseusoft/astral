#if DEBUG
import SwiftUI
import AstralContracts
import AstralLayout
import AstralUI

/// Previews at the window sizes that matter.
///
/// Each one injects a ``WindowMetrics`` and sets a matching frame, which is what
/// makes these previews worth looking at: the layout is a function of the
/// injected measurement, so the preview shows the *same* decision the tests
/// assert and the device will reach — not whatever the preview canvas happens to
/// be. A preview pinned to "iPad Pro" tells you nothing about Slide Over; a
/// preview pinned to a 320pt window tells you everything.
///
/// `#Preview` is a macro that resolves only inside Xcode, which is why these
/// live in `AstralAppShell` with the rest of the Xcode-only code.
struct PreviewWindow<Content: View>: View {
    let metrics: WindowMetrics
    let scheme: ColorScheme
    let content: Content

    init(_ metrics: WindowMetrics, scheme: ColorScheme = .dark, @ViewBuilder content: () -> Content) {
        self.metrics = metrics
        self.scheme = scheme
        self.content = content()
    }

    var body: some View {
        content
            .windowMetrics(metrics)
            .environment(\.dynamicTypeSize, DynamicTypeSize(metrics.typeStep))
            .frame(width: metrics.size.width, height: metrics.size.height)
            .environment(\.colorScheme, scheme)
            .astralTheme()
    }
}

/// The inverse of ``DynamicTypeStep/init(_:)``, so a preview's injected text
/// size and its injected metrics cannot disagree.
extension DynamicTypeSize {
    init(_ step: DynamicTypeStep) {
        switch step {
        case .xSmall: self = .xSmall
        case .small: self = .small
        case .medium: self = .medium
        case .large: self = .large
        case .xLarge: self = .xLarge
        case .xxLarge: self = .xxLarge
        case .xxxLarge: self = .xxxLarge
        case .accessibility1: self = .accessibility1
        case .accessibility2: self = .accessibility2
        case .accessibility3: self = .accessibility3
        case .accessibility4: self = .accessibility4
        case .accessibility5: self = .accessibility5
        }
    }
}

private var twoPanels: [CanvasItem] {
    StubCore.previewResponses.map(CanvasItem.response)
}

private var threePanels: [CanvasItem] {
    twoPanels + [.failure(PanelFailure(service: "inbox", message: "inbox did not answer in time"))]
}

// MARK: - The breakpoints

#Preview("iPhone SE 375pt — 1 col @355") {
    PreviewWindow(.iPhoneSE) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("iPhone Pro Max 430pt — 1 col @410") {
    PreviewWindow(.iPhoneProMaxPortrait) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("iPad Slide Over 320pt — 1 col @300") {
    PreviewWindow(.iPadSlideOver) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("Stage Manager 500pt — 1 col @480") {
    PreviewWindow(.iPadStageManagerAwkward) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("iPad portrait 768pt, sidebar hidden — 2 col @366") {
    PreviewWindow(.iPadPortrait) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("iPad portrait 768pt, sidebar shown — 1 col @412") {
    PreviewWindow(.iPadPortrait) {
        PanelCanvas(items: twoPanels, sidebarVisible: true)
    }
}

#Preview("iPad landscape 1024pt, sidebar hidden — 2 col @494") {
    PreviewWindow(.iPadLandscape) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("iPad Pro 1366pt, sidebar hidden — 3 col @438") {
    PreviewWindow(.iPadProLandscape) {
        PanelCanvas(items: threePanels, sidebarVisible: false)
    }
}

// MARK: - Accessibility

/// The preview that matters most, and the one most projects do not have.
///
/// An iPad in portrait at `.accessibility3`: the sidebar threshold is no longer
/// met, the column floor has grown to 576pt, and two panels no longer fit as a
/// grid at all, so the canvas scrolls. If this preview looks like the default
/// one, the Dynamic Type work is not done.
#Preview("iPad portrait @ accessibility3 — scrolls, no sidebar") {
    PreviewWindow(.iPadPortrait.withTypeStep(.accessibility3)) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("iPhone SE @ accessibility5 — 1 col, scrolls") {
    PreviewWindow(.iPhoneSE.withTypeStep(.accessibility5)) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

// MARK: - Appearance

#Preview("Light appearance — iPad portrait") {
    PreviewWindow(.iPadPortrait, scheme: .light) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

#Preview("Light appearance — iPhone SE") {
    PreviewWindow(.iPhoneSE, scheme: .light) {
        PanelCanvas(items: twoPanels, sidebarVisible: false)
    }
}

// MARK: - The whole app

#Preview("Root — iPad Pro landscape") {
    AstralRootView()
        .astralCore(StubCore(simulatesLatency: false))
        .frame(width: 1366, height: 1024)
}

#Preview("Root — iPhone SE") {
    AstralRootView()
        .astralCore(StubCore(simulatesLatency: false))
        .frame(width: 375, height: 667)
}
#endif
