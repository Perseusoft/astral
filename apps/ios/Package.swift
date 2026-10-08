// swift-tools-version: 6.0
import PackageDescription

// Astral for iOS and iPadOS.
//
// Almost all of the app is in this package: the layout engine, the theme, the
// core interface and its stub, the views, and the checks. The Xcode project
// generated from `project.yml` holds only the app entry point, the Info.plist
// and the signing settings — the things a Swift package cannot produce.
//
// That split is deliberate and the README explains why. The short version: day
// to day work and CI need no project file, and the project file that does exist
// is small enough to regenerate rather than merge.

let package = Package(
    name: "Astral",
    platforms: [
        // iOS 17 is the floor: `NavigationSplitView` is mature there, `onChange`
        // has its two-parameter form, and `ScrollView` has the bounce controls
        // the canvas needs.
        .iOS(.v17),
        // macOS is not a shipping target. It is here so `swift build`, `swift run
        // astral-layout-check` and the type checker work on a machine that has
        // the Swift toolchain but not Xcode — which is why the view layer uses
        // SwiftUI only and never imports UIKit.
        .macOS(.v14),
    ],
    products: [
        .library(name: "AstralAppShell", targets: ["AstralAppShell"]),
        .library(name: "AstralUI", targets: ["AstralUI"]),
        .library(name: "AstralLayout", targets: ["AstralLayout"]),
        .library(name: "AstralContracts", targets: ["AstralContracts"]),
        .executable(name: "astral-layout-check", targets: ["astral-layout-check"]),
    ],
    targets: [
        // Pure arithmetic. No SwiftUI, no UIKit, no Foundation beyond CoreGraphics
        // types — which is what makes every layout decision assertable without a
        // simulator.
        .target(
            name: "AstralLayout",
            path: "Sources/AstralLayout"
        ),
        // The interface to the shared Rust core, plus the stub that stands in
        // until the generated bindings land.
        .target(
            name: "AstralContracts",
            path: "Sources/AstralContracts"
        ),
        // SwiftUI views, all of them stateless: a view here is a function of
        // the environment and its bindings, and declares no `@State`,
        // `@AppStorage` or `@FocusState`. That is a design rule worth having on
        // its own — it is what makes every view previewable at an arbitrary
        // window size and keeps state in one place — and it has a second
        // benefit: these files type-check with the Swift toolchain alone.
        //
        // (In the current SDK `@State`, `@AppStorage` and `@FocusState` are
        // macros whose plugin, libSwiftUIMacros.dylib, ships inside Xcode and
        // not inside the toolchain, so a target using them cannot be compiled
        // on a machine with only the Command Line Tools. `@Environment`,
        // `@Binding` and `@Observable` are all fine.)
        .target(
            name: "AstralUI",
            dependencies: ["AstralLayout", "AstralContracts"],
            path: "Sources/AstralUI"
        ),
        // The app shell: the two views that own state, and nothing else. Small
        // on purpose, because this is the part the toolchain alone cannot
        // verify — see README, "What is verified".
        .target(
            name: "AstralAppShell",
            dependencies: ["AstralUI", "AstralLayout", "AstralContracts"],
            path: "Sources/AstralAppShell"
        ),
        // The expectation table, as a library so two runners can share it.
        .target(
            name: "AstralLayoutChecks",
            dependencies: ["AstralLayout"],
            path: "Sources/AstralLayoutChecks"
        ),
        // Runner one: no Xcode required.
        .executableTarget(
            name: "astral-layout-check",
            dependencies: ["AstralLayout", "AstralLayoutChecks"],
            path: "Tools/LayoutCheck"
        ),
        // Runner two: Xcode's Test action, and CI with a full Xcode.
        .testTarget(
            name: "AstralLayoutTests",
            dependencies: ["AstralLayout", "AstralLayoutChecks", "AstralContracts"],
            path: "Tests/AstralLayoutTests"
        ),
    ]
)
