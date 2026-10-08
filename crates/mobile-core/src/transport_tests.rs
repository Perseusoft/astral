//! The policy, asserted on the requests it would have made.

#![allow(clippy::unnecessary_wraps, clippy::cast_possible_truncation)]

#![allow(clippy::float_cmp)]

use futures::executor::block_on;

use super::*;
use crate::testing::{header_of, ScriptedTransport};

fn redirect(to: &str) -> Result<HttpResponse, CoreError> {
    Ok(HttpResponse {
        status: 302,
        headers: vec![HttpHeader {
            name: "Location".to_string(),
            value: to.to_string(),
        }],
        body: Vec::new(),
        final_url: String::new(),
    })
}

fn fetcher(script: Vec<Result<HttpResponse, CoreError>>) -> (Fetcher, Arc<ScriptedTransport>) {
    let transport = Arc::new(ScriptedTransport::new(script));
    (Fetcher::new(transport.clone()), transport)
}

/// The shared fingerprint reaches the platform's request verbatim, in order.
#[test]
fn a_page_fetch_carries_the_shared_fingerprint_in_order() {
    let (fetcher, transport) = fetcher(vec![ScriptedTransport::ok("<title>x</title>")]);
    block_on(fetcher.get_page("https://example.com/", "es-ES,es;q=0.9")).expect("fetches");

    let request = transport.requests().remove(0);
    let names: Vec<&str> = request.headers.iter().map(|h| h.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "User-Agent",
            "Accept",
            "Accept-Language",
            "Cache-Control",
            "Sec-Fetch-Dest",
            "Sec-Fetch-Mode",
            "Sec-Fetch-Site",
            "Sec-Fetch-User",
            "Upgrade-Insecure-Requests",
        ]
    );
    assert_eq!(header_of(&request, "accept-language").as_deref(), Some("es-ES,es;q=0.9"));
    assert_eq!(request.method, "GET");
    assert_eq!(request.max_response_bytes, MAX_RESPONSE_BYTES);
    assert_eq!(request.timeout_ms, TIMEOUT_MS);
}

/// A manifest is a contract, not content: never negotiated (§19.4).
#[test]
fn a_document_fetch_carries_no_accept_language() {
    let (fetcher, transport) = fetcher(vec![ScriptedTransport::ok("{}")]);
    block_on(fetcher.get_document("https://example.com/.well-known/uadp.json", Vec::new()))
        .expect("fetches");
    assert!(header_of(&transport.requests()[0], "accept-language").is_none());
}

/// The SSRF guard runs before the transport is touched at all. Asserted by the
/// script being untouched: no request was made, so there was nothing to make it
/// with.
#[test]
fn a_private_destination_never_reaches_the_transport() {
    for target in [
        "http://127.0.0.1:4030/secret",
        "http://169.254.169.254/latest/meta-data/",
        "http://192.168.1.1/admin",
        "http://printer.local/",
        "file:///etc/passwd",
        "http://[::ffff:127.0.0.1]/",
    ] {
        let (fetcher, transport) = fetcher(vec![ScriptedTransport::ok("secrets")]);
        let error = block_on(fetcher.get_page(target, "en")).expect_err("refused");
        assert_eq!(error.kind(), "refused", "{target}: {error}");
        assert!(transport.requests().is_empty(), "{target} was requested anyway");
    }
}

/// Redirects are followed by the core, one hop at a time, and every hop is
/// re-validated. This is the attack: a public URL that bounces to the metadata
/// endpoint.
#[test]
fn a_redirect_into_the_private_network_is_refused_at_the_hop() {
    let (fetcher, transport) = fetcher(vec![
        redirect("http://169.254.169.254/latest/meta-data/"),
        ScriptedTransport::ok("credentials"),
    ]);
    let error = block_on(fetcher.get_page("https://example.com/", "en")).expect_err("refused");
    assert_eq!(error.kind(), "refused", "{error}");
    assert!(
        error.to_string().contains("private address"),
        "{error}"
    );
    assert_eq!(
        transport.requests().len(),
        1,
        "the second hop must never have been requested"
    );
}

/// A relative `Location` resolves against the hop it came from, so it cannot
/// escape to another origin by being parsed on its own.
#[test]
fn a_relative_redirect_resolves_against_its_own_hop() {
    let (fetcher, transport) = fetcher(vec![
        redirect("/article/2"),
        ScriptedTransport::ok("<title>two</title>"),
    ]);
    block_on(fetcher.get_page("https://example.com/article/1", "en")).expect("follows");
    let requests = transport.requests();
    assert_eq!(requests[1].url, "https://example.com/article/2");
    assert_eq!(requests[1].method, "GET");
}

