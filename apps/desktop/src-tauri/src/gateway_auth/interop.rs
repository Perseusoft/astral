//! The real signer against the real gateway and the real Sentinel, both running
//! locally. Ignored by default: it needs processes that
//! `scripts/ci/gateway-gate-interop.sh` starts in their strictest posture and
//! points this test at through the environment:
//!
//! * `GATE_INTEROP_GATEWAY_URL`: the gateway base, e.g. `http://127.0.0.1:4731`
//! * `GATE_INTEROP_SENTINEL_URL`: Sentinel's base without `/v1`
//! * `ASTRAL_GATEWAY_APP_KEY` / `ASTRAL_GATEWAY_APP_KID`: the app key the servers
//!   accept (the debug-build runtime fallback in `appkey.rs`)
//!
//! It never touches the real keychain (an in-memory store) and only talks to the
//! loopback addresses it is given. Each step prints a `PASS` line.

use std::sync::Arc;

use super::testkit::MemStore;
use super::*;

const MARK_BODY: &str = r#"{"service_id":"interop","base_url":"http://127.0.0.1:9","mark_path":"/mark.png"}"#;
const LLM_BODY: &str = r#"{"system":"s","user":"u"}"#;
const MARK_PATH: &str = "/v1/mark/resolve";

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name} must be set; run scripts/ci/gateway-gate-interop.sh"))
}

fn pass(line: &str) {
    println!("PASS {line}");
}

fn signer(store: &Arc<MemStore>) -> GatewayAuth {
    let app = AppKey::from_build().expect("ASTRAL_GATEWAY_APP_KEY / _KID must be set to the key the servers accept");
    GatewayAuth::for_test(Some(app), store.clone())
}

/// One request with exactly the headers given; returns the status and JSON body.
async fn send(method: &str, url: &str, headers: &[(String, String)], body: &str) -> (u16, serde_json::Value) {
    let http = reqwest::Client::new();
    let method = reqwest::Method::from_bytes(method.as_bytes()).expect("method");
    let mut request = http.request(method, url);
    if !body.is_empty() {
        request = request.header("content-type", "application/json").body(body.to_owned());
    }
    for (name, value) in headers {
        request = request.header(name, value);
    }
    let reply = request.send().await.expect("the local server answers");
    let status = reply.status().as_u16();
    let text = reply.text().await.unwrap_or_default();
    (status, serde_json::from_str(&text).unwrap_or(serde_json::Value::String(text)))
}

fn without(headers: &[(String, String)], names: &[&str]) -> Vec<(String, String)> {
    headers.iter().filter(|(n, _)| !names.iter().any(|x| n.eq_ignore_ascii_case(x))).cloned().collect()
}

fn local_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

