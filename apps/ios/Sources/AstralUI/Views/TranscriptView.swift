import SwiftUI
import AstralContracts

/// The agent's planning steps and prose.
///
/// Astral's design principles require the plan to be visible while it happens,
/// so the steps appear as they arrive rather than being summarised afterwards.
public struct TranscriptView: View {
    @Environment(\.astralColors) private var colors

    private let turns: [ChatTurn]
    private let planSteps: [String]
    private let isWorking: Bool

    public init(turns: [ChatTurn], planSteps: [String], isWorking: Bool) {
        self.turns = turns
        self.planSteps = planSteps
        self.isWorking = isWorking
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: AstralSpacing.sm) {
            ForEach(turns) { turn in
                Text(turn.text)
                    .font(turn.role == .user ? AstralFont.bodyEmphasis : AstralFont.body)
                    .foregroundStyle(turn.role == .user ? colors.textPrimary : colors.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityLabel(Text("\(turn.role == .user ? "You" : "Astral"): \(turn.text)"))
            }

            if !planSteps.isEmpty {
                VStack(alignment: .leading, spacing: AstralSpacing.xs) {
                    ForEach(Array(planSteps.enumerated()), id: \.offset) { _, step in
                        HStack(alignment: .firstTextBaseline, spacing: AstralSpacing.sm) {
                            Circle()
                                .fill(colors.accent)
                                .frame(width: 4, height: 4)
                            Text(step)
                                .font(AstralFont.caption)
                                .foregroundStyle(colors.textMuted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .padding(AstralSpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(colors.surface1, in: RoundedRectangle(cornerRadius: AstralSpacing.cornerRadius))
                // The steps arrive one at a time; announcing each would talk over
                // the user. The container is announced once as a whole.
                .accessibilityElement(children: .combine)
                .accessibilityLabel(Text("Astral's plan: \(planSteps.joined(separator: ", "))"))
            }
        }
    }
}
