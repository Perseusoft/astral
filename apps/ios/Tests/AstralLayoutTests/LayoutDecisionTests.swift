import XCTest
import AstralLayout
@testable import AstralLayoutChecks

/// The layout tests, as Xcode runs them.
///
/// Every expectation lives in ``LayoutCases`` and every property in
/// ``LayoutProperties``; this file only iterates them. That is on purpose: the
/// same table is also run by `swift run astral-layout-check`, which works on a
/// machine that has the Swift toolchain but not Xcode. Two runners, one set of
/// expectations, so neither can rot while the other passes.
///
/// If you are adding a case, add it to `LayoutCases` and both runners pick it up.
final class LayoutDecisionTests: XCTestCase {

    private func assertCases(_ cases: [LayoutCase], file: StaticString = #filePath, line: UInt = #line) {
        for layoutCase in cases {
            let failures = layoutCase.failures()
            XCTAssertTrue(
                failures.isEmpty,
                "\(layoutCase.name)\n\(failures.joined(separator: "\n"))",
                file: file, line: line
            )
        }
    }

    // MARK: - Windows

    func testPhoneWindows() { assertCases(LayoutCases.phones) }

    /// Slide Over, Split View and Stage Manager — the three configurations where
    /// the window is not the device.
    func testIPadMultitaskingWindows() { assertCases(LayoutCases.iPadMultitasking) }

    func testIPadFullScreenWindows() { assertCases(LayoutCases.iPadFullScreen) }

    /// Collapsing the sidebar changes the canvas and therefore the grid, on the
    /// same hardware, in the same orientation.
    func testSidebarCollapsedWindows() { assertCases(LayoutCases.sidebarCollapsed) }

    /// Where most apps break: the text grows and the grid does not.
    func testAccessibilityTextSizes() { assertCases(LayoutCases.accessibilitySizes) }

    // MARK: - Properties

    func testStageManagerDragIsMonotonic() {
        assertEmpty(LayoutProperties.stageManagerDragIsMonotonic())
    }

    func testColumnThresholdsAreExact() {
        assertEmpty(LayoutProperties.columnThresholdsAreExact())
    }

    func testSidebarThresholdIsExact() {
        assertEmpty(LayoutProperties.sidebarThresholdIsExact())
    }

    func testSizeClassOnlyVetoesASidebar() {
        assertEmpty(LayoutProperties.sizeClassOnlyVetoes())
    }

    func testLargerTextNeverAddsColumns() {
        assertEmpty(LayoutProperties.largerTextNeverAddsColumns())
    }

    func testPlanningIsPure() {
        assertEmpty(LayoutProperties.planningIsPure())
    }

    func testPanelsNeverExceedTheirCanvas() {
        assertEmpty(LayoutProperties.panelsNeverExceedTheirCanvas())
    }

    func testTouchTargetFloorIsHIG() {
        assertEmpty(LayoutProperties.touchTargetFloorIsHIG())
    }

    // MARK: - Source invariants

    /// The constants here still equal the desktop's, so "the same decision on
    /// every surface" stays true rather than becoming a claim nobody rechecks.
    func testConstantsMatchTheDesktop() {
        assertEmpty(SourceInvariants.constantsMatchTheDesktop())
    }

    /// No `UIDevice`, no `userInterfaceIdiom`, no `UIScreen.main` in the app's
    /// own sources. Device class is an output of measuring the window.
    func testNoDeviceChecksInSources() {
        assertEmpty(SourceInvariants.noDeviceChecksInSources())
    }

    // MARK: -

    private func assertEmpty(_ failures: [String], file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(failures.isEmpty, "\n" + failures.joined(separator: "\n"), file: file, line: line)
    }
}
