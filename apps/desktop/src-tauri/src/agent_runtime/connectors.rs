//! The connector catalog — what the Conectores menu reads for the UADP family.
//!
//! ## Why this is a type and not another `serde_json::json!` block
//!
//! `uadp_list_services` already hands the frontend a hand-built object per
//! service, and it is the wrong shape for a menu: it reports `endpoints` as a
//! *count*, so nothing downstream can tell which of a service's endpoints
//! wants a signed request, and it cannot say whether discovery reached anything
//! at all. A menu whose entire purpose is "open this connector and let me sign
//! in" needs both facts. Writing them as a struct rather than as more
//! `json!` means the field names are checked by the compiler and appear in one
//! place, which is what a parallel TypeScript consumer needs in order to be
//! reconciled by reading rather than by running.
//!
//! The registry entry behind each of these stays private to [`mind`]: it
//! carries search configuration, keyword lists, `ai_hints`, featured items and
//! the rest of a manifest, none of which a connector menu has any use for.
//! This is the projection of it that crosses IPC, and the mapping lives in
//! `mind` because that is where the private type is.
//!
//! [`mind`]: super::mind
//!
//! ## camelCase, deliberately, against the grain of this crate
//!
//! Every other command in this app serialises snake_case — `pip.rs`,
//! `commands/update.rs`, `prism::video::ProviderInfo` — so the choice is worth
//! one paragraph rather than being left to be discovered.
//!
//! This contract was committed to a TypeScript consumer key by key
//! (`discoveredAt`, `baseUrl`, `needsAuth`, `authKind`, `supportsSearch`,
//! `authRequired`) and is being built against in parallel. Of the two ways to
//! be consistent — with the neighbours' casing or with the agreed keys — only
//! one of them fails loudly: a renamed key is `undefined` at the first field
//! access, in a menu, at runtime. So the agreed keys win, the deviation is
//! written down here, and `rename_all` is declared on every struct in this file
//! so that a field added later cannot quietly arrive in the other convention.

/// Every connector in the UADP family, and what discovery actually managed to
/// learn about them.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorCatalog {
    /// The services, in a stable display order (by name, then id).
    ///
    /// Ordered here rather than in the menu because the registry behind it is a
    /// `HashMap`: its iteration order differs per process, so an unsorted list
    /// would reshuffle a menu on every launch for no reason the user could see.
    pub services: Vec<ConnectorService>,
    /// Unix seconds at which Astral last confirmed a manifest — the stamp
    /// `uadp_registry.json` carries, which is the same round that wrote these
    /// entries.
    ///
    /// `None` means no round has confirmed anything yet this run and no cache
    /// supplied a stamp. It is the age of what is on screen, so a UI can say
    /// "as of 10 minutes ago" when [`Self::reached`] is false instead of
    /// presenting a fortnight-old catalog as current.
    pub discovered_at: Option<u64>,
    /// Whether a discovery round has reached a UADP service this run.
    ///
    /// **The field this contract exists for.** An empty catalog and a healthy
    /// one with nothing in it are not the same statement, and this module's
    /// neighbour already paid for conflating two states that shared a
    /// representation: a user whose network had eaten every manifest probe got
    /// a cheerful chat reply rather than being told Astral had reached nothing
    /// (see `mind::TurnRoute`). So the two readings are separated here, before
    /// the frontend has a chance to guess:
    ///
    /// - `reached: false` — discovery ran and no service answered. Whatever is
    ///   in `services` came out of the on-disk cache and is as old as
    ///   [`Self::discovered_at`] says; an empty `services` with this flag means
    ///   Astral knows of nothing at all, which is a network sentence and not a
    ///   claim about the user.
    /// - `reached: true` with an empty `services` — a host answered and
    ///   publishes no service. That is a statement about the deployment, and
    ///   the only honest thing to show is "this host publishes nothing".
    ///
    /// Measured by what the probes returned, never by `services.len()`, for the
    /// reason `mind::DiscoveryState::settled` states: a non-empty registry can
    /// come from the cache alone, and reading success off the registry size
    /// would report a cold start that never touched the network as a success.
    pub reached: bool,
}

