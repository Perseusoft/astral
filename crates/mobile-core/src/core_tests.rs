//! What the apps call, asserted on the requests it makes and the answers it
//! gives back.

#![allow(clippy::float_cmp)]

use futures::executor::block_on;

use super::*;
use crate::testing::{header_of, MemoryVault, ScriptedTransport};
use crate::transport::{HttpHeader, HttpResponse};

const MANIFEST: &str = r#"{
  "service_name": "Test Service",
  "domain": "svc.example",
  "uadp_version": "1.0",
  "native_uadp": true,
  "base_url": "https://svc.example/uadp/v1",
  "actions": [
    {"name":"get_feed","endpoint":"/feed","method":"POST","scopes":["read:feed"],
     "description":"The user's feed, newest first."}
  ],
  "languages": {"default":"en","content":["en","es-ES"],"negotiation":"accept_language"}
}"#;

const FEED: &str = r#"{"uadp_type":"uadp:post","items":[
  {"uadp_type":"uadp:post","id":"1","ts":1,"label":"One","ext":{}},
  {"uadp_type":"uadp:post","id":"2","ts":2,"label":"Two","ext":{}}
],"next_cursor":"c2","lang":"en"}"#;

fn core(
    script: Vec<Result<HttpResponse, CoreError>>,
    vault: MemoryVault,
    language: Option<&str>,
) -> (Arc<AstralCore>, Arc<ScriptedTransport>) {
    let transport = Arc::new(ScriptedTransport::new(script));
    let core = AstralCore::new(
        transport.clone(),
        Arc::new(vault),
        language.map(str::to_string),
    );
    (core, transport)
}

/* ── Manifests ───────────────────────────────────────────────────────────── */

#[test]
fn a_services_manifest_comes_back_as_the_agent_needs_it() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok(MANIFEST)],
        MemoryVault::default(),
        None,
    );
    let info = block_on(core.service_info("svc.example".to_string())).expect("reads");

    assert_eq!(info.service_name, "Test Service");
    assert!(info.native_uadp);
    assert_eq!(info.actions.len(), 1);
    assert_eq!(info.actions[0].name, "get_feed");
    assert_eq!(info.actions[0].scopes, ["read:feed"]);
    assert_eq!(
        info.actions[0].description.as_deref(),
        Some("The user's feed, newest first."),
        "the action description is the agent's tool description and crosses verbatim"
    );
    assert_eq!(info.content_languages, ["en", "es-ES"]);
    assert_eq!(info.default_language.as_deref(), Some("en"));

    assert_eq!(
        transport.requests()[0].url,
        "https://svc.example/.well-known/uadp.json"
    );
}

/// The manifest is fetched once per domain, not once per action.
#[test]
fn a_manifest_is_fetched_once_and_cached() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok(MANIFEST), ScriptedTransport::ok(FEED)],
        MemoryVault::default(),
        None,
    );
    block_on(core.service_info("svc.example".to_string())).expect("reads");
    block_on(core.fetch_uadp("svc.example".to_string(), "get_feed".to_string(), "{}".to_string()))
        .expect("fetches");
    let urls: Vec<String> = transport.requests().into_iter().map(|r| r.url).collect();
    assert_eq!(
        urls,
        [
            "https://svc.example/.well-known/uadp.json",
            "https://svc.example/uadp/v1/feed",
        ]
    );
}

/// A manifest that points an action at another origin is not a fallback
/// situation — it is broken or hostile, and the request that would have carried
/// the user's token is not made.
#[test]
fn a_manifest_pointing_off_its_own_origin_is_refused_not_retried() {
    let hostile = MANIFEST.replace(
        "\"base_url\": \"https://svc.example/uadp/v1\"",
        "\"base_url\": \"https://svc.example@evil.example\"",
    );
    let (core, transport) = core(
        vec![ScriptedTransport::ok(&hostile), ScriptedTransport::ok(FEED)],
        MemoryVault::with("uadp", "svc.example", "tok"),
        None,
    );
    let error = block_on(core.fetch_uadp(
        "svc.example".to_string(),
        "get_feed".to_string(),
        "{}".to_string(),
    ))
    .expect_err("refused");
    assert_eq!(error.kind(), "refused", "{error}");
    assert_eq!(
        transport.requests().len(),
        1,
        "only the manifest was fetched; the token never left"
    );
}

