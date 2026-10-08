import SwiftUI
import AstralContracts
import AstralLayout

/// What one cell of the canvas holds.
public enum CanvasItem: Identifiable, Hashable {
    case response(UADPResponse)
    case failure(PanelFailure)
    case pending(service: String)

    public var id: String {
        switch self {
        case .response(let r): return "response.\(r.id)"
        case .failure(let f): return "failure.\(f.id)"
        case .pending(let s): return "pending.\(s)"
        }
    }
}

/// The panels of one turn, arranged by ``LayoutPlanner``.
///
/// This view contains no layout reasoning of its own. It asks for a decision and
/// draws it — which is the point of keeping the arithmetic in a separate,
/// testable module. A reader who wants to know why there are two columns here
/// looks at `LayoutPlanner.plan`, not at this file, and the answer is the same
/// one the desktop reached.
public struct PanelCanvas: View {
    @Environment(\.windowMetrics) private var window
    @Environment(\.astralColors) private var colors

    private let items: [CanvasItem]
    /// How many panels to plan for, which may exceed `items.count` while the
    /// agent is still calling services.
    private let plannedCount: Int
    private let sidebarVisible: Bool

    public init(items: [CanvasItem], plannedCount: Int? = nil, sidebarVisible: Bool) {
        self.items = items
        self.plannedCount = plannedCount ?? max(1, items.count)
        self.sidebarVisible = sidebarVisible
    }

    private var decision: LayoutDecision {
        LayoutPlanner.plan(panelCount: plannedCount, in: window, sidebarVisible: sidebarVisible)
    }

    public var body: some View {
        let decision = self.decision
        ScrollView(.vertical) {
            content(for: decision)
                .padding(.horizontal, PanelLayoutConstants.edge)
                .padding(.vertical, PanelLayoutConstants.edge)
                // The arrangement changing is worth animating; the window width
                // changing is not. Under Stage Manager the window resizes
                // continuously and the layout must track the drag one to one —
                // animating width would make the content lag the window edge,
                // which reads as a stutter. Keying the animation on the column
                // count instead means the grid-to-scroll and one-to-two-column
                // transitions ease, and the drag between them does not.
                .animation(.snappy(duration: 0.22), value: decision.columns)
                .animation(.snappy(duration: 0.22), value: decision.arrangement)
        }
        .scrollDisabled(decision.arrangement == .grid && items.count <= decision.columns * decision.rows)
        .background(colors.bg)
        .accessibilityLabel(Text(accessibilitySummary(decision)))
    }

    @ViewBuilder
    private func content(for decision: LayoutDecision) -> some View {
        switch decision.arrangement {
        case .grid:
            // Fixed columns rather than adaptive: the column count is a decision
            // already made, from measured width and the user's text size, and
            // handing SwiftUI an `.adaptive` range here would let it reach a
            // different answer than the one the tests assert and the desktop
            // shows.
            LazyVGrid(
                columns: Array(
                    repeating: GridItem(.fixed(decision.columnWidth), spacing: PanelLayoutConstants.gap),
                    count: decision.columns
                ),
                alignment: .center,
                spacing: PanelLayoutConstants.gap
            ) {
                ForEach(items) { item in
                    PanelView(item: item, width: decision.panelWidth)
                        // Clipped to its cell, and centred in it — the desktop's
                        // `fitCell`. Without the clip a panel with more rows than
                        // its cell is tall overflows into the grid row below and
                        // is drawn over the panel that lives there. No layout
                        // assertion can see that (the arithmetic is right either
                        // way) and no type checker can see it; it took one
                        // screenshot on a simulator, where a failed panel landed
                        // on top of a timeline.
                        .frame(width: decision.panelWidth, height: decision.rowHeight, alignment: .top)
                        .clipShape(RoundedRectangle(cornerRadius: AstralSpacing.panelCornerRadius))
                        .frame(width: decision.columnWidth, alignment: .center)
                }
            }
        case .scrolling:
            // No readable grid existed. One column, panels at their natural
            // height, the canvas scrolls. See `PanelArrangement.scrolling` for
            // why this and not the desktop's cascade.
            LazyVStack(spacing: PanelLayoutConstants.gap) {
                ForEach(items) { item in
                    PanelView(item: item, width: decision.panelWidth)
                        .frame(maxWidth: decision.columnWidth)
                }
            }
        }
    }

    /// What VoiceOver says about the arrangement.
    ///
    /// A sighted user can see that three services answered side by side. Without
    /// this, a VoiceOver user gets three unannounced panels and no sense of how
    /// many there are or how they relate — so the arrangement is spoken.
    private func accessibilitySummary(_ decision: LayoutDecision) -> String {
        let count = items.count
        let noun = count == 1 ? "panel" : "panels"
        switch decision.arrangement {
        case .grid where decision.columns > 1:
            return "\(count) \(noun), \(decision.columns) across"
        case .grid:
            return "\(count) \(noun), one column"
        case .scrolling:
            return "\(count) \(noun) in a scrolling list"
        }
    }
}
