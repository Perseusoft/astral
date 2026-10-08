import CoreGraphics
import Foundation
import AstralLayout

/// Checks that read the repository itself.
///
/// Two architectural rules in this task are the sort that documentation cannot
/// hold on its own, because breaking either one looks perfectly reasonable in a
/// diff. So they are tests.
public enum SourceInvariants {

    /// The repository root, found from this file's own path.
    ///
    /// `#filePath` is `<root>/apps/ios/Sources/AstralLayoutChecks/SourceInvariants.swift`,
    /// so five components up is the root. Resolved at compile time, which means
    /// these checks work from `swift run`, from Xcode and from CI without anyone
    /// passing a working directory.
    public static var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // AstralLayoutChecks
            .deletingLastPathComponent()  // Sources
            .deletingLastPathComponent()  // ios
            .deletingLastPathComponent()  // apps
            .deletingLastPathComponent()  // <root>
    }

    public static var iosSourcesRoot: URL {
        repositoryRoot.appendingPathComponent("apps/ios/Sources")
    }

    // MARK: - Parity with the desktop

    /// The constants in ``PanelLayoutConstants`` still equal the ones in
    /// `apps/desktop/src/lib/panel-layout.ts`.
    ///
    /// The product claim is that Astral reaches the same layout decision on every
    /// surface for a canvas of a given width. Two implementations of the same
    /// arithmetic in two languages will drift, and the drift will be a number
    /// someone changed on one side for a good reason. This reads the TypeScript
    /// and compares, so that change fails here instead of shipping as a
    /// discrepancy nobody notices until a screenshot looks wrong.
    public static func constantsMatchTheDesktop() -> [String] {
        let path = repositoryRoot.appendingPathComponent("apps/desktop/src/lib/panel-layout.ts")
        guard let source = try? String(contentsOf: path, encoding: .utf8) else {
            return ["  could not read \(path.path) — if the desktop module moved, "
                + "update PanelLayoutConstants.sourceOfTruth and this check together"]
        }
        var out: [String] = []
        func tsConstant(_ name: String) -> CGFloat? {
            // `export const MIN_COLUMN_WIDTH = 360;`
            guard let range = source.range(of: "export const \(name) = ") else { return nil }
            let tail = source[range.upperBound...]
            let digits = tail.prefix { $0.isNumber || $0 == "." }
            guard let value = Double(digits) else { return nil }
            return CGFloat(value)
        }
        let expected: [(String, CGFloat)] = [
            ("MIN_COLUMN_WIDTH", PanelLayoutConstants.minColumnWidth),
            ("MIN_ROW_HEIGHT", PanelLayoutConstants.minRowHeight),
            ("MAX_COLUMNS", CGFloat(PanelLayoutConstants.maxColumns)),
            ("PREFERRED_TILE_WIDTH", PanelLayoutConstants.preferredTileWidth),
            ("GAP", PanelLayoutConstants.gap),
            ("EDGE", PanelLayoutConstants.edge),
        ]
        for (name, swiftValue) in expected {
            guard let tsValue = tsConstant(name) else {
                out.append("  \(name) not found in panel-layout.ts")
                continue
            }
            if tsValue != swiftValue {
                out.append("  \(name): desktop says \(tsValue), iOS says \(swiftValue)")
            }
        }
        return out
    }

    // MARK: - No device checks

    /// Symbols that answer "what device is this?" instead of "how big is this
    /// window?".
    ///
    /// `UIDevice.current.userInterfaceIdiom == .pad` at the top of a view is the
    /// architecture being wrong, and it is the single most common way an iPad
    /// layout breaks — it is also four characters to type and looks like a
    /// perfectly sensible line in review. So it is banned mechanically.
    ///
    /// `UIScreen.main` is on the list for the same reason in a different
    /// disguise: it reports the *screen*, which under Slide Over, Split View or
    /// Stage Manager is several times the size of the window the app was given.
    static let forbiddenSymbols = [
        "userInterfaceIdiom",
        "UIDevice",
        "UIScreen.main",
        "UIScreen.screens",
        "ProcessInfo.processInfo.isiOSAppOnMac",
    ]

    /// Targets the rule applies to: the app's own code.
    ///
    /// `AstralLayoutChecks` is excluded because it is the checker, and a checker
    /// has to name what it forbids. Nothing in it ships in the app.
    static let scannedTargets = ["AstralLayout", "AstralContracts", "AstralUI"]

    /// Scan every Swift source in ``scannedTargets`` for ``forbiddenSymbols``,
    /// ignoring comments — the rule is about code, and the comments explain the
    /// rule by naming what it forbids.
    public static func noDeviceChecksInSources() -> [String] {
        let fm = FileManager.default
        var out: [String] = []
        var scanned = 0
        for target in scannedTargets {
            let root = iosSourcesRoot.appendingPathComponent(target)
            guard let walker = fm.enumerator(at: root, includingPropertiesForKeys: nil) else {
                out.append("  could not walk \(root.path)")
                continue
            }
            for case let url as URL in walker where url.pathExtension == "swift" {
            guard let text = try? String(contentsOf: url, encoding: .utf8) else { continue }
            scanned += 1
            let code = stripComments(from: text)
            for (index, line) in code.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
                for symbol in forbiddenSymbols where line.contains(symbol) {
                    let name = url.lastPathComponent
                    out.append("  \(target)/\(name):\(index + 1) uses \(symbol) — layout follows the window, not the device")
                }
            }
            }
        }
        if scanned == 0 { out.append("  scanned no Swift files under \(iosSourcesRoot.path)") }
        return out
    }

    /// Remove `//` line comments and `/* */` blocks, preserving line numbering
    /// and leaving string literals intact enough for a `contains` scan.
    static func stripComments(from source: String) -> String {
        var out = ""
        var iterator = source.startIndex
        var inLineComment = false
        var inBlockComment = false
        var inString = false
        var previous: Character? = nil

        while iterator < source.endIndex {
            let c = source[iterator]
            let next = source.index(after: iterator) < source.endIndex ? source[source.index(after: iterator)] : nil

            if inLineComment {
                if c == "\n" { inLineComment = false; out.append(c) }
            } else if inBlockComment {
                if previous == "*" && c == "/" { inBlockComment = false }
                else if c == "\n" { out.append(c) }
            } else if inString {
                if c == "\"" && previous != "\\" { inString = false }
                out.append(c)
            } else if c == "/" && next == "/" {
                inLineComment = true
            } else if c == "/" && next == "*" {
                inBlockComment = true
            } else {
                if c == "\"" { inString = true }
                out.append(c)
            }
            previous = c
            iterator = source.index(after: iterator)
        }
        return out
    }
}
