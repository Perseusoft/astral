import Foundation
import MobileCoreBindings
import AstralContracts

// The generated UniFFI class is called `AstralCore`, and so was the module this
// app's own protocol lived in. Inside the app target the class shadows the
// module, which makes the module — and therefore the protocol — unreachable, and
// the generated file stops compiling with "'AstralCore' inherits from itself".
//
// The generated name is not mine to change, so the module was renamed to
// `AstralContracts`. The protocol kept its name: `AstralContracts.AstralCore` is
// the contract, `RustCore` below is the implementation of it.
typealias RustCore = MobileCoreBindings.AstralCore

/// The shared Rust core, behind the protocol the views were written against.
///
/// This is the type the whole stub exists to be replaced by. What the swap
/// actually cost, recorded honestly, because "one conforming type and no view
/// changes" was a prediction and this is the result:
///
/// **Held.** No view changed. No model changed. `UADPObject`, `UADPResponse` and
/// `UADPManifest` all survived, because the core hands back JSON and the shapes
/// were already JSON-shaped.
///
/// **Did not hold — four places where the real surface is not the stub's:**
///
/// 1. `connectedServices()` has no counterpart. The core answers
///    `serviceInfo(service:)` for *one* service and has no enumerate-all, which
///    is right — knowing which services a user connected is app state, not core
///    state — so the adapter keeps the list and fans out.
/// 2. `UadpAnswer.itemsJson` is `[String]`, not decoded objects. The core
///    deliberately does not model every UADP schema; decoding is this layer's
///    job. That is the correct split and it is more work here than the stub
///    suggested.
/// 3. `readPage` returns a `RefractedObject`, an opaque handle with no
///    initialiser and `json()` as its only field accessor — reading the content
///    and reading the provenance are the same call, so a derived object cannot
///    be passed on as though it were declared. My `derive(from:)` had assumed a
///    constructible struct. **The core is right and the protocol was wrong**;
///    the adapter converts and sets `derived: true` from the mark it cannot avoid
///    receiving.
/// 4. Secrets are synchronous (`throws`), not `async`. Harmless — an `async`
///    protocol method may call a sync one — but worth noting as drift.
///
/// `runAgent` has no core counterpart at all, and should not: the core has no
/// agent loop by design. It stays on the stub until the gateway is wired.
final class MobileCoreAdapter: AstralContracts.AstralCore, @unchecked Sendable {
    private let core: RustCore
    private let known: [String]
    /// The agent loop is not the core's job; this still answers it.
    private let agentFallback = StubCore(simulatesLatency: true)

    init(knownServices: [String] = ["timeline", "ledger", "inbox"], language: String? = nil) {
        self.core = RustCore(
            transport: URLSessionTransport(),
            vault: KeychainVault(),
            language: language
        )
        self.known = knownServices
    }

    // MARK: - Discovery

    func connectedServices() async throws -> [UADPManifest] {
        // Fanned out because the core has no enumerate-all. A service that does
        // not answer is simply absent rather than failing the list.
        await withTaskGroup(of: UADPManifest?.self) { group in
            for service in known {
                group.addTask { [core] in
                    guard let info = try? await core.serviceInfo(service: service) else { return nil }
                    return Self.manifest(from: info)
                }
            }
            var out: [UADPManifest] = []
            for await manifest in group { if let manifest { out.append(manifest) } }
            return out.sorted { $0.service < $1.service }
        }
    }

    func discover(origin: URL) async throws -> UADPManifest? {
        guard let host = origin.host else { return nil }
        // `nil` rather than a throw: a site with no manifest is the common case.
        guard let info = try? await core.serviceInfo(service: host) else { return nil }
        return Self.manifest(from: info)
    }

