import SwiftUI
import AstralLayout

// MARK: - Bridges from SwiftUI's environment into the layout's own types

public extension WindowSizeClass {
    init(_ sizeClass: UserInterfaceSizeClass) {
        self = sizeClass == .compact ? .compact : .regular
    }
}

public extension SafeAreaInsets {
    /// The insets a `GeometryProxy` reports.
    ///
    /// `EdgeInsets` is leading/trailing rather than left/right, so this is
    /// already correct in a right-to-left layout and the arithmetic downstream
    /// never has to think about it.
    init(_ insets: EdgeInsets) {
        self.init(top: insets.top, leading: insets.leading, bottom: insets.bottom, trailing: insets.trailing)
    }
}

public extension DynamicTypeStep {
    init(_ size: DynamicTypeSize) {
        switch size {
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
        @unknown default: self = .large
        }
    }
}

// MARK: - The environment value

private struct WindowMetricsKey: EnvironmentKey {
    /// A sensible fallback so a view used outside a reader still renders. Not a
    /// device: just a middling window.
    static let defaultValue = WindowMetrics(size: CGSize(width: 390, height: 844))
}

public extension EnvironmentValues {
    /// The current window, measured. Every layout question in the app is
    /// answered from this and from nothing else.
    var windowMetrics: WindowMetrics {
        get { self[WindowMetricsKey.self] }
        set { self[WindowMetricsKey.self] = newValue }
    }
}

/// Measures the window once, at the root, and publishes the measurement.
///
/// This is the only place in the app where SwiftUI's environment is read for
/// layout purposes. Everything below it reads `\.windowMetrics`, which means:
///
/// - there is one definition of "how big is the window", so two views can never
///   disagree about it;
/// - a preview or a test can inject any window it likes without a simulator,
///   because `WindowMetrics` is a plain value;
/// - `GeometryReader` appears once rather than nested three deep, which is what
///   normally makes an iPad layout unpredictable.
///
/// ### Why `ignoresSafeArea` here
///
/// By default a `GeometryReader` is handed the frame *inside* the safe area, so
/// `proxy.size` would already have the dynamic island and home indicator taken
/// out of it and `proxy.safeAreaInsets` would read zero. That is the shape that
/// makes insets invisible, and invisible insets are how a panel ends up under
/// the home indicator. Ignoring the safe area here means `proxy.size` is the
/// whole window and `proxy.safeAreaInsets` reports what was ignored — so the
/// measurement is complete, the arithmetic happens in one place
/// (`WindowMetrics.usableRegion`), and the content re-applies the insets
/// deliberately rather than by accident.
public struct WindowMetricsReader<Content: View>: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.verticalSizeClass) private var verticalSizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private let content: (WindowMetrics) -> Content

    public init(@ViewBuilder content: @escaping (WindowMetrics) -> Content) {
        self.content = content
    }

    public var body: some View {
        GeometryReader { proxy in
            let metrics = WindowMetrics(
                size: proxy.size,
                safeArea: SafeAreaInsets(proxy.safeAreaInsets),
                horizontalSizeClass: horizontalSizeClass.map(WindowSizeClass.init),
                verticalSizeClass: verticalSizeClass.map(WindowSizeClass.init),
                typeStep: DynamicTypeStep(dynamicTypeSize)
            )
            content(metrics)
                .environment(\.windowMetrics, metrics)
        }
        .ignoresSafeArea()
    }
}

/// Inject a specific window. For previews and for anything that wants to see a
/// layout it is not currently running at.
public extension View {
    func windowMetrics(_ metrics: WindowMetrics) -> some View {
        environment(\.windowMetrics, metrics)
    }
}
