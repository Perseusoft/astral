import Foundation
import AstralLayout

/// One named check and whatever it found wrong.
public struct CheckResult: Sendable {
    public let name: String
    public let failures: [String]
    public var passed: Bool { failures.isEmpty }
    public init(name: String, failures: [String]) {
        self.name = name
        self.failures = failures
    }
}

/// Every layout check Astral's iOS app has, in one list.
///
/// ### Why this is a library and not a test file
///
/// Xcode's test frameworks — both XCTest and swift-testing — ship inside Xcode,
/// not inside the Swift toolchain, so a machine with only the Command Line Tools
/// installed cannot run `swift test` at all. That is a real configuration (it is
/// the one this scaffolding was written on) and "the tests exist but nobody has
/// run them" is not a state worth shipping.
///
/// So the checks live in a plain library target that anything can call, and there
/// are two runners over the same list:
///
/// - `Tests/AstralLayoutTests` — XCTest, one `func` per group. What Xcode's Test
///   action and a CI machine with a full Xcode run.
/// - `Tools/LayoutCheck` — an executable. `swift run astral-layout-check`, which
///   needs no Xcode and no simulator.
///
/// There is exactly one copy of every expectation, in ``LayoutCases``. The
/// runners only iterate.
public enum LayoutChecks {
    public static func runAll() -> [CheckResult] {
        var results: [CheckResult] = []

        func group(_ name: String, _ cases: [LayoutCase]) {
            var failures: [String] = []
            for c in cases {
                let f = c.failures()
                if !f.isEmpty {
                    failures.append("- \(c.name)")
                    failures.append(contentsOf: f)
                }
            }
            results.append(CheckResult(name: "\(name) (\(cases.count) windows)", failures: failures))
        }

        group("phones", LayoutCases.phones)
        group("iPad multitasking: Slide Over, Split View, Stage Manager", LayoutCases.iPadMultitasking)
        group("iPad full screen", LayoutCases.iPadFullScreen)
        group("sidebar collapsed", LayoutCases.sidebarCollapsed)
        group("Dynamic Type and accessibility sizes", LayoutCases.accessibilitySizes)

        results.append(CheckResult(
            name: "a Stage Manager drag is monotonic",
            failures: LayoutProperties.stageManagerDragIsMonotonic()))
        results.append(CheckResult(
            name: "column thresholds are exact",
            failures: LayoutProperties.columnThresholdsAreExact()))
        results.append(CheckResult(
            name: "the sidebar threshold is exact",
            failures: LayoutProperties.sidebarThresholdIsExact()))
        results.append(CheckResult(
            name: "a compact size class vetoes and never grants",
            failures: LayoutProperties.sizeClassOnlyVetoes()))
        results.append(CheckResult(
            name: "larger text never adds columns",
            failures: LayoutProperties.largerTextNeverAddsColumns()))
        results.append(CheckResult(
            name: "planning is pure",
            failures: LayoutProperties.planningIsPure()))
        results.append(CheckResult(
            name: "panels never exceed their canvas",
            failures: LayoutProperties.panelsNeverExceedTheirCanvas()))
        results.append(CheckResult(
            name: "the touch-target floor is the HIG's 44pt",
            failures: LayoutProperties.touchTargetFloorIsHIG()))
        results.append(CheckResult(
            name: "constants match apps/desktop/src/lib/panel-layout.ts",
            failures: SourceInvariants.constantsMatchTheDesktop()))
        results.append(CheckResult(
            name: "no device checks in apps/ios/Sources",
            failures: SourceInvariants.noDeviceChecksInSources()))

        return results
    }

    /// A table of what every fixture window decides, for the README and for
    /// eyeballing a change. Not a check — it asserts nothing.
    public static func decisionTable(panels: Int = 2, sidebarVisible: Bool = true) -> String {
        let windows: [(String, WindowMetrics)] = [
            ("iPhone SE", .iPhoneSE),
            ("iPhone Pro Max portrait", .iPhoneProMaxPortrait),
            ("iPhone Pro Max landscape", .iPhoneProMaxLandscape),
            ("iPad Slide Over", .iPadSlideOver),
            ("Stage Manager 500pt", .iPadStageManagerAwkward),
            ("iPad Split View 50/50", .iPadSplitViewHalf),
            ("iPad portrait", .iPadPortrait),
            ("iPad landscape", .iPadLandscape),
            ("iPad Pro landscape", .iPadProLandscape),
        ]
        var lines: [String] = []
        for (name, w) in windows {
            let d = LayoutPlanner.plan(panelCount: panels, in: w, sidebarVisible: sidebarVisible)
            lines.append(String(format: "%-26@ %4dpt  %@", name as NSString, Int(w.size.width), d.summary))
        }
        return lines.joined(separator: "\n")
    }
}