#[tokio::test]
#[ignore = "needs the local gateway and Sentinel started by scripts/ci/gateway-gate-interop.sh"]
async fn the_real_signer_is_accepted_by_the_real_gateway_and_sentinel() {
    let gw = env("GATE_INTEROP_GATEWAY_URL");
    let sentinel = env("GATE_INTEROP_SENTINEL_URL");
    let http = reqwest::Client::new();
    // What `gatewayFetch` passes: `new URL(url).origin` of the URL it is about to call.
    let origin = url::Url::parse(&gw).expect("a URL").origin().ascii_serialization();

    // 1. Enrolment (public key + proof of possession) and a token.
    let store = Arc::new(MemStore::default());
    let a = signer(&store);
    let headers = a.headers_for_origin(&gw, &origin, "POST", MARK_PATH, MARK_BODY.as_bytes()).await.expect("headers");
    let names: Vec<String> = headers.iter().map(|(n, _)| n.to_ascii_lowercase()).collect();
    for want in ["x-gateway-sig", "x-astral-install", "x-astral-install-sig"] {
        assert!(names.iter().any(|n| n == want), "missing {want} in {names:?}: enrolment was refused");
    }
    let install_id = store.map.lock().expect("lock").get(KEY_INSTALL_ID).cloned().expect("install id stored");
    let token1 = store.map.lock().expect("lock").get(KEY_INSTALL_TOKEN).cloned().expect("token stored");
    pass(&format!("1 the real signer enrolled (public key and proof accepted), install {install_id}"));

    // 2. A signed gated POST is not a 401, through the same call mind.rs makes.
    let reply = a.post_json(&http, &gw, MARK_PATH, MARK_BODY.as_bytes().to_vec(), &[], None).await.expect("reply");
    assert_eq!(reply.status().as_u16(), 200, "signed mark/resolve: {}", reply.text());
    pass("2a signed POST /v1/mark/resolve is 200");
    let llm = a.post_json(&http, &gw, "/v1/llm", br#"{"system":"s","user":"u"}"#.to_vec(), &[], None).await.expect("reply");
    assert_ne!(llm.status().as_u16(), 401, "signed /v1/llm must pass the gate: {}", llm.text());
    pass(&format!("2b signed POST /v1/llm passes the gate (HTTP {}, no provider is configured)", llm.status().as_u16()));
    let get_headers = a.headers_for_origin(&gw, &origin, "GET", "/v1/llm/providers", b"").await.expect("headers");
    let (status, _) = send("GET", &format!("{gw}/v1/llm/providers"), &get_headers, "").await;
    assert_eq!(status, 200, "signed GET /v1/llm/providers");
    let (status, body) = send("GET", &format!("{gw}/v1/llm/providers"), &[], "").await;
    assert_eq!(status, 401, "unsigned GET /v1/llm/providers: {body}");
    pass("2c GET /v1/llm/providers: signed 200, unsigned 401");

    // 3. The refusals.
    let url = format!("{gw}{MARK_PATH}");
    let signed = a.headers_for_origin(&gw, &origin, "POST", MARK_PATH, MARK_BODY.as_bytes()).await.expect("headers");
    let (status, body) = send("POST", &url, &[], MARK_BODY).await;
    assert_eq!((status, body["error"].as_str(), body["reason"].as_str()), (401, Some("bad_signature"), Some("missing")), "{body}");
    pass("3a no headers: 401 bad_signature/missing");
    // The install refusals need a metered route: /v1/mark/resolve is app-signature
    // only by the gateway's design (OPEN_PATHS in middleware/quota.ts).
    // A caller with the app key but no install signs with an empty install id.
    let llm_url = format!("{gw}/v1/llm");
    let app_only = vec![("X-Gateway-Sig".to_owned(), a.app_signature_for(Service::Gateway, "POST", "/v1/llm", LLM_BODY.as_bytes()).expect("app key"))];
    let (status, body) = send("POST", &llm_url, &app_only, LLM_BODY).await;
    assert_eq!(status, 401, "{body}");
    assert!(body["error"].as_str().is_some_and(|e| e.starts_with("install_")), "install refusal expected: {body}");
    pass(&format!("3b app signature only on /v1/llm: 401 {} (retry {})", body["error"], body["retry"]));
    let changed = MARK_BODY.replace("interop", "tampered");
    let (status, body) = send("POST", &url, &signed, &changed).await;
    assert_eq!((status, body["error"].as_str(), body["reason"].as_str()), (401, Some("bad_signature"), Some("mismatch")), "{body}");
    pass("3c body changed after signing: 401 bad_signature/mismatch");
    let llm_signed = a.headers_for_origin(&gw, &origin, "POST", "/v1/llm", LLM_BODY.as_bytes()).await.expect("headers");
    let no_proof = without(&llm_signed, &["x-astral-install-sig"]);
    let (status, body) = send("POST", &llm_url, &no_proof, LLM_BODY).await;
    assert_eq!((status, body["error"].as_str(), body["reason"].as_str()), (401, Some("install_invalid"), Some("proof_missing")), "{body}");
    pass("3d token without the install proof on /v1/llm: 401 install_invalid/proof_missing");
    let (status, _) = send("POST", &llm_url, &llm_signed, LLM_BODY).await;
    assert_ne!(status, 401, "fully signed /v1/llm");
    pass(&format!("3e fully signed /v1/llm is not refused (HTTP {status}: no provider configured)"));

    // 4. Refresh with the real client (`{}` body), then the new token works.
    // The token is a deterministic JWT (no jti), so wait out the second to see it rotate.
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    store.map.lock().expect("lock").insert(KEY_RENEW_AFTER.into(), "0".into());
    let a2 = signer(&store);
    let reply = a2.post_json(&http, &gw, MARK_PATH, MARK_BODY.as_bytes().to_vec(), &[], None).await.expect("reply");
    assert_eq!(reply.status().as_u16(), 200, "after refresh: {}", reply.text());
    let (id2, token2) = {
        let m = store.map.lock().expect("lock");
        (m.get(KEY_INSTALL_ID).cloned().expect("id"), m.get(KEY_INSTALL_TOKEN).cloned().expect("token"))
    };
    assert_eq!(id2, install_id, "refresh keeps the install id");
    assert_ne!(token2, token1, "refresh rotated the token");
    assert_ne!(store.map.lock().expect("lock").get(KEY_RENEW_AFTER).map(String::as_str), Some("0"), "renew_after was reset by the refresh");
    pass("4 refresh with the real client succeeded (same install id, new token) and the new token works");

    // 5. A second install key presenting the first one's token is refused.
    let stolen = Arc::new(MemStore::default());
    {
        let from = store.map.lock().expect("lock");
        let mut to = stolen.map.lock().expect("lock");
        for k in [KEY_INSTALL_ID, KEY_INSTALL_TOKEN, KEY_RENEW_AFTER] {
            to.insert(k.into(), from.get(k).cloned().expect("stored"));
        }
    }
    let b = signer(&stolen);
    let theirs = b.headers_for_origin(&gw, &origin, "POST", "/v1/llm", LLM_BODY.as_bytes()).await.expect("headers");
    assert!(theirs.iter().any(|(n, v)| n.eq_ignore_ascii_case("x-astral-install") && *v == token2), "B presents A's token");
    let (status, body) = send("POST", &llm_url, &theirs, LLM_BODY).await;
    assert_eq!((status, body["error"].as_str(), body["reason"].as_str()), (401, Some("install_invalid"), Some("proof_mismatch")), "{body}");
    pass("5 another install key with the first one's token: 401 install_invalid/proof_mismatch");

    // 6. Clock skew: ten minutes slow. The gateway names its time, the signer
    // applies it, and the single retry succeeds.
    let skewed = Arc::new(MemStore::default());
    let c = signer(&skewed);
    c.set_clock(local_ms() - 600_000.0).expect("clock");
    let reply = c.post_json(&http, &gw, MARK_PATH, MARK_BODY.as_bytes().to_vec(), &[], None).await.expect("reply");
    assert_eq!(reply.status().as_u16(), 200, "enrol and call with a 10-minute-slow clock: {}", reply.text());
    assert!((c.now_ms() as f64 - local_ms()).abs() < 30_000.0, "the signer adopted the server's clock");
    pass("6a a signer 10 minutes slow enrolled and called through the single clock_skew retry");
    // The explicit shape, as the webview sees it: refusal, gateway_auth_clock
    // (no argument: Rust reads the gateway's own clock from /health), retry.
    c.set_clock(local_ms() - 600_000.0).expect("clock");
    let slow = c.headers_for_origin(&gw, &origin, "POST", MARK_PATH, MARK_BODY.as_bytes()).await.expect("headers");
    let (status, body) = send("POST", &url, &slow, MARK_BODY).await;
    assert_eq!((status, body["error"].as_str(), body["reason"].as_str()), (401, Some("bad_signature"), Some("clock_skew")), "{body}");
    c.resync_clock(&gw).await.expect("the gateway's /health carries a Date header");
    let fixed = c.headers_for_origin(&gw, &origin, "POST", MARK_PATH, MARK_BODY.as_bytes()).await.expect("headers");
    let (status, body) = send("POST", &url, &fixed, MARK_BODY).await;
    assert_eq!(status, 200, "{body}");
    pass("6b webview flow: clock_skew, resync from /health Date, retry is 200");

    // 6c. A request for another origin gets no headers at all (the dev webview
    // pointed at a different gateway than Rust's).
    let elsewhere = c.headers_for_origin(&gw, "http://127.0.0.1:9", "POST", MARK_PATH, MARK_BODY.as_bytes()).await;
    assert!(elsewhere.is_err(), "no headers for an origin that is not the gateway's");
    pass("6c the webview flow for another origin gets no headers");

    // 7. Sentinel, through the real client.
    let base = format!("{sentinel}/v1");
    let signed = crate::sentinel::client::SentinelClient::new(&base, "interop").with_signer(Arc::new(signer(&Arc::new(MemStore::default()))));
    let challenge = signed.request_challenge().await.expect("signed /v1/auth/challenge is accepted by Sentinel's gate");
    assert!(!challenge.session_id.is_empty());
    pass("7a Sentinel: the signed /v1/auth/challenge from the real client is accepted");
    let unsigned_signer = GatewayAuth::for_test(None, Arc::new(MemStore::default()));
    let unsigned = crate::sentinel::client::SentinelClient::new(&base, "interop").with_signer(Arc::new(unsigned_signer));
    assert!(matches!(unsigned.request_challenge().await, Err(crate::sentinel::client::SentinelError::Unauthorized)));
    let (status, body) = send("POST", &format!("{sentinel}/v1/auth/challenge"), &[], "{}").await;
    assert_eq!((status, body["error"].as_str(), body["reason"].as_str()), (401, Some("bad_signature"), Some("missing")), "{body}");
    pass("7b Sentinel: the unsigned /v1/auth/challenge is 401 bad_signature/missing");
}
