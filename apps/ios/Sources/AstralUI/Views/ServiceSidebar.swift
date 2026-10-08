import SwiftUI
import AstralContracts
import AstralLayout

/// The services the user has connected.
///
/// Only ever on screen when ``LayoutPlanner/navigation(for:)`` said the window
/// could pay for it. This view does not decide that and does not check a device
/// to find out.
public struct ServiceSidebar: View {
    @Environment(\.astralColors) private var colors

    private let services: [UADPManifest]
    @Binding private var selection: String?

    public init(services: [UADPManifest], selection: Binding<String?>) {
        self.services = services
        self._selection = selection
    }

    public var body: some View {
        List(selection: $selection) {
            Section {
                ForEach(services) { manifest in
                    row(manifest)
                        .tag(manifest.service)
                }
            } header: {
                Text("Services")
                    .font(AstralFont.caption)
                    .foregroundStyle(colors.textMuted)
            }
        }
        .listStyle(.sidebar)
        .scrollContentBackground(.hidden)
        .background(colors.bg)
        .navigationTitle("Astral")
    }

    private func row(_ manifest: UADPManifest) -> some View {
        HStack(spacing: AstralSpacing.md) {
            Circle()
                .fill(manifest.authenticated ? colors.green : colors.textGhost)
                .frame(width: AstralSpacing.sm, height: AstralSpacing.sm)
            VStack(alignment: .leading, spacing: 2) {
                Text(manifest.label)
                    .font(AstralFont.bodyEmphasis)
                    .foregroundStyle(colors.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                Text("\(manifest.actions.count) actions")
                    .font(AstralFont.caption)
                    .foregroundStyle(colors.textMuted)
            }
        }
        .frame(minHeight: PanelLayoutConstants.minimumTouchTarget)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(
            "\(manifest.label), \(manifest.authenticated ? "connected" : "not connected"), "
            + "\(manifest.actions.count) actions"))
        .accessibilityAddTraits(.isButton)
    }
}
