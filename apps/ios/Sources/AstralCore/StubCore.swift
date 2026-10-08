import Foundation

/// The core, stubbed.
///
/// Returns believable fixture data so the whole app can be run, previewed and
/// laid out before the Rust bindings exist. Three rules it follows, because a
/// stub that lies about shape is worse than no stub:
///
/// 1. **Believable sizes.** A timeline returns 12 objects, not 2, because 2 never
///    reveals a scrolling bug. Labels are long enough to wrap at an accessibility
///    text size on a 300pt Slide Over window, which is where layout actually
///    breaks.
/// 2. **Believable timing.** Calls sleep for a plausible interval and the agent
///    streams its plan step by step, so loading states and the planning view are
///    exercised rather than skipped.
/// 3. **Believable failure.** One fixture service always fails, so the UI's error
///    path is on screen from day one instead of being discovered in production.
///
/// Every value here is marked in the UI: ``StubCore/isStub`` is true and the app
/// shows a banner, so nobody mistakes fixture data for a real answer.
public actor StubCore: AstralCore {

    /// Whether to sleep between steps. Off in previews, which should render
    /// instantly, on in the running app.
    private let simulatesLatency: Bool

    public init(simulatesLatency: Bool = true) {
        self.simulatesLatency = simulatesLatency
    }

    /// Shown in the UI so stub data is never mistaken for a real answer.
    public static let isStub = true

    private var secrets: [String: Set<String>] = [:]

    private func pause(_ seconds: Double) async {
        guard simulatesLatency else { return }
        try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
    }

    // MARK: - Discovery

    public func connectedServices() async throws -> [UADPManifest] {
        await pause(0.2)
        return Self.manifests
    }

    public func discover(origin: URL) async throws -> UADPManifest? {
        await pause(0.4)
        // A host that matches a fixture service speaks UADP; anything else does
        // not, which is the honest common case and the one prism exists for.
        return Self.manifests.first { $0.origin.host == origin.host }
    }

    // MARK: - Fetching

    public func fetch(service: String, action: String, params: [String: JSONValue]) async throws -> UADPResponse {
        await pause(0.5)
        if service == Self.failingService {
            throw AstralCoreError.transport("\(Self.failingService) did not answer in time")
        }
        guard let manifest = Self.manifests.first(where: { $0.service == service }) else {
            throw AstralCoreError.noManifest(URL(string: "https://\(service).example")!)
        }
        return UADPResponse(
            service: service,
            serviceLabel: manifest.label,
            action: action,
            objects: Self.objects(for: service),
            nextCursor: "stub-cursor-2",
            aiHints: ["summary": .string("Stub data. The shared core is not wired up yet.")]
        )
    }

    public func derive(from url: URL) async throws -> UADPResponse {
        await pause(0.8)
        return UADPResponse(
            service: url.host ?? "unknown",
            serviceLabel: url.host ?? "Unknown site",
            action: "derive",
            objects: (1...6).map { index in
                UADPObject(
                    uadpType: "uadp:article",
                    id: "derived-\(index)",
                    ts: Date().addingTimeInterval(Double(-index) * 3600),
                    label: "A heading prism pulled out of the page, long enough to wrap "
                        + "more than once in a narrow column (\(index))",
                    ext: [
                        "source": .string(url.absoluteString),
                        "confidence": .number(0.7),
                    ]
                )
            },
            aiHints: ["derivation": .string("Structure inferred from HTML; fields may be missing.")],
            derived: true
        )
    }

    // MARK: - Agent

    /// `nonisolated` because the protocol requirement is not `async`: it hands
    /// back a stream immediately and the work happens in a `Task`. Reading
    /// `simulatesLatency` from here is safe without an `await` because it is a
    /// `let` of a `Sendable` type, which an actor does not isolate.
    public nonisolated func runAgent(
        prompt: String,
        history: [ChatTurn]
    ) -> AsyncThrowingStream<AgentEvent, Error> {
        AsyncThrowingStream { continuation in
            Task { [self] in
                let simulates = simulatesLatency
                func step(_ seconds: Double) async {
                    guard simulates else { return }
                    try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                }

                continuation.yield(.planning("Reading your sentence"))
                await step(0.3)
                continuation.yield(.planning("Three services can answer this"))
                await step(0.3)

                // Two services answer and one fails, so both paths are on screen
                // in the same turn — which is exactly the arrangement the panel
                // layout has to get right.
                for service in ["timeline", "ledger", Self.failingService] {
                    continuation.yield(.calling(service: service, action: "list"))
                    await step(0.4)
                    do {
                        let response = try await fetch(service: service, action: "list", params: [:])
                        continuation.yield(.response(response))
                    } catch {
                        continuation.yield(.failed(
                            service: service,
                            message: (error as? AstralCoreError).map(Self.describe) ?? "\(error)"))
                    }
                }

                await step(0.2)
                continuation.yield(.text(
                    "This is stub data from StubCore. Two services answered and one timed out, "
                    + "which is deliberate: it keeps the error path visible while the shared core "
                    + "is still being built."))
                continuation.yield(.finished)
                continuation.finish()
            }
        }
    }

    private static func describe(_ error: AstralCoreError) -> String {
        switch error {
        case .notImplemented(let what): return "\(what) is not implemented yet"
        case .noManifest(let url): return "\(url.host ?? url.absoluteString) has no UADP manifest"
        case .unauthenticated(let service): return "\(service) needs you to sign in"
        case .transport(let message): return message
        case .decoding(let message): return "could not read the answer: \(message)"
        }
    }

    // MARK: - Secrets

    public func storeSecret(scope: String, key: String, value: String) async throws {
        secrets[scope, default: []].insert(key)
    }

    public func hasSecret(scope: String, key: String) async throws -> Bool {
        secrets[scope]?.contains(key) ?? false
    }

    public func deleteSecret(scope: String, key: String) async throws {
        secrets[scope]?.remove(key)
    }
}

