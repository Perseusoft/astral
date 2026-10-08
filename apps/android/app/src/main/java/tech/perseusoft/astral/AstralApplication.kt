package tech.perseusoft.astral

import android.app.Application
import tech.perseusoft.astral.core.AstralCore
import tech.perseusoft.astral.core.StubAstralCore

/**
 * Where the core is chosen, and the only place in the app that knows which
 * implementation is in use.
 *
 * No dependency-injection framework: there is exactly one binding, and a Hilt
 * graph for one binding is ceremony. When the generated bindings for the shared
 * Rust core land, `RealAstralCore(...)` is constructed here instead and nothing
 * else in `apps/android` changes — which is the property this indirection exists
 * to provide and the one worth checking against when the swap happens.
 */
class AstralApplication : Application() {
    val core: AstralCore by lazy { StubAstralCore() }
}