/// One UADP service, as a connector the user can be sent to sign in to.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorService {
    /// The id the registry keys it by: `nova`, `astral`, `astral-perseusoft-tech`.
    /// Addressable — it is the id every other UADP command takes.
    pub id: String,
    /// The manifest's own name for the service.
    pub name: String,
    /// Where the service lives. The menu needs it to open the connector, and it
    /// is also the one field that distinguishes two deployments of one service.
    pub base_url: String,
    /// The manifest's category, e.g. `uadp:reading_social`, verbatim.
    pub category: String,
    /// The manifest's `provider` block, exactly as published — `{ name, domain }`,
    /// a bare hostname string, or `null` when the manifest published nothing.
    ///
    /// Never invented and never derived from the base URL: `null` means
    /// "unidentified source", which is a thing the UI is entitled to say and a
    /// thing a guessed value would make it unable to say. See
    /// `mind::UadpServiceEntry::publisher` for why that refusal has teeth.
    pub publisher: Option<serde_json::Value>,
    /// Whether this is one of Astral's own reference services or a domain
    /// discovered in the wild.
    pub source: ConnectorSource,
    /// Whether any endpoint of this service declares `auth_required`.
    ///
    /// The question the menu is built around: a connector with nothing to sign
    /// in to should not offer a sign-in. Derived from the endpoints rather than
    /// from the `auth` block because the two answer different questions — the
    /// block says *how* a service authenticates, the endpoints say whether any
    /// of its data is behind it. A read-only public service can perfectly well
    /// declare an auth type it uses for nothing this client would call.
    pub needs_auth: bool,
    /// The auth *type* from the manifest's top-level `auth` block, when it
    /// declares one this client knows: `webauthn`, `oauth2`, `api_key`,
    /// `national_eid` or `none`.
    ///
    /// It decides where the user is sent, which is why it travels separately
    /// from [`Self::needs_auth`]: "this service needs a passkey" and "this
    /// service needs an API key" are different destinations, and offering the
    /// wrong one is worse than offering neither.
    ///
    /// `None` means the manifest declared nothing — or declared a word this
    /// client does not know, which is the same answer (see
    /// `mind::AstralMind::manifest_auth_kind`). Not read as "no auth needed":
    /// `authKind: null` with `needsAuth: true` is a real and common state, and
    /// the only honest rendering of it is a sign-in the user starts by opening
    /// the service.
    pub auth_kind: Option<String>,
    /// Whether Demo Mode has to be on for Astral to route to this service.
    ///
    /// **The one field here that was not in the agreed contract**, added because
    /// without it the menu can list a connector the router will then refuse to
    /// use, and the user is given two contradictory statements about the same
    /// service. `uadp_list_services` already answers this question as
    /// `demo_only` for the Settings list, for the reason written there: whether a
    /// service carries demonstration data depends on each manifest's own
    /// `quality.data_fidelity` declaration, so this side is the only side that
    /// can answer it and a list of ids in TypeScript would be the copy that
    /// drifts.
    ///
    /// Additive, so a consumer written against the agreed shape ignores it.
    /// `true` is not "broken" — it is "this connector demonstrates Astral", and
    /// a real sign-in is exactly what it does not have: the reference services'
    /// own `/auth/register` hands out a shared secret their JSON calls a
    /// "passkey" (see `mind::UadpAuth`), which is a dev convenience and not a
    /// credential a user should be invited to create.
    pub demo_only: bool,
    /// The service's endpoints, in the order the manifest declares them.
    pub endpoints: Vec<ConnectorEndpoint>,
}

/// Whether a connector is one of Astral's own reference services.
///
/// A type of its own rather than a reuse of `mind::ServiceSource`, which
/// serialises as `"Cosmos"`/`"External"` — capitalised, because it has no
/// `rename_all` and `uadp_list_services` has been emitting it that way for as
/// long as it has existed. Changing that enum's wire form to fit this contract
/// would silently rewrite the output of a command that is already shipped and
/// already read. Two words of mapping is the cheaper half of that trade.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectorSource {
    /// One of Astral's own reference services, served under `UADP_BASE_URL`.
    Cosmos,
    /// A domain that publishes a UADP manifest — discovered at startup or
    /// registered by the user.
    External,
}