// MARK: - Fixtures

public extension StubCore {
    /// The service that always fails, so the error path is never theoretical.
    static let failingService = "inbox"

    static let manifests: [UADPManifest] = [
        UADPManifest(
            service: "timeline",
            label: "Timeline",
            origin: URL(string: "https://timeline.uadp.example")!,
            actions: [
                UADPAction(name: "list", label: "Recent posts", description: "The latest posts, newest first."),
                UADPAction(name: "search", label: "Search posts", description: "Posts matching a query."),
            ],
            schemaTypes: ["uadp:post"],
            authenticated: true
        ),
        UADPManifest(
            service: "ledger",
            label: "Ledger",
            origin: URL(string: "https://ledger.uadp.example")!,
            actions: [
                UADPAction(name: "list", label: "Recent transactions", description: "Transactions, newest first."),
            ],
            schemaTypes: ["uadp:transaction", "uadp:account"],
            authenticated: true
        ),
        UADPManifest(
            service: failingService,
            label: "Inbox",
            origin: URL(string: "https://inbox.uadp.example")!,
            actions: [UADPAction(name: "list", label: "Unread", description: "Unread messages.")],
            schemaTypes: ["uadp:message"],
            authenticated: false
        ),
    ]

    /// Fixture objects, deliberately long-labelled: a short label never reveals
    /// that a 300pt column at `.accessibility5` wraps to eleven lines.
    static func objects(for service: String) -> [UADPObject] {
        let now = Date()
        switch service {
        case "timeline":
            return (1...12).map { index in
                UADPObject(
                    uadpType: "uadp:post",
                    id: "post-\(index)",
                    ts: now.addingTimeInterval(Double(-index) * 1800),
                    label: "A post long enough to wrap in a narrow column and to keep wrapping "
                        + "at an accessibility text size, which is the only way to find out whether "
                        + "the layout survives it (\(index))",
                    ext: [
                        "author": .string("someone-\(index)"),
                        "likes": .number(Double(index * 7)),
                        "reposted": .bool(index.isMultiple(of: 3)),
                    ]
                )
            }
        case "ledger":
            return (1...9).map { index in
                UADPObject(
                    uadpType: "uadp:transaction",
                    id: "txn-\(index)",
                    ts: now.addingTimeInterval(Double(-index) * 86_400),
                    label: "A merchant with an inconveniently long trading name, Ltd. (\(index))",
                    ext: [
                        "amount": .number(Double(index) * -12.5),
                        "currency": .string("GBP"),
                        "category": .string(index.isMultiple(of: 2) ? "groceries" : "transport"),
                    ]
                )
            }
        default:
            return (1...5).map { index in
                UADPObject(
                    uadpType: "uadp:message",
                    id: "msg-\(index)",
                    ts: now.addingTimeInterval(Double(-index) * 600),
                    label: "A subject line of the kind that fills a whole panel header (\(index))",
                    ext: ["from": .string("sender-\(index)@example.com")]
                )
            }
        }
    }

    /// One turn's worth of responses, for previews. Two panels, which is the
    /// arrangement the layout has the most to say about.
    static var previewResponses: [UADPResponse] {
        ["timeline", "ledger"].compactMap { service in
            guard let manifest = manifests.first(where: { $0.service == service }) else { return nil }
            return UADPResponse(
                service: service,
                serviceLabel: manifest.label,
                action: "list",
                objects: objects(for: service)
            )
        }
    }
}
