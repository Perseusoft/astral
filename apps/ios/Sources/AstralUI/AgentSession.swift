import Foundation
import Observation
import AstralContracts

/// One panel's worth of failure, kept rather than thrown.
///
/// A turn can ask three services and have one fail. Throwing would lose the two
/// that answered, so failures become panels of their own.
public struct PanelFailure: Sendable, Hashable, Identifiable {
    public let id = UUID()
    public let service: String?
    public let message: String

    public init(service: String?, message: String) {
        self.service = service
        self.message = message
    }
}

/// The state of the conversation, and the only thing that talks to the core.
///
/// `@Observable` rather than `ObservableObject`: iOS 17 is the floor, and
/// `@Observable` only invalidates the views that actually read a changed
/// property — which matters here because the agent streams and a transcript that
/// redrew the whole canvas on every token would drop frames on a phone.
@Observable
@MainActor
public final class AgentSession {
    public private(set) var turns: [ChatTurn] = []
    public private(set) var planSteps: [String] = []
    public private(set) var responses: [UADPResponse] = []
    public private(set) var failures: [PanelFailure] = []
    public private(set) var services: [UADPManifest] = []
    public private(set) var isWorking = false

    /// Services the agent has said it is about to call but which have not
    /// answered yet.
    ///
    /// This exists so the canvas can plan for the panels that are *coming*, the
    /// way the desktop's `planArrival` is told a count before the panels are
    /// created. Sizing three panels as they arrive one at a time would reflow the
    /// canvas twice; sizing for three up front does not. Over-counting costs a
    /// slightly narrower panel, which is the cheaper mistake.
    public private(set) var pendingServices: [String] = []

    /// How many panels the canvas should lay out for.
    public var expectedPanelCount: Int {
        max(1, responses.count + failures.count + pendingServices.count)
    }

    private let core: any AstralCore
    private var task: Task<Void, Never>?

    public init(core: any AstralCore) {
        self.core = core
    }

    public func loadServices() async {
        do { services = try await core.connectedServices() } catch { services = [] }
    }

    public func send(_ prompt: String) {
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        task?.cancel()
        turns.append(ChatTurn(role: .user, text: trimmed))
        planSteps = []
        responses = []
        failures = []
        pendingServices = []
        isWorking = true

        task = Task { [core] in
            do {
                for try await event in core.runAgent(prompt: trimmed, history: turns) {
                    if Task.isCancelled { break }
                    apply(event)
                }
            } catch {
                failures.append(PanelFailure(service: nil, message: "\(error)"))
            }
            isWorking = false
            pendingServices = []
        }
    }

    public func cancel() {
        task?.cancel()
        isWorking = false
        pendingServices = []
    }

    private func apply(_ event: AgentEvent) {
        switch event {
        case .planning(let line):
            planSteps.append(line)
        case .calling(let service, _):
            pendingServices.append(service)
        case .response(let response):
            pendingServices.removeAll { $0 == response.service }
            responses.append(response)
        case .text(let text):
            turns.append(ChatTurn(role: .assistant, text: text))
        case .failed(let service, let message):
            if let service { pendingServices.removeAll { $0 == service } }
            failures.append(PanelFailure(service: service, message: message))
        case .finished:
            isWorking = false
            pendingServices = []
        }
    }

    /// A session already holding two answers, for previews.
    public static func preview() -> AgentSession {
        let session = AgentSession(core: StubCore(simulatesLatency: false))
        session.services = StubCore.manifests
        session.responses = StubCore.previewResponses
        session.planSteps = ["Reading your sentence", "Two services can answer this"]
        session.turns = [
            ChatTurn(role: .user, text: "what did I spend this week, and what did I miss"),
            ChatTurn(role: .assistant, text: "Two services answered. This is stub data."),
        ]
        return session
    }
}
