import SwiftUI
import AstralContracts
import AstralLayout

/// One panel: a service's answer, a failure, or a service still being called.
public struct PanelView: View {
    @Environment(\.astralColors) private var colors
    @Environment(\.dynamicTypeSize) private var typeSize

    private let item: CanvasItem
    private let width: CGFloat

    public init(item: CanvasItem, width: CGFloat) {
        self.item = item
        self.width = width
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider().overlay(colors.borderSubtle)
            body(for: item)
        }
        .frame(maxWidth: width, alignment: .leading)
        .background(colors.panel, in: RoundedRectangle(cornerRadius: AstralSpacing.panelCornerRadius))
        .overlay(
            RoundedRectangle(cornerRadius: AstralSpacing.panelCornerRadius)
                .stroke(colors.borderDefault, lineWidth: AstralSpacing.hairline)
        )
        // One accessibility element per row inside, but the panel announces
        // itself as a container so VoiceOver's rotor can jump between panels.
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(title))
    }

    // MARK: - Header

    private var header: some View {
        // At accessibility sizes a row of [title | badge | count] stops fitting
        // side by side, so it becomes a column. `ViewThatFits` would also work;
        // this is explicit because the breakpoint is the accessibility switch
        // rather than an arbitrary width, and iOS itself changes behaviour there.
        let stacked = typeSize.isAccessibilitySize
        return Group {
            if stacked {
                VStack(alignment: .leading, spacing: AstralSpacing.xs) {
                    titleText
                    HStack(spacing: AstralSpacing.sm) { badges }
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: AstralSpacing.sm) {
                    titleText
                    Spacer(minLength: AstralSpacing.sm)
                    badges
                }
            }
        }
        .padding(.horizontal, AstralSpacing.lg)
        .padding(.vertical, AstralSpacing.md)
        .frame(minHeight: PanelLayoutConstants.minimumTouchTarget)
    }

    private var titleText: some View {
        Text(title)
            .font(AstralFont.heading2)
            .foregroundStyle(colors.textPrimary)
            // No line limit. A title truncated at an accessibility text size is
            // the most common way a "supports Dynamic Type" claim turns out to be
            // false, and the layout already gave this panel enough width to wrap.
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private var badges: some View {
        switch item {
        case .response(let response):
            if response.derived {
                // Prism derived this from HTML rather than reading a UADP
                // endpoint, so it is less trustworthy and the user is told.
                Badge(text: "derived", tint: colors.horizon)
            }
            Text("\(response.objects.count)")
                .font(AstralFont.numeric)
                .foregroundStyle(colors.textMuted)
                .accessibilityLabel(Text("\(response.objects.count) items"))
        case .failure:
            Badge(text: "failed", tint: colors.red)
        case .pending:
            ProgressView()
                .controlSize(.small)
                .accessibilityLabel(Text("Loading"))
        }
    }

    private var title: String {
        switch item {
        case .response(let r): return r.serviceLabel
        case .failure(let f): return f.service?.capitalized ?? "Something went wrong"
        case .pending(let s): return s.capitalized
        }
    }

    // MARK: - Body

    @ViewBuilder
    private func body(for item: CanvasItem) -> some View {
        switch item {
        case .response(let response):
            if response.objects.isEmpty {
                emptyState
            } else {
                // A ScrollView inside a panel inside the canvas's ScrollView
                // would trap the gesture, so the rows are laid out plainly and
                // the canvas owns the scrolling. The panel's cell height clips
                // what does not fit, which is the desktop's behaviour too.
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(response.objects) { object in
                        ObjectRow(object: object)
                        if object.id != response.objects.last?.id {
                            Divider().overlay(colors.borderSubtle)
                        }
                    }
                }
            }
        case .failure(let failure):
            VStack(alignment: .leading, spacing: AstralSpacing.sm) {
                Text(failure.message)
                    .font(AstralFont.body)
                    .foregroundStyle(colors.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(AstralSpacing.lg)
        case .pending(let service):
            HStack(spacing: AstralSpacing.md) {
                ProgressView().controlSize(.small)
                Text("Asking \(service)")
                    .font(AstralFont.body)
                    .foregroundStyle(colors.textMuted)
            }
            .padding(AstralSpacing.lg)
            .accessibilityElement(children: .combine)
        }
    }

    private var emptyState: some View {
        Text("Nothing to show")
            .font(AstralFont.body)
            .foregroundStyle(colors.textMuted)
            .padding(AstralSpacing.lg)
    }
}

/// One UADP object.
///
/// Draws from the base fields UADP guarantees — `label`, `ts` — plus whatever in
/// `ext` can be shown as text. That is deliberate: a schema type this app has
/// never seen still renders usefully, which is the graceful degradation the
/// protocol asks for. A type-specific renderer can be added later without this
/// one becoming wrong.
struct ObjectRow: View {
    @Environment(\.astralColors) private var colors
    @Environment(\.dynamicTypeSize) private var typeSize
    let object: UADPObject

    private static let relative: RelativeDateTimeFormatter = {
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .abbreviated
        return f
    }()

    var body: some View {
        VStack(alignment: .leading, spacing: AstralSpacing.xs) {
            Text(object.label)
                .font(AstralFont.body)
                .foregroundStyle(colors.textPrimary)
                .fixedSize(horizontal: false, vertical: true)

            let fields = object.displayableExtensions.prefix(3)
            if !fields.isEmpty {
                // At accessibility sizes a row of label/value pairs becomes a
                // column. This is the layout that usually survives on an iPhone
                // and collapses on an iPad, because nobody tests the iPad at
                // accessibility5.
                if typeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: AstralSpacing.xs) {
                        ForEach(fields, id: \.key) { field in
                            fieldLabel(field)
                        }
                    }
                } else {
                    HStack(spacing: AstralSpacing.md) {
                        ForEach(fields, id: \.key) { field in
                            fieldLabel(field)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, AstralSpacing.lg)
        .padding(.vertical, AstralSpacing.md)
        .frame(minHeight: PanelLayoutConstants.minimumTouchTarget, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        // One element per row, so VoiceOver reads "label, author someone-3, 21
        // likes, 30 minutes ago" as one utterance rather than four stops.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(voiceOverLabel))
    }

    private func fieldLabel(_ field: (key: String, value: String)) -> some View {
        Text("\(field.key) \(field.value)")
            .font(AstralFont.caption)
            .foregroundStyle(colors.textMuted)
            .fixedSize(horizontal: false, vertical: true)
    }

    private var voiceOverLabel: String {
        let fields = object.displayableExtensions.prefix(3)
            .map { "\($0.key) \($0.value)" }
            .joined(separator: ", ")
        let when = Self.relative.localizedString(for: object.ts, relativeTo: Date())
        return fields.isEmpty ? "\(object.label), \(when)" : "\(object.label), \(fields), \(when)"
    }
}

struct Badge: View {
    @Environment(\.astralColors) private var colors
    let text: String
    let tint: Color

    var body: some View {
        Text(text)
            .font(AstralFont.caption)
            .foregroundStyle(tint)
            .padding(.horizontal, AstralSpacing.sm)
            .padding(.vertical, AstralSpacing.xs)
            .background(tint.opacity(0.12), in: Capsule())
    }
}
