package tech.perseusoft.astral.core

import kotlinx.coroutines.delay

/**
 * Fixture data standing in for the shared Rust core.
 *
 * Obvious on purpose. Every label it returns is plausible enough to lay out
 * against — real lengths, real-looking timestamps, a mix of short and long
 * titles so the panels are exercised rather than flattered — and every one is
 * tagged [FIXTURE_MARKER] in `ext`, so the UI can and does badge stubbed
 * content. A scaffold whose fake data is indistinguishable from real data is a
 * scaffold somebody demos by accident.
 *
 * It also sleeps. [LATENCY_MS] is not decoration: a stub that answers
 * synchronously makes every loading state in the app dead code, and the loading
 * states are most of what a user of an agent-driven browser actually looks at.
 */
class StubAstralCore(
    private val latencyMs: Long = LATENCY_MS,
) : AstralCore {

    private val secrets = mutableMapOf<Pair<String, String>, String>()

    override suspend fun discover(origin: String): CoreResult<UadpManifest> {
        delay(latencyMs)
        val known = FIXTURE_MANIFESTS.firstOrNull { origin.contains(it.service, ignoreCase = true) }
        if (known != null) return CoreResult.Success(known)
        // Anything unrecognised comes back as a prism-derived manifest, because
        // that is what the real core will do and the UI needs the `isDerived`
        // path to be the common one rather than the exotic one.
        return CoreResult.Success(
            UadpManifest(
                service = origin.substringAfter("//").substringBefore("/").ifBlank { "unknown" },
                origin = origin,
                displayName = origin.substringAfter("//").substringBefore("/"),
                categories = listOf("web"),
                actions = listOf(
                    UadpAction("read", "Derive the page's main content", listOf("uadp:article")),
                ),
                isDerived = true,
            ),
        )
    }

    override suspend fun fetch(
        service: String,
        action: String,
        params: Map<String, String>,
        cursor: String?,
    ): CoreResult<UadpResponse> {
        delay(latencyMs)
        val objects = FIXTURE_OBJECTS[service]
            ?: return CoreResult.Failure(CoreFailure.NotUadp(service))
        return CoreResult.Success(
            UadpResponse(service = service, action = action, objects = objects, nextCursor = null),
        )
    }

    override suspend fun derive(url: String, html: String?): CoreResult<UadpResponse> {
        delay(latencyMs)
        return CoreResult.Success(
            UadpResponse(
                service = "prism",
                action = "derive",
                objects = listOf(
                    fixture(
                        "uadp:article",
                        "derived-1",
                        "Derived from $url — prism found one article body, two headings and a byline",
                        mapOf("source_url" to url, "confidence" to "0.72"),
                    ),
                ),
            ),
        )
    }

    override suspend fun knownServices(): CoreResult<List<UadpManifest>> {
        delay(latencyMs)
        return CoreResult.Success(FIXTURE_MANIFESTS)
    }

    override suspend fun putSecret(scope: String, key: String, value: String): CoreResult<Unit> {
        // In-memory, and gone when the process dies. That is the correct stub:
        // persisting a BYOK key in plaintext to make a scaffold feel finished is
        // the exact mistake the real core exists to prevent.
        secrets[scope to key] = value
        return CoreResult.Success(Unit)
    }

    override suspend fun hasSecret(scope: String, key: String): CoreResult<Boolean> =
        CoreResult.Success(secrets.containsKey(scope to key))

    override suspend fun deleteSecret(scope: String, key: String): CoreResult<Unit> {
        secrets.remove(scope to key)
        return CoreResult.Success(Unit)
    }

    override suspend fun secretKeys(scope: String): CoreResult<List<String>> =
        CoreResult.Success(secrets.keys.filter { it.first == scope }.map { it.second })

    override suspend fun useSecret(
        scope: String,
        key: String,
        request: SignedRequest,
    ): CoreResult<String> {
        delay(latencyMs)
        if (!secrets.containsKey(scope to key)) {
            return CoreResult.Failure(CoreFailure.NoSecret(scope, key))
        }
        return CoreResult.Success(
            "[fixture] ${request.method} ${request.url} would have been signed with $scope/$key",
        )
    }

    companion object {
        const val LATENCY_MS = 420L

        /** Present in `ext` on every object this stub invents. */
        const val FIXTURE_MARKER = "astral_fixture"

        private fun fixture(
            type: String,
            id: String,
            label: String,
            ext: Map<String, String> = emptyMap(),
        ) = UadpObject(
            uadpType = type,
            id = id,
            ts = "2026-10-08T09:${(id.hashCode().mod(60)).toString().padStart(2, '0')}:00Z",
            label = label,
            ext = ext + (FIXTURE_MARKER to "true"),
        )

        val FIXTURE_MANIFESTS = listOf(
            UadpManifest(
                service = "ledger",
                origin = "https://ledger.example",
                displayName = "Ledger",
                categories = listOf("finance"),
                actions = listOf(
                    UadpAction("recent", "Recent transactions", listOf("uadp:transaction")),
                    UadpAction("balance", "Current balances", listOf("uadp:account")),
                ),
            ),
            UadpManifest(
                service = "timeline",
                origin = "https://timeline.example",
                displayName = "Timeline",
                categories = listOf("social"),
                actions = listOf(
                    UadpAction("feed", "Posts from people you follow", listOf("uadp:post")),
                ),
            ),
            UadpManifest(
                service = "inbox",
                origin = "https://inbox.example",
                displayName = "Inbox",
                categories = listOf("messaging"),
                actions = listOf(
                    UadpAction("unread", "Unread threads", listOf("uadp:message")),
                ),
            ),
        )

        val FIXTURE_OBJECTS: Map<String, List<UadpObject>> = mapOf(
            "ledger" to listOf(
                fixture("uadp:transaction", "tx-1", "Pago tarjeta — Mercadona", mapOf("amount" to "-42.17", "currency" to "EUR")),
                fixture("uadp:transaction", "tx-2", "Transferencia recibida — nómina octubre", mapOf("amount" to "2140.00", "currency" to "EUR")),
                fixture("uadp:transaction", "tx-3", "Suscripción — dominio perseusoft.tech renovación anual", mapOf("amount" to "-12.99", "currency" to "EUR")),
                fixture("uadp:account", "acc-1", "Cuenta corriente", mapOf("balance" to "4812.63", "currency" to "EUR")),
            ),
            "timeline" to listOf(
                fixture("uadp:post", "p-1", "A long post title that exists specifically to make sure a narrow panel wraps the way the layout expects it to"),
                fixture("uadp:post", "p-2", "Short one"),
                fixture("uadp:post", "p-3", "Three panels, one sentence — the demo that the panel layout arithmetic was written for"),
            ),
            "inbox" to listOf(
                fixture("uadp:message", "m-1", "Re: gateway rotation — the JWT_SECRET needs mirroring", mapOf("from" to "ops@perseusoft.tech", "unread" to "true")),
                fixture("uadp:message", "m-2", "Fold review hardware arrived", mapOf("from" to "hw@perseusoft.tech", "unread" to "true")),
            ),
            "prism" to emptyList(),
        )
    }
}