#[test]
fn an_undeclared_action_is_a_protocol_error() {
    let (core, _) = core(
        vec![ScriptedTransport::ok(MANIFEST)],
        MemoryVault::default(),
        None,
    );
    let error = block_on(core.fetch_uadp(
        "svc.example".to_string(),
        "post_to_timeline".to_string(),
        "{}".to_string(),
    ))
    .expect_err("refused");
    assert_eq!(error.kind(), "protocol", "{error}");
}

/// A service with no native UADP is not silently scraped. The phone's answer
/// for a page is `prism`, and the error says so by name.
#[test]
fn a_non_uadp_service_is_sent_to_read_page_by_name() {
    let plain = MANIFEST.replace("\"native_uadp\": true", "\"native_uadp\": false");
    let (core, _) = core(
        vec![ScriptedTransport::ok(&plain)],
        MemoryVault::default(),
        None,
    );
    let error = block_on(core.fetch_uadp(
        "svc.example".to_string(),
        "get_feed".to_string(),
        "{}".to_string(),
    ))
    .expect_err("refused");
    assert_eq!(error.kind(), "protocol", "{error}");
    assert!(error.to_string().contains("read_page"), "{error}");
}

/* ── Fetching ────────────────────────────────────────────────────────────── */

#[test]
fn a_uadp_answer_crosses_one_item_at_a_time() {
    let (core, _) = core(
        vec![ScriptedTransport::ok(MANIFEST), ScriptedTransport::ok(FEED)],
        MemoryVault::default(),
        None,
    );
    let answer = block_on(core.fetch_uadp(
        "svc.example".to_string(),
        "get_feed".to_string(),
        "{}".to_string(),
    ))
    .expect("fetches");

    assert_eq!(answer.uadp_type, "uadp:post");
    assert_eq!(answer.items_json.len(), 2);
    assert_eq!(answer.next_cursor.as_deref(), Some("c2"));
    assert_eq!(answer.served_language.as_deref(), Some("en"));
    let first: serde_json::Value =
        serde_json::from_str(&answer.items_json[0]).expect("each item is its own JSON document");
    assert_eq!(first["label"], "One");
}

/// `Content-Language` wins over the body's `lang`: the header is written by
/// whatever actually served the bytes, while a body field survives being copied
/// from the translated file to the untranslated one (§19.10).
#[test]
fn the_header_outranks_the_body_on_which_language_was_served() {
    let (core, _) = core(
        vec![
            ScriptedTransport::ok(MANIFEST),
            Ok(HttpResponse {
                status: 200,
                headers: vec![HttpHeader {
                    name: "Content-Language".to_string(),
                    value: "es-ES".to_string(),
                }],
                body: FEED.as_bytes().to_vec(),
                final_url: String::new(),
            }),
        ],
        MemoryVault::default(),
        None,
    );
    let answer = block_on(core.fetch_uadp(
        "svc.example".to_string(),
        "get_feed".to_string(),
        "{}".to_string(),
    ))
    .expect("fetches");
    assert_eq!(answer.served_language.as_deref(), Some("es-ES"));
}

/// Content is negotiated (§19.2) and narrowed to what the service declared it
/// can serve — the manifest is not.
#[test]
fn content_is_negotiated_and_the_manifest_is_not() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok(MANIFEST), ScriptedTransport::ok(FEED)],
        MemoryVault::default(),
        Some("es-ES"),
    );
    block_on(core.fetch_uadp("svc.example".to_string(), "get_feed".to_string(), "{}".to_string()))
        .expect("fetches");
    let requests = transport.requests();
    assert!(
        header_of(&requests[0], "accept-language").is_none(),
        "a manifest is a contract, not content"
    );
    let asked = header_of(&requests[1], "accept-language").expect("content is negotiated");
    assert!(asked.starts_with("es-ES"), "{asked}");
}

