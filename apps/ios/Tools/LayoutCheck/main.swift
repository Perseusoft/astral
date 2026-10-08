import Foundation
import AstralLayout
import AstralLayoutChecks

// A test runner that needs no Xcode.
//
// `swift test` requires XCTest, which ships inside Xcode rather than inside the
// Swift toolchain, so on a machine with only the Command Line Tools it cannot
// run. This executable runs the same checks from the same table.
//
//     swift run astral-layout-check            # assert
//     swift run astral-layout-check --table    # just print what each window decides

let arguments = Set(CommandLine.arguments.dropFirst())

if arguments.contains("--table") {
    print("Two panels, sidebar shown:")
    print(LayoutChecks.decisionTable(panels: 2, sidebarVisible: true))
    print("")
    print("Two panels, sidebar hidden:")
    print(LayoutChecks.decisionTable(panels: 2, sidebarVisible: false))
    exit(0)
}

let results = LayoutChecks.runAll()
var failed = 0

for result in results {
    if result.passed {
        print("ok    \(result.name)")
    } else {
        failed += 1
        print("FAIL  \(result.name)")
        for line in result.failures { print(line) }
    }
}

print("")
print("\(results.count - failed)/\(results.count) checks passed")
exit(failed == 0 ? 0 : 1)
