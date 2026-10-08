import Foundation
import MobileCoreBindings
import SwiftUI
import AstralLayout
import AstralContracts
import AstralUI

/// Does the Swift layout engine still agree with the Rust one?
///
/// There are now **three** implementations of Astral's layout contract:
/// `apps/desktop/src/lib/panel-layout.ts`, `crates/mobile-core/src/layout.rs`,
/// and `apps/ios/Sources/AstralLayout`. Three implementations of one rule is
/// three chances to drift, and drift here is invisible — every one of them keeps
/// passing its own tests while the surfaces quietly stop agreeing.
///
/// `AstralLayoutChecks` already pins Swift against the TypeScript by reading it.
/// This pins Swift against the Rust by *running* it: same viewport into both
/// engines, compare the answer. It needs the FFI, so it lives in the app target
/// rather than the package, and it runs on a simulator or device with
/// `-astral-verify-core`.
enum LayoutContractCheck {

    struct Line: Identifiable {
        let id = UUID()
        let ok: Bool
        let text: String
    }

    static func run() -> [Line] {
        var lines: [Line] = []
        func check(_ ok: Bool, _ text: String) { lines.append(Line(ok: ok, text: text)) }

        // 1. The FFI is alive at all. If this throws or traps, nothing below runs.
        let version = coreVersion()
        check(!version.isEmpty, "core alive — astral-mobile-core \(version)")

        // 2. The constants. Swift holds its own copy, transcribed from the
        //    TypeScript; Rust holds a third. All three must be the same numbers.
        let c = layoutConstants()
        check(c.gapDp == Double(PanelLayoutConstants.gap), "gap \(c.gapDp) == \(PanelLayoutConstants.gap)")
        check(c.edgeDp == Double(PanelLayoutConstants.edge), "edge \(c.edgeDp) == \(PanelLayoutConstants.edge)")
        check(c.minColumnWidthDp == Double(PanelLayoutConstants.minColumnWidth),
              "minColumnWidth \(c.minColumnWidthDp) == \(PanelLayoutConstants.minColumnWidth)")
        check(c.minRowHeightDp == Double(PanelLayoutConstants.minRowHeight),
              "minRowHeight \(c.minRowHeightDp) == \(PanelLayoutConstants.minRowHeight)")
        check(Int(c.maxColumns) == PanelLayoutConstants.maxColumns,
              "maxColumns \(c.maxColumns) == \(PanelLayoutConstants.maxColumns)")
        check(c.preferredTileWidthDp == Double(PanelLayoutConstants.preferredTileWidth),
              "preferredTileWidth \(c.preferredTileWidthDp) == \(PanelLayoutConstants.preferredTileWidth)")

        // 3. The decision itself, at the window sizes that matter. Compared at
        //    the default text size and with no sidebar, because those are the
        //    only conditions both engines model — Dynamic Type and the
        //    NavigationSplitView threshold are iOS concerns that Rust does not
        //    and should not know about.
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

        for (name, window) in windows {
            // Compare like with like. Rust's `plan_layout` takes no panel count:
            // `region.columns` is how many columns the window *can hold*. Swift's
            // `columns` is how many it *uses* for a given number of panels, which
            // is 1 when one panel arrived however wide the window is. The
            // comparable Swift quantity is `capacity`, and the comparable width is
            // the one a full turn of that many panels would get.
            //
            // Getting this wrong was instructive: the first run reported five
            // disagreements that were all this mistake, and the widths Rust
            // returned matched this repo's own sidebar-hidden expectations
            // exactly.
            let capacity = LayoutPlanner.plan(panelCount: 1, in: window, sidebarVisible: false).capacity
            let swift = LayoutPlanner.plan(panelCount: capacity, in: window, sidebarVisible: false)
            let rust = planLayout(viewport: Viewport(
                widthDp: Double(window.size.width),
                heightDp: Double(window.size.height),
                insets: Insets(
                    top: Double(window.safeArea.top),
                    bottom: Double(window.safeArea.bottom),
                    leading: Double(window.safeArea.leading),
                    trailing: Double(window.safeArea.trailing)
                ),
                fold: nil
            ))
            guard let region = rust.regions.first else {
                check(false, "\(name): Rust returned no region")
                continue
            }
            let sameColumns = Int(region.columns) == capacity
            let sameWidth = abs(region.columnWidthDp - Double(swift.columnWidth)) < 0.5
            check(sameColumns && sameWidth,
                  "\(name) \(Int(window.size.width))pt — "
                  + "swift \(capacity)x\(Int(swift.columnWidth)) / "
                  + "rust \(region.columns)x\(Int(region.columnWidthDp))")
        }

        // 4. Prism across the boundary, and the provenance that cannot be
        //    detached from it.
        do {
            let refracted = try refract(
                url: "https://example.com/a",
                html: "<html><head><title>A page</title></head><body><h1>A heading</h1>"
                    + "<p>Some prose long enough to be worth deriving.</p></body></html>",
                retrievedTs: Int64(Date().timeIntervalSince1970)
            )
            check(!refracted.uadpType().isEmpty, "refract — \(refracted.uadpType()), typed=\(refracted.isTyped())")
            let json = refracted.json()
            // The claim is that content and provenance are the same read.
            check(json.contains("\"derived\""), "json() always carries the derived block")
            check(!refracted.mark().engine.isEmpty, "provenance mark — engine \(refracted.mark().engine)")
        } catch {
            check(false, "refract threw: \(error)")
        }

        // 5. The keychain, through the core's vault contract.
        do {
            let core = RustCore(transport: URLSessionTransport(), vault: KeychainVault(), language: nil)
            try core.setSecret(scope: "byok", key: "contract_probe", value: "value")
            let present = try core.hasSecret(scope: "byok", key: "contract_probe")
            try core.deleteSecret(scope: "byok", key: "contract_probe")
            let absent = try core.hasSecret(scope: "byok", key: "contract_probe")
            check(present && !absent, "keychain round trip — set, has=\(present), delete, has=\(absent)")
        } catch {
            check(false, "vault threw: \(error)")
        }

        return lines
    }
}

/// Renders the check on screen, because a simulator screenshot is the only proof
/// that any of this executed.
struct CoreContractView: View {
    @Environment(\.astralColors) private var colors
    private let lines = LayoutContractCheck.run()

    var body: some View {
        let failures = lines.filter { !$0.ok }.count
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text(failures == 0
                     ? "Swift ↔ Rust: \(lines.count)/\(lines.count) agree"
                     : "\(failures) of \(lines.count) FAILED")
                    .font(AstralFont.heading1)
                    .foregroundStyle(failures == 0 ? colors.green : colors.red)
                    .padding(.bottom, 8)

                ForEach(lines) { line in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(line.ok ? "ok" : "FAIL")
                            .font(AstralFont.caption)
                            .foregroundStyle(line.ok ? colors.green : colors.red)
                            .frame(width: 34, alignment: .leading)
                        Text(line.text)
                            .font(AstralFont.caption)
                            .foregroundStyle(colors.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
        }
        .background(colors.bg)
    }
}