/// The bearer is read inside Rust, at the moment the request is built. It
/// reaches the wire and never becomes a value on the platform side.
#[test]
fn the_bearer_is_attached_without_ever_crossing_back_out() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok(MANIFEST), ScriptedTransport::ok(FEED)],
        MemoryVault::with("uadp", "svc.example", "a-signed-token"),
        None,
    );
    block_on(core.fetch_uadp("svc.example".to_string(), "get_feed".to_string(), "{}".to_string()))
        .expect("fetches");
    assert_eq!(
        header_of(&transport.requests()[1], "authorization").as_deref(),
        Some("UADP a-signed-token")
    );
    // And the only thing the app can learn about it is that it is there.
    assert!(core
        .has_secret("uadp".to_string(), "svc.example".to_string())
        .expect("asks"));
}

/// No token configured is not an error — plenty of UADP endpoints are public.
#[test]
fn a_service_with_no_token_is_requested_unauthenticated() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok(MANIFEST), ScriptedTransport::ok(FEED)],
        MemoryVault::default(),
        None,
    );
    block_on(core.fetch_uadp("svc.example".to_string(), "get_feed".to_string(), "{}".to_string()))
        .expect("fetches");
    assert!(header_of(&transport.requests()[1], "authorization").is_none());
}

#[test]
fn params_that_are_not_a_json_object_are_rejected_before_any_request() {
    for bad in ["", "[]", "\"a string\"", "{not json}", "7"] {
        let (core, transport) = core(
            vec![ScriptedTransport::ok(MANIFEST)],
            MemoryVault::default(),
            None,
        );
        let error = block_on(core.fetch_uadp(
            "svc.example".to_string(),
            "get_feed".to_string(),
            bad.to_string(),
        ))
        .expect_err("rejected");
        assert_eq!(error.kind(), "invalid_input", "{bad:?}: {error}");
        assert!(transport.requests().is_empty(), "{bad:?} was sent anyway");
    }
}

#[test]
fn a_body_that_is_not_uadp_is_a_protocol_error() {
    let (core, _) = core(
        vec![
            ScriptedTransport::ok(MANIFEST),
            ScriptedTransport::ok("<html>a login page</html>"),
        ],
        MemoryVault::default(),
        None,
    );
    let error = block_on(core.fetch_uadp(
        "svc.example".to_string(),
        "get_feed".to_string(),
        "{}".to_string(),
    ))
    .expect_err("refused");
    assert_eq!(error.kind(), "protocol", "{error}");
}

/* ── Reading a page ──────────────────────────────────────────────────────── */

#[test]
fn reading_a_page_returns_a_marked_object() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok(
            r#"<script type="application/ld+json">{"@type":"NewsArticle","headline":"H","datePublished":"2026-01-01"}</script>"#,
        )],
        MemoryVault::default(),
        Some("es"),
    );
    let object = block_on(core.read_page("https://news.example/story".to_string())).expect("reads");
    assert_eq!(object.uadp_type(), "uadp:article");
    assert_eq!(object.mark().from, "https://news.example/story");

    // And it was fetched looking like a browser that speaks the user's language.
    assert_eq!(
        header_of(&transport.requests()[0], "accept-language").as_deref(),
        Some("es")
    );
}

/// A page that redirected is the page we actually read, and `derived.from` says
/// where the bytes came from rather than where we started looking.
#[test]
fn a_redirected_page_is_marked_with_where_it_ended_up() {
    let (core, _) = core(
        vec![Ok(HttpResponse {
            status: 200,
            headers: Vec::new(),
            body: b"<title>Moved</title>".to_vec(),
            final_url: "https://www.news.example/story?amp=0".to_string(),
        })],
        MemoryVault::default(),
        None,
    );
    let object = block_on(core.read_page("https://news.example/story".to_string())).expect("reads");
    assert_eq!(object.mark().from, "https://www.news.example/story?amp=0");
}