    private static func manifest(from info: ServiceInfo) -> UADPManifest {
        UADPManifest(
            service: info.serviceName,
            label: info.serviceName.capitalized,
            origin: URL(string: "https://\(info.domain)") ?? URL(string: "https://invalid.invalid")!,
            actions: info.actions.map {
                UADPAction(name: $0.name, label: $0.name.replacingOccurrences(of: "_", with: " ").capitalized,
                           description: $0.description ?? "")
            },
            schemaTypes: [],
            // The core reports whether the service speaks UADP natively; whether
            // the user has a credential is a vault question the UI asks separately.
            authenticated: info.nativeUadp
        )
    }

    // MARK: - Fetching

    func fetch(service: String, action: String, params: [String: JSONValue]) async throws -> UADPResponse {
        let paramsJson = (try? String(data: JSONEncoder().encode(params), encoding: .utf8)) ?? "{}"
        let answer = try await core.fetchUadp(service: service, action: action, paramsJson: paramsJson ?? "{}")
        return UADPResponse(
            service: service,
            serviceLabel: service.capitalized,
            action: action,
            // `itemsJson` is one JSON document per object; decoding is this
            // layer's job because the core does not model every schema.
            objects: answer.itemsJson.compactMap(Self.object(fromJSON:)),
            nextCursor: answer.nextCursor,
            aiHints: [:],
            derived: false
        )
    }

    func derive(from url: URL) async throws -> UADPResponse {
        // `refract` is synchronous and CPU-bound, so it is driven off the
        // cooperative pool; `readPage` is the async one that fetches first.
        let refracted = try await core.readPage(url: url.absoluteString)
        let mark = refracted.mark()
        var object = Self.object(fromJSON: refracted.json()) ?? UADPObject(
            uadpType: refracted.uadpType(),
            id: refracted.id(),
            ts: Date(timeIntervalSince1970: TimeInterval(refracted.ts())),
            label: refracted.label()
        )
        object = UADPObject(
            uadpType: object.uadpType, id: object.id, ts: object.ts, label: object.label,
            ext: object.ext.merging([
                "derivation_method": .string("\(mark.method)"),
                "derivation_engine": .string(mark.engine),
                "derived_from": .string(mark.from),
            ]) { a, _ in a }
        )
        return UADPResponse(
            service: url.host ?? "page",
            serviceLabel: url.host ?? "Page",
            action: "read_page",
            objects: [object],
            // Not a flag this layer chose: `RefractedObject` cannot be read
            // without its provenance, so nothing derived can be reported as
            // though it had been declared.
            derived: true
        )
    }

    private static func object(fromJSON json: String) -> UADPObject? {
        guard let data = json.data(using: .utf8),
              let root = try? JSONDecoder().decode([String: JSONValue].self, from: data)
        else { return nil }
        guard case .string(let type)? = root["uadp_type"],
              case .string(let id)? = root["id"]
        else { return nil }
        let label: String
        if case .string(let l)? = root["label"] { label = l } else { label = id }
        var ts = Date()
        if case .number(let seconds)? = root["ts"] { ts = Date(timeIntervalSince1970: seconds) }
        var ext: [String: JSONValue] = [:]
        if case .object(let e)? = root["ext"] { ext = e }
        if case .object(let derived)? = root["derived"] {
            for (k, v) in derived { ext["derived_\(k)"] = v }
        }
        return UADPObject(uadpType: type, id: id, ts: ts, label: label, ext: ext)
    }

    // MARK: - Agent

    func runAgent(prompt: String, history: [ChatTurn]) -> AsyncThrowingStream<AgentEvent, Error> {
        // The core has no agent loop by design. Until the gateway is wired this
        // is still the stub, and the UI's banner still tells the truth.
        agentFallback.runAgent(prompt: prompt, history: history)
    }

    // MARK: - Secrets

    func storeSecret(scope: String, key: String, value: String) async throws {
        try core.setSecret(scope: scope, key: key, value: value)
    }

    func hasSecret(scope: String, key: String) async throws -> Bool {
        try core.hasSecret(scope: scope, key: key)
    }

    func deleteSecret(scope: String, key: String) async throws {
        try core.deleteSecret(scope: scope, key: key)
    }
}
