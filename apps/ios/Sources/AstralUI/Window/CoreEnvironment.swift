import SwiftUI
import AstralContracts

private struct AstralCoreKey: EnvironmentKey {
    /// The stub, with no latency, so a preview renders immediately.
    static let defaultValue: any AstralCore = StubCore(simulatesLatency: false)
}

public extension EnvironmentValues {
    /// The shared core. Stubbed today; one conforming type away from Rust.
    ///
    /// Views reach the core only through here. No view constructs a core, no
    /// view imports a bindings module, and nothing below this line knows which
    /// implementation it has — which is the whole reason the swap will be cheap.
    var astralCore: any AstralCore {
        get { self[AstralCoreKey.self] }
        set { self[AstralCoreKey.self] = newValue }
    }
}

public extension View {
    func astralCore(_ core: any AstralCore) -> some View {
        environment(\.astralCore, core)
    }
}