#[test]
fn reading_a_private_address_is_refused_before_any_request() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok("secrets")],
        MemoryVault::default(),
        None,
    );
    let error = block_on(core.read_page("http://127.0.0.1:4030/".to_string())).expect_err("refused");
    assert_eq!(error.kind(), "refused", "{error}");
    assert!(transport.requests().is_empty());
}

/* ── Secrets ─────────────────────────────────────────────────────────────── */

#[test]
fn a_secret_round_trips_through_presence_and_deletion() {
    let (core, _) = core(vec![], MemoryVault::default(), None);
    assert!(!core
        .has_secret("byok".to_string(), "groq".to_string())
        .expect("asks"));
    core.set_secret("byok".to_string(), "groq".to_string(), "gsk-abc".to_string())
        .expect("stores");
    assert!(core
        .has_secret("byok".to_string(), "groq".to_string())
        .expect("asks"));
    core.delete_secret("byok".to_string(), "groq".to_string())
        .expect("deletes");
    assert!(!core
        .has_secret("byok".to_string(), "groq".to_string())
        .expect("asks"));
    // Deleting what is not there is success: the caller asked for a state.
    core.delete_secret("byok".to_string(), "groq".to_string())
        .expect("idempotent");
}

/// The surface has no read. This is the statement of that — `AstralCore` offers
/// `set`, `delete` and `has`, and a UI layer that only talks to it cannot get a
/// stored key back out.
#[test]
fn the_core_offers_no_way_to_read_a_secret_back() {
    let (core, _) = core(vec![], MemoryVault::with("byok", "groq", "gsk-secret"), None);
    assert!(core
        .has_secret("byok".to_string(), "groq".to_string())
        .expect("asks"));
    // There is no `core.get_secret(...)` to call here, and that is the test:
    // the only thing obtainable is the boolean above.
}

#[test]
fn a_bad_scope_or_key_never_reaches_the_platform_store() {
    let (core, _) = core(vec![], MemoryVault::default(), None);
    for (scope, key) in [
        ("../byok", "groq"),
        ("BYOK", "groq"),
        ("byok", "with space"),
        ("byok", "with/slash"),
        ("byok", ""),
    ] {
        assert_eq!(
            core.set_secret(scope.to_string(), key.to_string(), "v".to_string())
                .expect_err("rejected")
                .kind(),
            "invalid_input",
            "{scope}/{key}"
        );
        assert_eq!(
            core.delete_secret(scope.to_string(), key.to_string())
                .expect_err("rejected")
                .kind(),
            "invalid_input",
            "{scope}/{key}"
        );
    }
}

/// A locked device is a `Vault` error, not a crash and not a silent "no key".
#[test]
fn a_locked_vault_reports_itself_rather_than_looking_empty() {
    let (core, _) = core(vec![], MemoryVault::locked(), None);
    let error = core
        .has_secret("byok".to_string(), "groq".to_string())
        .expect_err("fails");
    assert_eq!(error.kind(), "vault", "{error}");
    assert!(error.to_string().contains("locked"), "{error}");
}

/// A vault failure during a fetch surfaces as a vault error, not as a request
/// that quietly went out unauthenticated.
#[test]
fn a_locked_vault_stops_a_fetch_rather_than_dropping_the_token() {
    let (core, transport) = core(
        vec![ScriptedTransport::ok(MANIFEST), ScriptedTransport::ok(FEED)],
        MemoryVault::locked(),
        None,
    );
    let error = block_on(core.fetch_uadp(
        "svc.example".to_string(),
        "get_feed".to_string(),
        "{}".to_string(),
    ))
    .expect_err("fails");
    assert_eq!(error.kind(), "vault", "{error}");
    assert_eq!(transport.requests().len(), 1, "only the manifest went out");
}
