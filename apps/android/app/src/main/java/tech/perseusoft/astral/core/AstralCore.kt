package tech.perseusoft.astral.core

/**
 * Everything Android needs from the shared Rust core.
 *
 * Written as the interface *this app* requires, not as a mirror of the core's
 * API, because the core's API does not exist yet: UADP fetching, prism's
 * HTML->UADP derivation and the secret store are being built in `crates/` in
 * parallel with this module. The rule that keeps the two from blocking each
 * other is that nothing above this file knows how a call is served. Swapping
 * [StubAstralCore] for a real implementation over the generated bindings is one
 * new class and no UI change.
 *
 * Three deliberate shapes:
 *
 *  * **`suspend`, not callbacks and not blocking.** Every one of these crosses
 *    a JNI boundary into a Rust runtime and does I/O. Calling them on the main
 *    thread must be impossible by construction, not by convention.
 *  * **No `getSecret`.** `CLAUDE.md` makes the BYOK rule explicit: keys are
 *    write-only from the UI layer and never returned to it. An interface with a
 *    getter on it is an interface somebody eventually calls, so there is no
 *    getter to call. [hasSecret] answers the only question the UI legitimately
 *    has ("is a key configured for this provider?") and [useSecret] is how a
 *    request is signed without the key ever materialising in Kotlin.
 *  * **Errors as a sealed result, not exceptions.** A UADP fetch failing
 *    because a service is unreachable, because the token was rejected, and
 *    because prism could not derive anything from a page are three different
 *    things the UI shows differently, and `catch (e: Exception)` erases that
 *    distinction at exactly the moment it matters.
 */
interface AstralCore {

    /* ── UADP ──────────────────────────────────────────────────────────── */

    /**
     * Resolve `<origin>/.well-known/uadp.json`.
     *
     * Returns a manifest with `isDerived = true` when the origin publishes no
     * manifest and prism synthesised one from the page instead. Returns
     * [CoreResult.Failure] only when neither path produced anything.
     */
    suspend fun discover(origin: String): CoreResult<UadpManifest>

    /** Call one action on a service, with the signed token injected by the core. */
    suspend fun fetch(
        service: String,
        action: String,
        params: Map<String, String> = emptyMap(),
        cursor: String? = null,
    ): CoreResult<UadpResponse>

    /**
     * Derive UADP objects from a page that has never heard of UADP (prism).
     *
     * `html` is optional: when null the core fetches the URL itself, which is
     * the normal path. Passing it is for the case where Android already holds
     * the document.
     */
    suspend fun derive(url: String, html: String? = null): CoreResult<UadpResponse>

    /** Services the core already knows about, for the home surface. */
    suspend fun knownServices(): CoreResult<List<UadpManifest>>

    /* ── Secret store ──────────────────────────────────────────────────── */

    /**
     * Write a secret. One-way: there is no read.
     *
     * `scope` matches the desktop's `identity-broker::SecretStore` scopes —
     * `"byok"` for provider keys. On Android the backing store is expected to
     * be the Keystore-backed EncryptedSharedPreferences or StrongBox, chosen by
     * the core, not by this module.
     */
    suspend fun putSecret(scope: String, key: String, value: String): CoreResult<Unit>

    suspend fun hasSecret(scope: String, key: String): CoreResult<Boolean>

    suspend fun deleteSecret(scope: String, key: String): CoreResult<Unit>

    /** Which keys exist in a scope. Keys only — never values. */
    suspend fun secretKeys(scope: String): CoreResult<List<String>>

    /**
     * Perform an authenticated LLM completion using a stored BYOK key, without
     * the key crossing back into Kotlin.
     *
     * This is the method that makes "no `getSecret`" workable rather than merely
     * principled: the UI needs provider calls to be signed, and this is how it
     * asks for that without ever holding the material.
     */
    suspend fun useSecret(
        scope: String,
        key: String,
        request: SignedRequest,
    ): CoreResult<String>
}

/** A request the core will sign with a secret the caller cannot see. */
data class SignedRequest(
    val method: String,
    val url: String,
    val headers: Map<String, String> = emptyMap(),
    val body: String? = null,
)

/**
 * Success, or a named failure.
 *
 * Named because the UI reacts differently to each: [CoreFailure.Unreachable]
 * offers a retry, [CoreFailure.Unauthorized] sends the user to passkey setup,
 * [CoreFailure.NotUadp] offers prism derivation, and [CoreFailure.Internal] is
 * the only one that should ever be reported as "something went wrong".
 */
sealed interface CoreResult<out T> {
    data class Success<out T>(val value: T) : CoreResult<T>
    data class Failure(val cause: CoreFailure) : CoreResult<Nothing>

    fun getOrNull(): T? = (this as? Success)?.value
}

sealed interface CoreFailure {
    /** Network or DNS. Retryable. */
    data class Unreachable(val detail: String) : CoreFailure

    /** The service rejected the signed token. Needs re-authentication. */
    data class Unauthorized(val service: String) : CoreFailure

    /** No manifest and prism found nothing derivable. */
    data class NotUadp(val origin: String) : CoreFailure

    /** The service answered, but not with anything this version understands. */
    data class Malformed(val detail: String) : CoreFailure

    /** No secret configured for that scope/key. */
    data class NoSecret(val scope: String, val key: String) : CoreFailure

    /** Anything else, including a panic on the Rust side. */
    data class Internal(val detail: String) : CoreFailure
}
