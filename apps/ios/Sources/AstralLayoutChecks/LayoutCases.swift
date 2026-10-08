import CoreGraphics
import AstralLayout

/// The layout decisions Astral owes, at the window sizes that actually occur.
///
/// Every number here was worked out by hand from the formulas in
/// `LayoutPlanner` and the insets in `WindowFixtures`, and is asserted exactly
/// rather than bounded. "At least one column" passes for a broken planner; "one
/// column, 300pt wide, with the split view collapsed" does not.
///
/// The table is deliberately the only copy. `AstralLayoutTests` (XCTest, run by
/// Xcode and by CI with a full Xcode) iterates it, and so does the
/// `astral-layout-check` executable (`swift run`, which needs no Xcode at all).
/// Two runners, one set of expectations.
public enum LayoutCases {
    public static let all: [LayoutCase] = phones + iPadMultitasking + iPadFullScreen
        + sidebarCollapsed + accessibilitySizes

    // MARK: - Phones

    public static let phones: [LayoutCase] = [
        // 375 - 20 (insets) - 20 (edge) = 355pt of canvas: one column, and it is
        // *below* the 360pt floor. The floor is a floor on splitting, not on
        // drawing — a panel wider than its canvas would hang its header off the
        // screen, which is worse than a cramped one. The desktop shrinks here too.
        LayoutCase("iPhone SE, one panel", .iPhoneSE, panels: 1, expect: .init(
            columns: 1, rows: 1, columnWidth: 355, rowHeight: 627, panelWidth: 355,
            arrangement: .grid, navigation: .stack, chrome: .compact,
            capacity: 1, shape: .single, canvasWidth: 355)),

        // Two panels: no second column is possible, so two rows. 627 minus one
        // 16pt gap, halved and floored.
        LayoutCase("iPhone SE, two panels stack into rows", .iPhoneSE, panels: 2, expect: .init(
            columns: 1, rows: 2, columnWidth: 355, rowHeight: 305,
            arrangement: .grid, navigation: .stack)),

        // Three: 627pt holds two 300pt rows, not three. No readable grid exists,
        // so the canvas scrolls.
        LayoutCase("iPhone SE, three panels scroll", .iPhoneSE, panels: 3, expect: .init(
            columns: 1, rows: 1, arrangement: .scrolling, navigation: .stack)),

        // 430 - 93 (island + home indicator) - 20 = 819pt tall, 410pt wide.
        LayoutCase("iPhone Pro Max portrait, two panels", .iPhoneProMaxPortrait, panels: 2, expect: .init(
            columns: 1, rows: 2, columnWidth: 410, rowHeight: 401, panelWidth: 410,
            arrangement: .grid, navigation: .stack, chrome: .compact,
            capacity: 1, shape: .single)),

        // The case that makes the point. A phone in landscape is 932pt wide, the
        // only phone window iOS reports a regular horizontal size class for, and
        // so the only phone window that earns a sidebar — which Mail and Messages
        // have always shown there. 932 - 118 (sensor housing, both sides) - 20
        // = 794pt usable; minus a 320pt sidebar and a gap, 458pt of canvas.
        LayoutCase("iPhone Pro Max landscape earns a sidebar", .iPhoneProMaxLandscape, panels: 1, expect: .init(
            columns: 1, columnWidth: 458, panelWidth: 458,
            arrangement: .grid, navigation: .splitView(sidebarWidth: 320), chrome: .regular,
            capacity: 1, shape: .single, canvasWidth: 458)),

        // ...and with two panels, that 458pt canvas is 389pt tall, which holds
        // one 300pt row and not two. A phone in landscape is wide, not tall.
        LayoutCase("iPhone Pro Max landscape, two panels scroll", .iPhoneProMaxLandscape, panels: 2, expect: .init(
            arrangement: .scrolling, navigation: .splitView(sidebarWidth: 320))),
    ]

    // MARK: - iPad multitasking

