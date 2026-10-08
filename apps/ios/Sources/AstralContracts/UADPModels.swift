import Foundation

/// A JSON value, for the `ext.*` namespace and for action parameters.
///
/// UADP guarantees a handful of base fields and lets every service hang whatever
/// else it has in `ext`, so the Swift side needs a value type that can hold
/// arbitrary JSON without a generated struct per service. `ai_hints` arrive the
/// same way.
public enum JSONValue: Sendable, Hashable, Codable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null; return }
        if let v = try? c.decode(Bool.self) { self = .bool(v); return }
        if let v = try? c.decode(Double.self) { self = .number(v); return }
        if let v = try? c.decode(String.self) { self = .string(v); return }
        if let v = try? c.decode([JSONValue].self) { self = .array(v); return }
        if let v = try? c.decode([String: JSONValue].self) { self = .object(v); return }
        throw DecodingError.dataCorruptedError(in: c, debugDescription: "unrepresentable JSON")
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }

    /// A display string, for a renderer that has no specific component for a
    /// field — graceful degradation, which UADP requires.
    public var displayText: String? {
        switch self {
        case .string(let s): return s
        case .number(let n): return n == n.rounded() ? String(Int(n)) : String(n)
        case .bool(let b): return b ? "yes" : "no"
        case .null, .array, .object: return nil
        }
    }
}

/// One object from a UADP service.
///
/// The base fields are the ones UADP guarantees on every object regardless of
/// type, which is what lets the renderer draw *something* for a schema it has
/// never seen: a label, a timestamp, and whatever in `ext` can be shown as text.
public struct UADPObject: Sendable, Hashable, Identifiable, Codable {
    /// The canonical schema type, e.g. `uadp:post`, `uadp:transaction`.
    public let uadpType: String
    public let id: String
    /// When the object is from, as the service reports it.
    public let ts: Date
    /// A human-readable one-liner. Guaranteed, and the renderer's fallback.
    public let label: String
    /// Service extensions.
    public let ext: [String: JSONValue]

    public init(uadpType: String, id: String, ts: Date, label: String, ext: [String: JSONValue] = [:]) {
        self.uadpType = uadpType
        self.id = id
        self.ts = ts
        self.label = label
        self.ext = ext
    }

    enum CodingKeys: String, CodingKey {
        case uadpType = "uadp_type"
        case id, ts, label, ext
    }

    /// The `ext` entries that can be shown as a label/value row, in a stable
    /// order — so a schema the app does not know still renders usefully instead
    /// of rendering empty.
    public var displayableExtensions: [(key: String, value: String)] {
        ext.keys.sorted().compactMap { key in
            guard let text = ext[key]?.displayText else { return nil }
            return (key, text)
        }
    }
}

/// What one service answered with.
public struct UADPResponse: Sendable, Hashable, Identifiable, Codable {
    public var id: String { "\(service).\(action)" }
    /// The service that answered, e.g. `twitter`, `monzo`.
    public let service: String
    /// A display name for the service, from its manifest.
    public let serviceLabel: String
    /// The action that was called, e.g. `list_timeline`.
    public let action: String
    public let objects: [UADPObject]
    /// A cursor for the next page, when the service paginates.
    public let nextCursor: String?
    /// `ai_hints` the service attached, verbatim.
    public let aiHints: [String: JSONValue]
    /// True when this came from a scraping adapter or from prism rather than
    /// from a real UADP endpoint. The UI says so, because a derived answer is
    /// less trustworthy than a declared one and the user should know which they
    /// are looking at.
    public let derived: Bool

    public init(
        service: String, serviceLabel: String, action: String, objects: [UADPObject],
        nextCursor: String? = nil, aiHints: [String: JSONValue] = [:], derived: Bool = false
    ) {
        self.service = service
        self.serviceLabel = serviceLabel
        self.action = action
        self.objects = objects
        self.nextCursor = nextCursor
        self.aiHints = aiHints
        self.derived = derived
    }

    enum CodingKeys: String, CodingKey {
        case service, action, objects, derived
        case serviceLabel = "service_label"
        case nextCursor = "next_cursor"
        case aiHints = "ai_hints"
    }
}

/// A service's `/.well-known/uadp.json`, reduced to what the UI needs.
public struct UADPManifest: Sendable, Hashable, Identifiable, Codable {
    public var id: String { service }
    public let service: String
    public let label: String
    public let origin: URL
    /// Actions this service declares.
    public let actions: [UADPAction]
    /// Schema types this service can return.
    public let schemaTypes: [String]
    /// Whether the user has a credential for this service.
    public let authenticated: Bool

    public init(
        service: String, label: String, origin: URL, actions: [UADPAction],
        schemaTypes: [String], authenticated: Bool
    ) {
        self.service = service
        self.label = label
        self.origin = origin
        self.actions = actions
        self.schemaTypes = schemaTypes
        self.authenticated = authenticated
    }

    enum CodingKeys: String, CodingKey {
        case service, label, origin, actions, authenticated
        case schemaTypes = "schema_types"
    }
}

public struct UADPAction: Sendable, Hashable, Identifiable, Codable {
    public var id: String { name }
    public let name: String
    public let label: String
    public let description: String

    public init(name: String, label: String, description: String) {
        self.name = name
        self.label = label
        self.description = description
    }
}

/// One turn of the conversation.
public struct ChatTurn: Sendable, Hashable, Identifiable {
    public enum Role: String, Sendable, Hashable { case user, assistant }
    public let id: UUID
    public let role: Role
    public let text: String
    public let ts: Date

    public init(id: UUID = UUID(), role: Role, text: String, ts: Date = Date()) {
        self.id = id
        self.role = role
        self.text = text
        self.ts = ts
    }
}

/// What the agent emits while it works.
///
/// Astral's design principles require the planning steps to be visible, so this
/// is a stream of steps and not a single answer at the end.
public enum AgentEvent: Sendable, Hashable {
    /// A line of the agent's plan, for the user to read as it happens.
    case planning(String)
    /// The agent decided to call a UADP action.
    case calling(service: String, action: String)
    /// A service answered. Each one becomes a panel.
    case response(UADPResponse)
    /// Prose for the chat transcript, streamed.
    case text(String)
    /// The turn is over.
    case finished
    /// Something failed. Carried rather than thrown so one failing service does
    /// not lose the answers that succeeded.
    case failed(service: String?, message: String)
}

/// Why a core call failed.
public enum AstralCoreError: Error, Sendable, Equatable {
    case notImplemented(String)
    case noManifest(URL)
    case unauthenticated(service: String)
    case transport(String)
    case decoding(String)
}
