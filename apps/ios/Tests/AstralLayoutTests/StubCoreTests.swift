import XCTest
import AstralContracts

/// The stub is what every view currently renders, so its shape is worth
/// asserting: when the real core lands, these are the behaviours it has to
/// reproduce, and a failure here means a view was built against a shape the
/// core will not deliver.
final class StubCoreTests: XCTestCase {

    func testOneServiceAlwaysFailsSoTheErrorPathIsNeverTheoretical() async {
        let core = StubCore(simulatesLatency: false)
        do {
            _ = try await core.fetch(service: StubCore.failingService, action: "list", params: [:])
            XCTFail("\(StubCore.failingService) is supposed to fail")
        } catch {
            XCTAssertEqual(error as? AstralCoreError, .transport("inbox did not answer in time"))
        }
    }

    /// One turn produces two answers and one failure, which is the arrangement
    /// the panel canvas has the most to get right.
    func testATurnProducesTwoResponsesAndOneFailure() async throws {
        let core = StubCore(simulatesLatency: false)
        var responses = 0
        var failures = 0
        var finished = false
        for try await event in core.runAgent(prompt: "what did I miss", history: []) {
            switch event {
            case .response: responses += 1
            case .failed: failures += 1
            case .finished: finished = true
            default: break
            }
        }
        XCTAssertEqual(responses, 2)
        XCTAssertEqual(failures, 1)
        XCTAssertTrue(finished)
    }

    /// Fixture labels are long on purpose: a short label never reveals that a
    /// 300pt column wraps to eleven lines at an accessibility text size.
    func testFixtureLabelsAreLongEnoughToWrap() {
        for service in ["timeline", "ledger"] {
            for object in StubCore.objects(for: service) {
                XCTAssertGreaterThan(
                    object.label.count, 40,
                    "\(service) fixture labels must be long enough to exercise wrapping")
            }
        }
    }

    /// Secrets are write-only: the protocol deliberately has no `readSecret`, so
    /// a key the user supplies can never come back into Swift.
    func testSecretsAreWriteOnly() async throws {
        let core = StubCore(simulatesLatency: false)
        // Awaited into locals rather than inlined: `XCTAssert*` takes an
        // autoclosure, which cannot be `async`, and inlining it is a compile
        // error rather than a silently skipped assertion.
        let beforeStoring = try await core.hasSecret(scope: "byok", key: "groq")
        XCTAssertFalse(beforeStoring)

        try await core.storeSecret(scope: "byok", key: "groq", value: "sk-test")
        let afterStoring = try await core.hasSecret(scope: "byok", key: "groq")
        XCTAssertTrue(afterStoring)

        try await core.deleteSecret(scope: "byok", key: "groq")
        let afterDeleting = try await core.hasSecret(scope: "byok", key: "groq")
        XCTAssertFalse(afterDeleting)
    }

    /// A site with no manifest is `nil`, not an error — it is the common case and
    /// the one prism exists for.
    func testAnOriginWithNoManifestIsNotAnError() async throws {
        let core = StubCore(simulatesLatency: false)
        let manifest = try await core.discover(origin: URL(string: "https://example.com")!)
        XCTAssertNil(manifest)
    }

    func testDerivedResponsesAreMarkedDerived() async throws {
        let core = StubCore(simulatesLatency: false)
        let response = try await core.derive(from: URL(string: "https://example.com/article")!)
        XCTAssertTrue(response.derived)
    }
}