    public static let iPadMultitasking: [LayoutCase] = [
        // Slide Over on a 12.9" iPad Pro: a 320pt window on the largest tablet
        // Apple makes. 300pt of canvas, one column, no sidebar. Any check of
        // `userInterfaceIdiom == .pad` produces a two-column layout here and
        // breaks.
        LayoutCase("iPad Slide Over is narrower than any iPhone", .iPadSlideOver, panels: 1, expect: .init(
            columns: 1, columnWidth: 300, panelWidth: 300,
            arrangement: .grid, navigation: .stack, chrome: .compact,
            capacity: 1, shape: .single, canvasWidth: 300)),

        LayoutCase("iPad Slide Over, two panels", .iPadSlideOver, panels: 2, expect: .init(
            columns: 1, rows: 2, columnWidth: 300, rowHeight: 437,
            arrangement: .grid, navigation: .stack)),

        // 890pt of height holds two 300pt rows and not three.
        LayoutCase("iPad Slide Over, three panels scroll", .iPadSlideOver, panels: 3, expect: .init(
            arrangement: .scrolling, navigation: .stack)),

        // Stage Manager, dragged to 500x700. A `.pad` idiom, a compact
        // horizontal size class, and a window narrower than a landscape phone.
        LayoutCase("Stage Manager at 500pt, one panel", .iPadStageManagerAwkward, panels: 1, expect: .init(
            columns: 1, rows: 1, columnWidth: 480, rowHeight: 680, panelWidth: 480,
            arrangement: .grid, navigation: .stack, chrome: .compact,
            capacity: 1, shape: .single, canvasWidth: 480)),

        LayoutCase("Stage Manager at 500pt, two panels", .iPadStageManagerAwkward, panels: 2, expect: .init(
            columns: 1, rows: 2, columnWidth: 480, rowHeight: 332,
            arrangement: .grid, navigation: .stack, chrome: .compact)),

        LayoutCase("Stage Manager at 500pt, three panels scroll", .iPadStageManagerAwkward, panels: 3, expect: .init(
            arrangement: .scrolling, navigation: .stack, chrome: .compact)),

        // Split View at 50/50 on an 11" iPad: 795pt, which does clear the
        // sidebar threshold. 775 usable, 439 of canvas.
        LayoutCase("iPad Split View 50/50", .iPadSplitViewHalf, panels: 1, expect: .init(
            columns: 1, columnWidth: 439, panelWidth: 439,
            navigation: .splitView(sidebarWidth: 320), chrome: .regular,
            capacity: 1, canvasWidth: 439)),
    ]

    // MARK: - iPad full screen

    public static let iPadFullScreen: [LayoutCase] = [
        // 768 - 20 = 748 usable. That clears 320 + 16 + 360 = 696, so the
        // sidebar is earned; 412pt of canvas is left, which is one column.
        LayoutCase("iPad portrait with sidebar", .iPadPortrait, panels: 1, expect: .init(
            columns: 1, columnWidth: 412, panelWidth: 412,
            arrangement: .grid, navigation: .splitView(sidebarWidth: 320), chrome: .regular,
            capacity: 1, shape: .single, canvasWidth: 412)),

        LayoutCase("iPad portrait with sidebar, two panels", .iPadPortrait, panels: 2, expect: .init(
            columns: 1, rows: 2, columnWidth: 412, rowHeight: 472, panelWidth: 412,
            arrangement: .grid, navigation: .splitView(sidebarWidth: 320))),

        // Landscape, sidebar shown: 1004 usable, 668 of canvas. One column — and
        // here the 620pt tile cap finally bites, so the panel draws at 620 with
        // the remaining 48pt as margin rather than stretching a text column.
        LayoutCase("iPad landscape with sidebar caps the tile at 620", .iPadLandscape, panels: 1, expect: .init(
            columns: 1, columnWidth: 668, panelWidth: 620,
            arrangement: .grid, navigation: .splitView(sidebarWidth: 320), chrome: .regular,
            capacity: 1, canvasWidth: 668)),

        LayoutCase("iPad landscape with sidebar, two panels", .iPadLandscape, panels: 2, expect: .init(
            columns: 1, rows: 2, columnWidth: 668, rowHeight: 344, panelWidth: 620,
            arrangement: .grid, navigation: .splitView(sidebarWidth: 320))),

        // 12.9" landscape, sidebar shown: 1346 usable, 1010 of canvas, which is
        // the first configuration where two columns survive *with* the sidebar.
        LayoutCase("iPad Pro landscape with sidebar, two panels side by side",
                   .iPadProLandscape, panels: 2, expect: .init(
            columns: 2, rows: 1, columnWidth: 497, panelWidth: 497,
            arrangement: .grid, navigation: .splitView(sidebarWidth: 320), chrome: .regular,
            capacity: 2, shape: .dual, canvasWidth: 1010)),

        // Three panels on the same canvas: two columns, so two rows, and the
        // short last row is the desktop's balancing rule (2 over 1, not 3 and
        // an orphan).
        LayoutCase("iPad Pro landscape, three panels become 2x2 cells",
                   .iPadProLandscape, panels: 3, expect: .init(
            columns: 2, rows: 2, columnWidth: 497, rowHeight: 472,
            arrangement: .grid, capacity: 2)),
    ]

    // MARK: - Sidebar collapsed

