package tech.perseusoft.astral.core

/**
 * UADP as this app needs it.
 *
 * These are *not* the shared core's types — the shared core does not exist yet
 * and its generated Kotlin bindings will carry their own. They are the shape the
 * Android UI reads, defined here so that when the bindings land the only change
 * is a mapping layer inside one implementation of [AstralCore]. If UI code
 * referenced generated types directly, every regeneration of the bindings would
 * be a UI refactor.
 *
 * Deliberately flat and deliberately stringly-typed in `ext`. `docs/UADP_Flexibility.md`
 * makes `ext.*` an open namespace — a service may put anything there and the
 * renderer degrades gracefully — so modelling it as anything but an open map
 * would be modelling a guarantee the protocol does not make.
 */
data class UadpObject(
    /** The canonical schema type, e.g. `uadp:post`, `uadp:transaction`. */
    val uadpType: String,
    val id: String,
    /** ISO-8601. Kept as a string because the protocol's guarantee is the string. */
    val ts: String,
    /** The one human-readable line every UADP object is required to carry. */
    val label: String,
    /** Service extensions. Open by protocol design; see `docs/UADP_Flexibility.md`. */
    val ext: Map<String, String> = emptyMap(),
    /** Hints the agent layer may use. Never required for rendering. */
    val aiHints: Map<String, String> = emptyMap(),
)

data class UadpResponse(
    val service: String,
    val action: String,
    val objects: List<UadpObject>,
    /** Opaque pagination cursor, null when the page is the last one. */
    val nextCursor: String? = null,
)

/**
 * A service Astral can talk to, as `/.well-known/uadp.json` describes it.
 *
 * `isDerived` is the honest flag: true when this manifest was synthesised by
 * prism from HTML rather than published by the service. A derived manifest's
 * actions are guesses and the UI says so, because presenting a scraped service
 * as a first-class UADP one is how a user comes to trust data that should be
 * treated as provisional.
 */
data class UadpManifest(
    val service: String,
    val origin: String,
    val displayName: String,
    val categories: List<String>,
    val actions: List<UadpAction>,
    val isDerived: Boolean = false,
)

data class UadpAction(
    val name: String,
    val description: String,
    val returns: List<String>,
    val params: List<String> = emptyList(),
)