/// A POST that redirects continues as a GET with no body, which is what every
/// HTTP client does for a 302.
#[test]
fn a_redirected_post_becomes_a_bodyless_get() {
    let (fetcher, transport) = fetcher(vec![
        redirect("https://example.com/moved"),
        ScriptedTransport::ok("{}"),
    ]);
    block_on(fetcher.post_json("https://example.com/action", b"{\"a\":1}".to_vec(), Vec::new()))
        .expect("follows");
    let requests = transport.requests();
    assert_eq!(requests[0].method, "POST");
    assert_eq!(requests[0].body.as_deref(), Some(&b"{\"a\":1}"[..]));
    assert_eq!(requests[1].method, "GET");
    assert_eq!(requests[1].body, None);
}

#[test]
fn a_redirect_loop_ends_rather_than_spinning() {
    let script = (0..=MAX_REDIRECTS + 2)
        .map(|_| redirect("https://example.com/again"))
        .collect();
    let (fetcher, transport) = fetcher(script);
    let error = block_on(fetcher.get_page("https://example.com/", "en")).expect_err("gives up");
    assert!(error.to_string().contains("too many redirects"), "{error}");
    assert_eq!(transport.requests().len() as u32, MAX_REDIRECTS + 1);
}

/// The guard against an implementation that followed redirects despite being
/// told not to. Wherever it ended up has to satisfy the same policy the start
/// did — so a platform that quietly follows gets caught the first time one lands
/// somewhere private, rather than on the day it matters.
#[test]
fn a_transport_that_followed_a_redirect_anyway_is_caught_by_the_final_url() {
    let (fetcher, _) = fetcher(vec![Ok(HttpResponse {
        status: 200,
        headers: Vec::new(),
        body: b"credentials".to_vec(),
        final_url: "http://169.254.169.254/latest/meta-data/".to_string(),
    })]);
    let error = block_on(fetcher.get_page("https://example.com/", "en")).expect_err("refused");
    assert_eq!(error.kind(), "refused", "{error}");
}

/// A final URL that is merely *different* and still public is fine — that is a
/// legitimately redirected page, and refusing it would break half the web.
#[test]
fn a_public_final_url_is_accepted() {
    let (fetcher, _) = fetcher(vec![Ok(HttpResponse {
        status: 200,
        headers: Vec::new(),
        body: b"<title>moved</title>".to_vec(),
        final_url: "https://www.example.com/".to_string(),
    })]);
    let response =
        block_on(fetcher.get_page("https://example.com/", "en")).expect("accepted");
    assert_eq!(response.final_url, "https://www.example.com/");
}

/// The cap is enforced on this side too, even though the platform was told to
/// enforce it. A cap checked only where the buffer lives is a cap that is gone
/// the moment one implementation forgets.
#[test]
fn an_oversized_body_is_refused_even_if_the_platform_delivered_it() {
    let (fetcher, _) = fetcher(vec![Ok(HttpResponse {
        status: 200,
        headers: Vec::new(),
        body: vec![b'x'; MAX_RESPONSE_BYTES as usize + 1],
        final_url: String::new(),
    })]);
    let error = block_on(fetcher.get_page("https://example.com/", "en")).expect_err("refused");
    assert_eq!(error.kind(), "refused", "{error}");
    assert!(error.to_string().contains("too large"), "{error}");
}

#[test]
fn a_failure_status_is_a_transport_error_not_a_protocol_one() {
    for status in [404_u16, 429, 500, 503] {
        let (fetcher, _) = fetcher(vec![Ok(HttpResponse {
            status,
            headers: Vec::new(),
            body: Vec::new(),
            final_url: String::new(),
        })]);
        let error = block_on(fetcher.get_page("https://example.com/", "en")).expect_err("fails");
        assert_eq!(error.kind(), "transport", "{status}: {error}");
        assert!(error.to_string().contains(&status.to_string()), "{error}");
    }
}

#[test]
fn a_redirect_without_a_location_is_a_protocol_error() {
    let (fetcher, _) = fetcher(vec![Ok(HttpResponse {
        status: 301,
        headers: Vec::new(),
        body: Vec::new(),
        final_url: String::new(),
    })]);
    let error = block_on(fetcher.get_page("https://example.com/", "en")).expect_err("fails");
    assert_eq!(error.kind(), "protocol", "{error}");
}

#[test]
fn a_header_lookup_is_case_insensitive() {
    let response = HttpResponse {
        status: 200,
        headers: vec![HttpHeader {
            name: "Content-Language".to_string(),
            value: "es-ES".to_string(),
        }],
        body: Vec::new(),
        final_url: String::new(),
    };
    assert_eq!(response.header("content-language"), Some("es-ES"));
    assert_eq!(response.header("CONTENT-LANGUAGE"), Some("es-ES"));
    assert_eq!(response.header("content-type"), None);
}
