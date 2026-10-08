import CoreGraphics

/// Real window measurements, for tests and previews.
///
/// These are named after the situation that produces them because that is the
/// only honest way to label a measurement — but note that nothing in
/// ``LayoutPlanner`` can see these names, and the fixtures are not an
/// enumeration the layout switches on. They exist so that a test can say "this
/// is the window an iPad hands you in Slide Over" and a reader can check the
/// number, and so a preview can be pinned to a width that matters.
///
/// Every value is the *point* size of the window plus the safe-area insets the
/// system reports in that configuration. The insets are the part that is easy to
/// get wrong and expensive to miss: an iPhone 15 Pro Max in landscape loses
/// 118pt to the sensor housing, which is a third of a readable column.
public extension WindowMetrics {
    /// iPhone SE (3rd gen), portrait. The narrowest phone Astral supports, and
    /// the home-button geometry — a status bar at the top, nothing at the bottom.
    static let iPhoneSE = WindowMetrics(
        size: CGSize(width: 375, height: 667),
        safeArea: SafeAreaInsets(top: 20, bottom: 0),
        horizontalSizeClass: .compact,
        verticalSizeClass: .regular
    )

    /// iPhone 15 Pro Max, portrait. Dynamic island at the top, home indicator at
    /// the bottom.
    static let iPhoneProMaxPortrait = WindowMetrics(
        size: CGSize(width: 430, height: 932),
        safeArea: SafeAreaInsets(top: 59, bottom: 34),
        horizontalSizeClass: .compact,
        verticalSizeClass: .regular
    )

    /// iPhone 15 Pro Max, landscape. Wider than an iPad mini in portrait, and
    /// the only phone configuration iOS reports a *regular* horizontal size
    /// class for — which is to say, the only phone that is offered a sidebar.
    static let iPhoneProMaxLandscape = WindowMetrics(
        size: CGSize(width: 932, height: 430),
        safeArea: SafeAreaInsets(top: 0, leading: 59, bottom: 21, trailing: 59),
        horizontalSizeClass: .regular,
        verticalSizeClass: .compact
    )

    /// An iPad with Astral in **Slide Over**: a ~320pt window floating over
    /// another app. Narrower than any iPhone above, on hardware up to 12.9".
    static let iPadSlideOver = WindowMetrics(
        size: CGSize(width: 320, height: 954),
        safeArea: SafeAreaInsets(top: 24, bottom: 20),
        horizontalSizeClass: .compact,
        verticalSizeClass: .regular
    )

    /// A 9.7"/10.2" iPad in portrait, full screen.
    static let iPadPortrait = WindowMetrics(
        size: CGSize(width: 768, height: 1024),
        safeArea: SafeAreaInsets(top: 24, bottom: 20),
        horizontalSizeClass: .regular,
        verticalSizeClass: .regular
    )

    /// The same iPad in landscape, full screen.
    static let iPadLandscape = WindowMetrics(
        size: CGSize(width: 1024, height: 768),
        safeArea: SafeAreaInsets(top: 24, bottom: 20),
        horizontalSizeClass: .regular,
        verticalSizeClass: .regular
    )

    /// A 12.9" iPad Pro in landscape, full screen — the widest window any iPad
    /// offers.
    static let iPadProLandscape = WindowMetrics(
        size: CGSize(width: 1366, height: 1024),
        safeArea: SafeAreaInsets(top: 24, bottom: 20),
        horizontalSizeClass: .regular,
        verticalSizeClass: .regular
    )

    /// An awkward **Stage Manager** window: 500x700, because the user dragged it
    /// there. No safe-area insets, because a Stage Manager window is already
    /// inset from the screen's own hardware.
    ///
    /// This is the configuration no device-name check can possibly get right. It
    /// is a `.pad` idiom, a compact horizontal size class, and a window narrower
    /// than an iPhone 15 Pro Max in landscape, all at once.
    static let iPadStageManagerAwkward = WindowMetrics(
        size: CGSize(width: 500, height: 700),
        safeArea: .zero,
        horizontalSizeClass: .compact,
        verticalSizeClass: .regular
    )

    /// Split View at 50/50 on an 11" iPad in landscape.
    static let iPadSplitViewHalf = WindowMetrics(
        size: CGSize(width: 795, height: 1194),
        safeArea: SafeAreaInsets(top: 24, bottom: 20),
        horizontalSizeClass: .regular,
        verticalSizeClass: .regular
    )

    /// This window with a different Dynamic Type setting. The only thing a
    /// caller is ever allowed to vary about a measurement.
    func withTypeStep(_ step: DynamicTypeStep) -> WindowMetrics {
        var copy = self
        copy.typeStep = step
        return copy
    }

    /// This window at a different size, keeping its insets and size classes —
    /// for sweeping a Stage Manager drag.
    func resized(width: CGFloat, height: CGFloat? = nil) -> WindowMetrics {
        var copy = self
        copy.size = CGSize(width: width, height: height ?? size.height)
        return copy
    }
}
