import Foundation
import SwiftUI
import AstralContracts
import AstralLayout
import AstralUI

/// Astral's root.
///
/// Measures the window once, asks ``LayoutPlanner`` what that window can hold,
/// and builds either a `NavigationSplitView` or a `NavigationStack` from the
/// answer. Nothing here asks what device it is on; the two branches below are
/// chosen by a width and a size class, and both are reachable on every piece of
/// hardware Astral runs on — an iPad in Slide Over takes the stack branch, an
/// iPhone Pro Max in landscape takes the split-view branch.
public struct AstralRootView: View {
    @Environment(\.astralCore) private var core

    @State private var session: AgentSession?
    @State private var draft = ""
    @State private var selectedService: String?
    @State private var columnVisibility: NavigationSplitViewVisibility = .automatic
    @AppStorage("astral.appearance") private var appearanceRaw = AstralAppearance.system.rawValue

    public init() {}

    private var appearance: AstralAppearance {
        AstralAppearance(rawValue: appearanceRaw) ?? .system
    }

    public var body: some View {
        WindowMetricsReader { window in
            Group {
                if let session {
                    shell(window: window, session: session)
                } else {
                    // One frame, while the session is created with the core from
                    // the environment. `@State` cannot read the environment in
                    // its initialiser, and constructing the session in `init`
                    // would mean the view owned a core instead of being handed
                    // one.
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .task {
                            let new = AgentSession(core: core)
                            // A launch argument that opens the app mid-turn, so a
                            // UI test or a screenshot run gets panels on screen
                            // without driving the keyboard. The panel canvas is
                            // the part worth looking at and it is unreachable
                            // from a cold launch otherwise.
                            //
                            //   xcrun simctl launch <device> tech.perseusoft.astral \
                            //       -astral-seed-demo-turn
                            //
                            // DEBUG only: it must not be reachable in a release
                            // build, where it would let anything that can start
                            // the app put words in the user's transcript.
                            #if DEBUG
                            if ProcessInfo.processInfo.arguments.contains("-astral-seed-demo-turn") {
                                new.send("what did I spend this week, and what did I miss")
                            }
                            #endif
                            session = new
                        }
                }
            }
            .astralTheme()
        }
        .preferredColorScheme(appearance.colorScheme)
    }

    @ViewBuilder
    private func shell(window: WindowMetrics, session: AgentSession) -> some View {
        let navigation = LayoutPlanner.navigation(for: window)

        switch navigation {
        case .splitView(let sidebarWidth):
            NavigationSplitView(columnVisibility: $columnVisibility) {
                ServiceSidebar(services: session.services, selection: $selectedService)
                    // The sidebar is exactly as wide as the decision said, so
                    // the canvas the grid was planned for is the canvas it gets.
                    // Leaving this to SwiftUI's default would make the tested
                    // column widths wrong by whatever the default happens to be.
                    .navigationSplitViewColumnWidth(sidebarWidth)
            } detail: {
                CanvasScreen(
                    session: session,
                    draft: $draft,
                    sidebarVisible: columnVisibility != .detailOnly
                )
            }
            // `.balanced` rather than `.prominentDetail`: on an iPad in portrait
            // a prominent detail overlays the sidebar on top of the canvas, so
            // the canvas is the full width while something covers part of it —
            // which is precisely the state the planned column widths would not
            // describe. Balanced means showing the sidebar narrows the canvas,
            // which is what the arithmetic assumes.
            .navigationSplitViewStyle(.balanced)
            .task { await session.loadServices() }

        case .stack:
            NavigationStack {
                CanvasScreen(session: session, draft: $draft, sidebarVisible: false)
            }
            .task { await session.loadServices() }
        }
    }
}

/// The canvas, the transcript and the composer.
///
/// Used by both branches of the root, unchanged. That it is literally the same
/// view in a 320pt Slide Over window and in the detail column of a 1366pt iPad
/// is the test of whether the layout work was done in the right place.
struct CanvasScreen: View {
    @Environment(\.astralColors) private var colors
    @Environment(\.windowMetrics) private var window
    @FocusState private var composerFocused: Bool

    let session: AgentSession
    @Binding var draft: String
    let sidebarVisible: Bool

    private var items: [CanvasItem] {
        session.responses.map(CanvasItem.response)
            + session.failures.map(CanvasItem.failure)
            + session.pendingServices.map(CanvasItem.pending)
    }

    var body: some View {
        VStack(spacing: 0) {
            // In the layout flow rather than an `.overlay`. As an overlay it
            // floated on top of the first line of the transcript — invisible to
            // the compiler and to every layout assertion, and obvious the
            // instant it was rendered on a simulator.
            StubBanner()

            if !session.turns.isEmpty || !session.planSteps.isEmpty {
                TranscriptView(
                    turns: session.turns.suffix(2),
                    planSteps: session.planSteps,
                    isWorking: session.isWorking
                )
                .padding(.horizontal, AstralSpacing.lg)
                .padding(.vertical, AstralSpacing.md)
            }

            if items.isEmpty {
                EmptyCanvas()
            } else {
                PanelCanvas(
                    items: items,
                    plannedCount: session.expectedPanelCount,
                    sidebarVisible: sidebarVisible
                )
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(colors.bg)
        // The window was measured with the safe area ignored, so the insets are
        // re-applied here, deliberately: content clear of the dynamic island at
        // the top and of the home indicator at the bottom, with the composer's
        // own background allowed to run under it.
        .safeAreaPadding(.top)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            // A bottom safe-area inset is what SwiftUI raises when the keyboard
            // appears, so the composer stays above it and the canvas shrinks by
            // the right amount with no keyboard notifications anywhere.
            ComposerBar(
                text: $draft,
                focused: $composerFocused,
                isWorking: session.isWorking,
                onSubmit: { session.send($0) },
                onCancel: { session.cancel() }
            )
            .safeAreaPadding(.bottom)
        }
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
    }
}