    /// `NavigationSplitView` lets the user hide the sidebar, and when they do the
    /// canvas grows and the grid re-plans. These cases exist because that is the
    /// clearest demonstration that the layout follows a measurement: the device
    /// does not change between a case here and its twin above.
    public static let sidebarCollapsed: [LayoutCase] = [
        // 748pt of canvas — the same number a desktop window of 768pt would hand
        // `planArrival`, and the same answer: two columns of 366pt.
        LayoutCase("iPad portrait, sidebar hidden, matches the desktop at 768",
                   .iPadPortrait, panels: 2, sidebarVisible: false, expect: .init(
            columns: 2, rows: 1, columnWidth: 366, panelWidth: 366,
            arrangement: .grid, capacity: 2, shape: .dual, canvasWidth: 748)),

        LayoutCase("iPad landscape, sidebar hidden", .iPadLandscape, panels: 2,
                   sidebarVisible: false, expect: .init(
            columns: 2, rows: 1, columnWidth: 494, panelWidth: 494,
            arrangement: .grid, capacity: 2, shape: .dual, canvasWidth: 1004)),

        // The only way any iPad reaches three columns: 1346pt of canvas, which
        // needs 3*360 + 2*16 = 1112. With the sidebar shown it would need 1448pt
        // of usable width, and no iPad window is that wide.
        LayoutCase("iPad Pro landscape, sidebar hidden, three columns",
                   .iPadProLandscape, panels: 3, sidebarVisible: false, expect: .init(
            columns: 3, rows: 1, columnWidth: 438, panelWidth: 438,
            arrangement: .grid, capacity: 3, shape: .triple, canvasWidth: 1346)),

        // Four panels on that canvas are 2x2, never 3 and an orphan.
        LayoutCase("iPad Pro landscape, sidebar hidden, four panels are 2x2",
                   .iPadProLandscape, panels: 4, sidebarVisible: false, expect: .init(
            columns: 2, rows: 2, columnWidth: 665,
            arrangement: .grid, capacity: 3)),

        // Five are 3 over 2.
        LayoutCase("iPad Pro landscape, sidebar hidden, five panels are 3 over 2",
                   .iPadProLandscape, panels: 5, sidebarVisible: false, expect: .init(
            columns: 3, rows: 2, columnWidth: 438, arrangement: .grid)),

        // A phone in landscape with the sidebar hidden holds two panels side by
        // side, while an iPad in Slide Over holds one. Device class is an output.
        LayoutCase("iPhone Pro Max landscape, sidebar hidden, two columns",
                   .iPhoneProMaxLandscape, panels: 2, sidebarVisible: false, expect: .init(
            columns: 2, rows: 1, columnWidth: 389, panelWidth: 389,
            arrangement: .grid, capacity: 2, shape: .dual, canvasWidth: 794)),
    ]

    // MARK: - Dynamic Type

    /// Where most apps break: the font grows and the grid does not, leaving three
    /// columns of three-word lines. Astral's floors scale, so the grid gives way.
    public static let accessibilitySizes: [LayoutCase] = [
        // accessibility3 puts the column floor at 576pt and the sidebar at its
        // 400pt cap. 400 + 16 + 576 = 992, which 748pt of usable width cannot
        // pay, so the split view collapses to a stack on an iPad in portrait.
        LayoutCase("iPad portrait at accessibility3 loses its sidebar",
                   .iPadPortrait.withTypeStep(.accessibility3), panels: 1, expect: .init(
            columns: 1, columnWidth: 748, panelWidth: 748,
            arrangement: .grid, navigation: .stack, chrome: .compact,
            capacity: 1, shape: .single, canvasWidth: 748)),

        // ...and the 620pt tile cap scales with the text too (620 * 1.6 = 992),
        // which is why the panel above draws at the full 748pt rather than 620: a
        // comfortable measure is a count of characters, not of points.
        //
        // Two panels at this text size do not fit at all. The row floor is
        // 300 * 1.6 = 480pt and the canvas is 960pt tall, which holds one such
        // row and not two, so the canvas scrolls. An iPad in portrait, holding
        // two answers, scrolling them — that is the correct outcome at
        // accessibility3 and it is the one a fixed 2x2 grid would get wrong.
        LayoutCase("iPad portrait at accessibility3, two panels scroll",
                   .iPadPortrait.withTypeStep(.accessibility3), panels: 2, expect: .init(
            columns: 1, columnWidth: 748, panelWidth: 748,
            arrangement: .scrolling, navigation: .stack, chrome: .compact)),

        // A single step into the accessibility sizes takes the widest iPad from
        // two columns to one: floor 468pt, sidebar 400pt, 930pt of canvas.
        LayoutCase("iPad Pro landscape at accessibility1 drops to one column",
                   .iPadProLandscape.withTypeStep(.accessibility1), panels: 2, expect: .init(
            columns: 1, rows: 2, columnWidth: 930, rowHeight: 472, panelWidth: 806,
            arrangement: .grid, navigation: .splitView(sidebarWidth: 400), chrome: .regular,
            capacity: 1, shape: .single, canvasWidth: 930)),

        // Three columns survive accessibility sizes nowhere: 3 * 468 + 32 = 1436
        // of canvas, against 1346 available with the sidebar already hidden.
        LayoutCase("no iPad reaches three columns at accessibility1",
                   .iPadProLandscape.withTypeStep(.accessibility1), panels: 3,
                   sidebarVisible: false, expect: .init(
            columns: 2, capacity: 2, shape: .dual)),

        // At the largest size an SE holds one panel and anything more scrolls —
        // row floor 570pt against 647pt of height.
        LayoutCase("iPhone SE at accessibility5, one panel",
                   .iPhoneSE.withTypeStep(.accessibility5), panels: 1, expect: .init(
            columns: 1, rows: 1, columnWidth: 355, rowHeight: 627, panelWidth: 355,
            arrangement: .grid, navigation: .stack)),

        LayoutCase("iPhone SE at accessibility5, two panels scroll",
                   .iPhoneSE.withTypeStep(.accessibility5), panels: 2, expect: .init(
            arrangement: .scrolling, navigation: .stack, chrome: .compact)),
    ]
}
