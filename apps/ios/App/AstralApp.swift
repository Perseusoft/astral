import SwiftUI
import AstralCore
import AstralAppShell

/// The app entry point, and the one place the core implementation is chosen.
///
/// When the shared Rust core lands, the single line below changes from
/// `StubCore()` to the real conforming type, and no view changes. If landing it
/// needs more than that, ``AstralCore`` was the wrong shape and should be fixed
/// there rather than worked around here.
///
/// This file, `Info.plist` and the signing settings are the entire contents of
/// the Xcode app target. Everything else is in the Swift package next to it.
@main
struct AstralApp: App {
    var body: some Scene {
        WindowGroup {
            AstralRootView()
                .astralCore(StubCore())
        }
    }
}