/// One endpoint of a connector.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorEndpoint {
    /// The declared path, already validated as one that lands on this service.
    pub path: String,
    /// The HTTP method, as declared. `GET` when the manifest omitted it.
    pub method: String,
    /// The manifest's own description. Empty when it published none — the UI
    /// shows the path in that case rather than inventing a sentence.
    pub description: String,
    /// Whether this endpoint takes a search query.
    pub supports_search: bool,
    /// Whether the manifest declares this endpoint as requiring auth.
    ///
    /// Per-endpoint rather than per-service because that is how UADP declares it
    /// and because the distinction is the useful one: Nova's twelve endpoints
    /// include ten public reads and two writes that need a token, and a menu
    /// that said "Nova requires sign-in" full stop would be telling the user
    /// they cannot read a public feed.
    pub auth_required: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a_catalog() -> ConnectorCatalog {
        ConnectorCatalog {
            services: vec![ConnectorService {
                id: "nova".into(),
                name: "Nova".into(),
                base_url: "https://uadp.perseusoft.tech/nova".into(),
                category: "uadp:reading_social".into(),
                publisher: None,
                source: ConnectorSource::Cosmos,
                needs_auth: true,
                auth_kind: None,
                demo_only: true,
                endpoints: vec![ConnectorEndpoint {
                    path: "/uadp/v1/post/create".into(),
                    method: "POST".into(),
                    description: "Create a new post".into(),
                    supports_search: false,
                    auth_required: true,
                }],
            }],
            discovered_at: Some(1_760_000_000),
            reached: true,
        }
    }

    /// The keys, by name, because the keys *are* the contract.
    ///
    /// A TypeScript consumer is being written against this payload in parallel,
    /// and the whole class of failure this guards is silent on the Rust side: a
    /// field renamed, a `rename_all` dropped from one struct, a new field added
    /// in the crate's prevailing snake_case — all compile, all ship, and all
    /// arrive in the menu as `undefined`. Spelled out rather than asserted with
    /// a round-trip, since a round-trip through our own `Deserialize` passes
    /// whatever casing both halves happen to agree on.
    #[test]
    fn every_key_crosses_ipc_in_the_shape_the_frontend_was_promised() {
        let wire = serde_json::to_value(a_catalog()).expect("the catalog serializes");

        let catalog = wire.as_object().expect("an object");
        let mut keys: Vec<&str> = catalog.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["discoveredAt", "reached", "services"]);

        let service = wire["services"][0].as_object().expect("a service object");
        let mut keys: Vec<&str> = service.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "authKind", "baseUrl", "category", "demoOnly", "endpoints", "id", "name",
                "needsAuth", "publisher", "source",
            ]
        );

        let endpoint = wire["services"][0]["endpoints"][0]
            .as_object()
            .expect("an endpoint object");
        let mut keys: Vec<&str> = endpoint.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            ["authRequired", "description", "method", "path", "supportsSearch"]
        );
    }

    /// `source` is a lowercase word, not the capitalised variant name
    /// `mind::ServiceSource` has been putting on the wire. That is the entire
    /// reason this enum exists rather than reusing that one.
    #[test]
    fn the_source_is_the_lowercase_word_the_contract_names() {
        assert_eq!(
            serde_json::to_value(ConnectorSource::Cosmos).expect("serializes"),
            serde_json::json!("cosmos")
        );
        assert_eq!(
            serde_json::to_value(ConnectorSource::External).expect("serializes"),
            serde_json::json!("external")
        );
    }

    /// Both nullable fields arrive as `null` rather than as an absent key.
    ///
    /// No `skip_serializing_if` anywhere in this file, deliberately: the
    /// contract says `publisher: unknown | null` and `discoveredAt: number |
    /// null`, and `'publisher' in service` is a distinction a consumer should
    /// not have to think about. The one place where absent-vs-null carries
    /// meaning is `mind`'s panel payload, and it says so there.
    #[test]
    fn nothing_published_arrives_as_null_not_as_a_missing_key() {
        let mut catalog = a_catalog();
        catalog.discovered_at = None;
        catalog.services[0].publisher = None;
        catalog.services[0].auth_kind = None;

        let wire = serde_json::to_value(catalog).expect("serializes");
        assert!(wire["discoveredAt"].is_null());
        assert!(wire["services"][0]["publisher"].is_null());
        assert!(wire["services"][0]["authKind"].is_null());
        // `is_null()` is true for an absent key as well, so the keys are also
        // asserted to be *there* — which is the half a consumer writing
        // `'publisher' in service` would depend on.
        assert!(
            wire.as_object().expect("an object").contains_key("discoveredAt"),
            "discoveredAt must be present and null, not absent"
        );
        let service = wire["services"][0].as_object().expect("a service object");
        assert!(service.contains_key("publisher") && service.contains_key("authKind"));
    }
}
