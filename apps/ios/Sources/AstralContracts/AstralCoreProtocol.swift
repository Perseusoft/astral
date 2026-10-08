import Foundation

/// Everything the iOS app needs from the shared Rust core.
///
/// ## Why this is a protocol and not a generated binding
///
/// The shared core — UADP fetching, prism's HTML-to-UADP derivation, and the
/// secret store — is being built in parallel and exposed to Swift through
/// generated bindings. Those signatures do not exist yet. So this protocol is
/// written from the *call sites*: it says what the views need, in Swift's own
/// idioms, and ``StubCore`` satisfies it with fixture data.
///
/// The contract that makes the swap cheap:
///
/// - Every view reaches the core through `@Environment(\.astralCore)`, never by
///   constructing one. There is no `import` of a binding module anywhere in
///   `AstralUI`, and nothing in `AstralUI` knows whether it is talking to Rust.
/// - Every type crossing this boundary is in ``AstralCore`` and is plain Swift
///   (`Sendable`, `Codable`, no FFI handles). When the bindings land, the
///   adapter converts at the boundary and the models do not change.
/// - Everything is `async`, and the one streaming call returns an
///   `AsyncThrowingStream`, so a Rust callback-based binding can be adapted
///   without touching a view.
///
/// Landing the real core should therefore be one new type conforming to this
/// protocol, one line in the app entry point, and no view changes. If it is not,
/// this protocol was wrong and should be corrected here rather than worked
/// around in a view.
///
/// `README.md` lists what each method needs from the Rust side.
public protocol AstralCore: Sendable {

    // MARK: - Discovery

    /// Manifests for the services the user has connected, for the sidebar.
    func connectedServices() async throws -> [UADPManifest]

    /// Fetch and parse `/.well-known/uadp.json` at an origin.
    ///
    /// Returns `nil` when the origin has no manifest — not an error. A site that
    /// has never heard of UADP is the common case, and the app's answer to it is
    /// to fall back to prism, not to show a failure.
    func discover(origin: URL) async throws -> UADPManifest?

    // MARK: - Fetching

    /// Call one declared action on one service.
    ///
    /// The core signs the request with the device's key and injects the UADP
    /// token; nothing about credentials crosses this boundary, which is the same
    /// rule the desktop applies (private keys never leave Rust).
    func fetch(service: String, action: String, params: [String: JSONValue]) async throws -> UADPResponse

    /// Derive UADP objects from a page that does not speak UADP — prism.
    ///
    /// Takes a URL rather than HTML: the fetch, the parse and the derivation all
    /// belong on the Rust side, and handing Swift a page of HTML to pass back
    /// would be a round trip for nothing.
    func derive(from url: URL) async throws -> UADPResponse

    // MARK: - Agent

    /// Run one agent turn, streaming its planning steps.
    ///
    /// Steps are streamed rather than returned because Astral's design
    /// principles require the plan to be visible while it happens. The stream
    /// finishes with ``AgentEvent/finished``; a single service failing arrives as
    /// ``AgentEvent/failed`` and does not end the turn.
    func runAgent(prompt: String, history: [ChatTurn]) -> AsyncThrowingStream<AgentEvent, Error>

    // MARK: - Secrets

    /// Store a secret in the platform keychain. Write-only by design: there is
    /// deliberately no `readSecret`, so a key the user supplies can never be
    /// read back into Swift. The desktop's BYOK path has the same shape.
    func storeSecret(scope: String, key: String, value: String) async throws

    /// Whether a secret exists, which is all the UI ever needs to know.
    func hasSecret(scope: String, key: String) async throws -> Bool

    func deleteSecret(scope: String, key: String) async throws
}
