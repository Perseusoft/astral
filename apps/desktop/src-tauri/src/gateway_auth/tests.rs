//! The signer against a scripted loopback gateway. Nothing here touches the real
//! gateway, the real keychain, or the real clock-dependent server behaviour.

use super::testkit::*;
use super::*;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

const FIXTURE_KEY: &str = "fixture-app-key-fixture-app-key-fixture-app-key-fixture-app-key-";

fn signer(store: Arc<MemStore>, with_key: bool) -> GatewayAuth {
    let app = with_key.then(|| AppKey::new("t1", FIXTURE_KEY).expect("valid"));
    GatewayAuth::for_test(app, store)
}

async fn call(auth: &GatewayAuth, mock: &Mock, path: &str) -> GatewayResponse {
    let http = reqwest::Client::new();
    auth.post_json(&http, &mock.base, path, br#"{"prompt":"hola"}"#.to_vec(), &[], None).await.expect("the mock answers")
}

/// Verify the install proof a request carries, the way the gateway will:
/// the public key it was enrolled with, over the canonical string.
fn install_proof_verifies(req: &Req, public_key_b64: &str, install_id: &str) -> bool {
    let sig = req.header("x-astral-install-sig").expect("install proof");
    let mut parts = sig.splitn(3, '.');
    assert_eq!(parts.next(), Some("v1"));
    let ts: u64 = parts.next().expect("ts").parse().expect("numeric ts");
    let sig = URL_SAFE_NO_PAD.decode(parts.next().expect("signature")).expect("base64url");
    let canonical = sign::canonical(Service::Gateway, "POST", &req.path, ts, req.body.as_bytes(), install_id);
    let public = URL_SAFE_NO_PAD.decode(public_key_b64).expect("public key");
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, public).verify(canonical.as_bytes(), &sig).is_ok()
}

fn app_proof_verifies(req: &Req, install_id: &str) -> bool {
    let sig = req.header("x-gateway-sig").expect("app proof");
    let ts: u64 = sig.split('.').nth(2).expect("ts").parse().expect("numeric ts");
    let canonical = sign::canonical(Service::Gateway, "POST", &req.path, ts, req.body.as_bytes(), install_id);
    let app = AppKey::new("t1", FIXTURE_KEY).expect("valid");
    sig == sign::app_signature(&app, &canonical, ts)
}

// -- tests --------------------------------------------------------------------

#[tokio::test]
async fn the_first_call_enrols_with_a_public_key_and_a_proof_then_signs() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);

    let reply = call(&auth, &mock, "/v1/llm").await;
    assert_eq!(reply.status().as_u16(), 200);

    let enrols = mock.seen(ENROL_PATH);
    assert_eq!(enrols.len(), 1);
    let body: serde_json::Value = serde_json::from_str(&enrols[0].body).expect("json");
    let public_key = body["public_key"].as_str().expect("public_key").to_owned();
    assert_eq!(URL_SAFE_NO_PAD.decode(&public_key).expect("base64url").len(), 32, "32 raw Ed25519 bytes");
    assert!(body["client"].as_str().expect("client").starts_with("astral-desktop/"));
    assert!(app_proof_verifies(&enrols[0], ""), "enrolment carries the app proof, empty install id");
    assert!(install_proof_verifies(&enrols[0], &public_key, ""), "enrolment carries a proof of possession of the new key");
    assert!(enrols[0].header("x-astral-install").is_none(), "no token before there is one");

    let llm = mock.seen("/v1/llm");
    assert_eq!(llm.len(), 1);
    assert_eq!(llm[0].header("x-astral-install"), Some("token-1"));
    assert!(app_proof_verifies(&llm[0], "install-1"));
    assert!(install_proof_verifies(&llm[0], &public_key, "install-1"));

    // The credential and the key were persisted under the documented names.
    let map = store.map.lock().expect("lock");
    assert_eq!(map.get("install_id").map(String::as_str), Some("install-1"));
    assert_eq!(map.get("install_token").map(String::as_str), Some("token-1"));
    assert!(map.contains_key("install_key"));
}

#[tokio::test]
async fn a_stored_credential_is_reused_without_enrolling() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    {
        let first = signer(store.clone(), true);
        call(&first, &mock, "/v1/llm").await;
    }
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);

    // A new process: same keychain, fresh signer.
    let second = signer(store, true);
    call(&second, &mock, "/v1/llm").await;
    call(&second, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "no second enrolment");
    assert!(mock.seen(REFRESH_PATH).is_empty());
    let llm = mock.seen("/v1/llm");
    assert_eq!(llm.last().expect("a call").header("x-astral-install"), Some("token-1"));
}

#[tokio::test]
async fn a_credential_past_renew_after_is_refreshed_before_the_call() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    {
        let first = signer(store.clone(), true);
        call(&first, &mock, "/v1/llm").await;
    }
    // Age the stored credential.
    store.map.lock().expect("lock").insert("install_renew_after".into(), (now_secs() - 10).to_string());

    let second = signer(store.clone(), true);
    call(&second, &mock, "/v1/llm").await;

    let refresh = mock.seen(REFRESH_PATH);
    assert_eq!(refresh.len(), 1);
    assert_eq!(refresh[0].header("x-astral-install"), Some("token-1"), "refresh presents the current token");
    assert!(refresh[0].header("x-astral-install-sig").is_some(), "and the install proof");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "same install, no new enrolment");
    assert_eq!(mock.seen("/v1/llm").last().expect("call").header("x-astral-install"), Some("token-101"), "the call uses the rotated token");
    assert_eq!(store.map.lock().expect("lock").get("install_token").map(String::as_str), Some("token-101"));
}

#[tokio::test]
async fn install_invalid_retry_enrol_reenrols_once_retries_once_and_never_loops() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        _ => (401, r#"{"error":"install_invalid","reason":"proof_mismatch","retry":"enrol","message":"enrol again"}"#.into()),
    })
    .await;
    let auth = signer(Arc::new(MemStore::default()), true);

    let reply = call(&auth, &mock, "/v1/llm").await;
    assert_eq!(reply.status().as_u16(), 401, "the refusal is handed back after the one retry");
    assert_eq!(mock.seen("/v1/llm").len(), 2, "the original and exactly one retry");
    assert_eq!(mock.seen(ENROL_PATH).len(), 2, "the first enrolment and exactly one re-enrolment");
    assert_eq!(mock.seen("/v1/llm")[1].header("x-astral-install"), Some("token-2"), "the retry carries the new credential");
}

#[tokio::test]
async fn install_required_is_handled_like_retry_enrol() {
    let mock = Mock::start(|req, nth| match (req.path.as_str(), nth) {
        (ENROL_PATH, n) => (200, issued(n, FAR)),
        ("/v1/llm", 1) => (401, r#"{"error":"install_required","retry":"enrol"}"#.into()),
        _ => (200, "{}".into()),
    })
    .await;
    let auth = signer(Arc::new(MemStore::default()), true);
    assert_eq!(call(&auth, &mock, "/v1/llm").await.status().as_u16(), 200);
    assert_eq!(mock.seen(ENROL_PATH).len(), 2);
}

#[tokio::test]
async fn retry_never_stops_and_does_not_enrol_again() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        _ => (401, r#"{"error":"install_invalid","reason":"revoked","retry":"never","message":"This install was revoked. Use your own key."}"#.into()),
    })
    .await;
    let auth = signer(Arc::new(MemStore::default()), true);

    let reply = call(&auth, &mock, "/v1/llm").await;
    assert_eq!(reply.status().as_u16(), 401);
    assert_eq!(reply.refusal_message().as_deref(), Some("This install was revoked. Use your own key."));
    assert_eq!(mock.seen("/v1/llm").len(), 1, "no retry");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "the one enrolment before the refusal, none after");

    call(&auth, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "a revoked install never enrols again in this process");
    assert!(mock.seen("/v1/llm")[1].header("x-astral-install").is_none(), "and stops presenting the revoked token");
}

#[tokio::test]
async fn a_rate_limited_enrolment_is_not_retried_before_retry_after() {
    let mock = Mock::start(|req, _| match req.path.as_str() {
        ENROL_PATH => (429, r#"{"error":"enroll_rate_limited","scope":"ip","retry_after":3600}"#.into()),
        _ => (200, "{}".into()),
    })
    .await;
    let auth = signer(Arc::new(MemStore::default()), true);

    for _ in 0..3 {
        assert_eq!(call(&auth, &mock, "/v1/llm").await.status().as_u16(), 200, "the call still goes out, without an install");
    }
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "one attempt, then silence until retry_after");
    assert!(mock.seen("/v1/llm")[0].header("x-astral-install").is_none());
    assert!(mock.seen("/v1/llm")[0].header("x-gateway-sig").is_some(), "the app proof is still sent");
}

#[tokio::test]
async fn network_errors_back_off_a_bounded_number_of_times() {
    let mock = Mock::start(|req, _| match req.path.as_str() {
        ENROL_PATH => (503, "{}".into()),
        _ => (200, "{}".into()),
    })
    .await;
    let auth = signer(Arc::new(MemStore::default()), true);
    call(&auth, &mock, "/v1/llm").await;
    call(&auth, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(ENROL_PATH).len(), 3, "1 try + 2 retries, then the failure is remembered");
}

#[tokio::test]
async fn clock_skew_is_retried_once_with_the_servers_offset() {
    let server_time = (now_secs() + 7_200) * 1000;
    let mock = Mock::start(move |req, _| match req.path.as_str() {
        ENROL_PATH => (200, issued(1, FAR)),
        _ => {
            let ts: u64 = req.header("x-gateway-sig").and_then(|s| s.split('.').nth(2)).and_then(|t| t.parse().ok()).unwrap_or(0);
            if ts.abs_diff(server_time) <= 120_000 {
                (200, "{}".into())
            } else {
                (401, serde_json::json!({"error":"bad_signature","reason":"clock_skew","server_time":server_time}).to_string())
            }
        }
    })
    .await;
    let auth = signer(Arc::new(MemStore::default()), true);

    assert_eq!(call(&auth, &mock, "/v1/llm").await.status().as_u16(), 200);
    let llm = mock.seen("/v1/llm");
    assert_eq!(llm.len(), 2, "one refusal, one retry");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);

    // Later calls use the remembered offset straight away.
    call(&auth, &mock, "/v1/llm").await;
    assert_eq!(mock.seen("/v1/llm").len(), 3);
}

#[tokio::test]
async fn clock_skew_is_never_retried_twice() {
    let ahead = (now_secs() + 3_600) * 1000;
    let mock = Mock::start(move |_, _| (401, format!(r#"{{"error":"bad_signature","reason":"clock_skew","server_time":{ahead}}}"#))).await;
    let auth = signer(Arc::new(MemStore::default()), true);
    let http = reqwest::Client::new();
    let reply = auth.post_json(&http, &mock.base, "/v1/llm", b"{}".to_vec(), &[], None).await.expect("answers");
    assert_eq!(reply.status().as_u16(), 401);
    assert_eq!(mock.seen("/v1/llm").len(), 2);
}

#[tokio::test]
async fn ten_concurrent_first_calls_make_one_enrolment() {
    let mock = Mock::start(well_behaved()).await;
    let auth = Arc::new(signer(Arc::new(MemStore::default()), true));
    let mut tasks = Vec::new();
    for _ in 0..10 {
        let (auth, base) = (auth.clone(), mock.base.clone());
        tasks.push(tokio::spawn(async move {
            let http = reqwest::Client::new();
            auth.post_json(&http, &base, "/v1/llm", b"{}".to_vec(), &[], None).await.expect("answers").status().as_u16()
        }));
    }
    for t in tasks {
        assert_eq!(t.await.expect("joined"), 200);
    }
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);
    assert!(mock.seen("/v1/llm").iter().all(|r| r.header("x-astral-install") == Some("token-1")));
}

#[tokio::test]
async fn an_unavailable_keychain_means_an_in_memory_credential_and_one_enrolment_per_process() {
    let mock = Mock::start(well_behaved()).await;
    let auth = signer(Arc::new(MemStore { broken: true, ..Default::default() }), true);
    for _ in 0..3 {
        assert_eq!(call(&auth, &mock, "/v1/llm").await.status().as_u16(), 200);
    }
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);
    assert_eq!(mock.seen("/v1/llm").len(), 3);
    assert!(mock.seen("/v1/llm").iter().all(|r| r.header("x-astral-install") == Some("token-1") && r.header("x-astral-install-sig").is_some()));
}

#[tokio::test]
async fn a_build_without_the_app_key_sends_no_gateway_sig_but_still_the_install_headers() {
    let mock = Mock::start(well_behaved()).await;
    let auth = signer(Arc::new(MemStore::default()), false);
    call(&auth, &mock, "/v1/llm").await;
    for req in mock.seen("/v1/llm") {
        assert!(req.header("x-gateway-sig").is_none());
        assert_eq!(req.header("x-astral-install"), Some("token-1"));
        assert!(req.header("x-astral-install-sig").is_some());
    }
    assert!(mock.seen(ENROL_PATH)[0].header("x-gateway-sig").is_none());
}

#[tokio::test]
async fn headers_for_returns_the_three_headers_and_nothing_else() {
    let mock = Mock::start(well_behaved()).await;
    let auth = signer(Arc::new(MemStore::default()), true);
    let headers = auth.headers_for(&mock.base, "POST", "/v1/llm", b"{}").await.expect("headers");
    let mut names: Vec<_> = headers.iter().map(|(n, _)| n.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["X-Astral-Install", "X-Astral-Install-Sig", "X-Gateway-Sig"]);
    assert!(headers.iter().all(|(_, v)| !v.contains(FIXTURE_KEY)));
}

/// After the webview says "never", it gets an error and no header: not an
/// app-only signature with an empty install id.
#[tokio::test]
async fn after_invalidate_never_the_webview_gets_no_headers_at_all() {
    let mock = Mock::start(well_behaved()).await;
    let auth = signer(Arc::new(MemStore::default()), true);
    auth.headers_for(&mock.base, "POST", "/v1/llm", b"{}").await.expect("an enrolled install gets headers");

    assert_eq!(auth.invalidate("never").await, Ok(false));
    for path in ["/v1/llm", "/v1/quota", "/v1/mark/resolve"] {
        assert!(auth.headers_for(&mock.base, "POST", path, b"{}").await.is_err(), "{path}: no headers without an install credential");
    }
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "a revoked install is not enrolled again");
}

/// Enrolment failed (the gateway refuses it): still no app-only signature.
#[tokio::test]
async fn when_enrolment_fails_the_webview_gets_an_error_not_an_app_only_signature() {
    let mock = Mock::start(|_, _| (403, r#"{"error":"forbidden"}"#.into())).await;
    let auth = signer(Arc::new(MemStore::default()), true);
    assert!(auth.headers_for(&mock.base, "POST", "/v1/llm", b"{}").await.is_err());
    // And with the keychain unusable and the gateway down, too.
    let down = signer(Arc::new(MemStore { broken: true, ..Default::default() }), true);
    assert!(down.headers_for("http://127.0.0.1:1", "POST", "/v1/llm", b"{}").await.is_err());
}

/// A webview-initiated "never" is in memory only: the keychain still holds the
/// whole credential, and the next launch signs again.
#[tokio::test]
async fn a_webview_initiated_never_is_not_persisted() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    auth.headers_for(&mock.base, "POST", "/v1/llm", b"{}").await.expect("enrolled");
    let before = store.map.lock().expect("lock").clone();
    assert!(before.contains_key("install_token"));

    assert_eq!(auth.invalidate("never").await, Ok(false));
    assert_eq!(*store.map.lock().expect("lock"), before, "the keychain is untouched");

    let next_launch = signer(store.clone(), true);
    next_launch.headers_for(&mock.base, "POST", "/v1/llm", b"{}").await.expect("the stored credential still works");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "no new enrolment either");
}

#[tokio::test]
async fn invalidate_enrol_drops_the_token_and_keeps_the_key() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    call(&auth, &mock, "/v1/llm").await;
    let key_before = store.map.lock().expect("lock").get("install_key").cloned();

    assert_eq!(auth.invalidate("enrol").await, Ok(true));
    assert!(store.map.lock().expect("lock").get("install_token").is_none());
    assert_eq!(store.map.lock().expect("lock").get("install_key").cloned(), key_before, "the key stays");
    call(&auth, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(ENROL_PATH).len(), 2);

    assert_eq!(auth.invalidate("never").await, Ok(false));
    assert!(auth.invalidate("whatever").await.is_err());
}

fn local_ms() -> u64 {
    GatewayAuth::local_ms() as u64
}

#[tokio::test]
async fn set_clock_rejects_nonsense() {
    let auth = signer(Arc::new(MemStore::default()), true);
    assert!(auth.set_clock(f64::NAN).is_err());
    assert!(auth.set_clock(f64::INFINITY).is_err());
    assert!(auth.set_clock(-5.0).is_err());
    assert!(auth.set_clock(0.0).is_err());
    assert!(auth.set_clock(local_ms() as f64 + 60_000.0).is_ok());
}

/// A time days ahead (what a script in the webview would have sent to get
/// future-dated signatures) is not accepted, and leaves the offset alone.
#[tokio::test]
async fn a_server_time_more_than_24_hours_away_is_refused() {
    let auth = signer(Arc::new(MemStore::default()), true);
    let day = 24.0 * 3600.0 * 1000.0;
    let now = local_ms() as f64;
    assert!(auth.set_clock(now + 23.0 * 3600.0 * 1000.0).is_ok(), "23 h ahead is a skew");
    assert!(auth.set_clock(now - 23.0 * 3600.0 * 1000.0).is_ok(), "23 h behind is a skew");
    let kept = auth.offset_ms.load(Ordering::Relaxed);
    for far in [now + day + 60_000.0, now + 5.0 * day, now - day - 60_000.0, 1.0] {
        assert!(auth.set_clock(far).is_err(), "{far} must be refused");
        assert_eq!(auth.offset_ms.load(Ordering::Relaxed), kept, "a refused time changes nothing");
    }
}

#[tokio::test]
async fn a_hostile_server_time_cannot_overflow_the_clock() {
    let auth = signer(Arc::new(MemStore::default()), true);
    for hostile in [f64::MAX, 1e300, i64::MAX as f64, i64::MIN as f64, 9.3e18, 1e19] {
        let _ = auth.set_clock(hostile);
        let _ = auth.now_ms();
    }
    // Even an offset stored by some future bug cannot panic the arithmetic.
    auth.offset_ms.store(i64::MAX, Ordering::Relaxed);
    let _ = auth.now_ms();
    auth.offset_ms.store(i64::MIN, Ordering::Relaxed);
    assert_eq!(auth.now_ms(), 0);
}

/// The server's time comes from the gateway itself (`Date` of `/health`), not
/// from the caller.
#[tokio::test]
async fn resync_reads_the_gateways_own_clock() {
    let mock = Mock::start(well_behaved()).await;
    let auth = signer(Arc::new(MemStore::default()), true);
    mock.set_date_ms(Some(local_ms() - 600_000));
    auth.resync_clock(&mock.base).await.expect("resync");
    assert_eq!(mock.seen("/health").len(), 1);
    let skew = auth.now_ms() as i64 - local_ms() as i64;
    assert!((skew + 600_000).abs() < 5_000, "the signer now runs ten minutes behind, like the gateway: {skew}");
}

#[tokio::test]
async fn resync_refuses_a_gateway_date_far_from_ours_or_missing() {
    let mock = Mock::start(well_behaved()).await;
    let mut auth = signer(Arc::new(MemStore::default()), true);
    auth.tuning.resync_interval = Duration::ZERO;
    mock.set_date_ms(Some(local_ms() + 3 * 24 * 3600 * 1000));
    assert!(auth.resync_clock(&mock.base).await.is_err());
    assert_eq!(auth.offset_ms.load(Ordering::Relaxed), 0);
    mock.set_date_ms(None);
    assert!(auth.resync_clock(&mock.base).await.is_err(), "no Date header, no resync");
    assert_eq!(auth.offset_ms.load(Ordering::Relaxed), 0);
}

#[tokio::test]
async fn resync_is_rate_limited_to_one_per_interval() {
    let mock = Mock::start(well_behaved()).await;
    let auth = signer(Arc::new(MemStore::default()), true);
    mock.set_date_ms(Some(local_ms()));
    assert!(auth.resync_clock(&mock.base).await.is_ok());
    for _ in 0..5 {
        assert!(auth.resync_clock(&mock.base).await.is_err(), "a second resync inside 30 s is refused");
    }
    assert_eq!(mock.seen("/health").len(), 1, "the refused calls made no request");

    // A failed attempt counts too: a page cannot loop on an unreachable gateway.
    let down = signer(Arc::new(MemStore::default()), true);
    assert!(down.resync_clock("http://127.0.0.1:1").await.is_err());
    assert!(down.resync_clock(&mock.base).await.is_err());
    assert_eq!(mock.seen("/health").len(), 1);
}

#[tokio::test]
async fn the_resync_interval_is_thirty_seconds() {
    assert_eq!(Tuning::default().resync_interval, Duration::from_secs(30));
}

#[tokio::test]
async fn an_inert_signer_adds_nothing_and_never_enrols() {
    let mock = Mock::start(well_behaved()).await;
    let auth = GatewayAuth::inert();
    call(&auth, &mock, "/v1/llm").await;
    assert!(mock.seen(ENROL_PATH).is_empty());
    let req = &mock.seen("/v1/llm")[0];
    assert!(req.header("x-gateway-sig").is_none() && req.header("x-astral-install").is_none());
}

#[tokio::test]
async fn neither_secret_appears_in_debug_output_of_the_types_that_hold_them() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    call(&auth, &mock, "/v1/llm").await;

    let private_b64 = store.map.lock().expect("lock").get("install_key").cloned().expect("a stored key");
    let token = "token-1";
    let st = auth.state.lock().await;
    let mut shown = format!("{auth:?}");
    shown += &format!("{:?}", st.cred);
    shown += &format!("{:?}", st.key);
    shown += &format!("{:?}", auth.app);
    shown += &format!("{:?}", AppKey::new("t1", FIXTURE_KEY));
    for secret in [FIXTURE_KEY, "fixture-app-key", private_b64.as_str(), token] {
        assert!(!shown.contains(secret), "a secret leaked into Debug output: {secret}");
    }
}

#[test]
fn the_unmasked_build_key_is_absent_when_the_build_carried_none() {
    // Neither variable was set for this test build (CI and ordinary builds).
    if APP_KEY_MASKED_LEN == 0 {
        assert!(appkey_compiled_in().is_none());
    }
}

const APP_KEY_MASKED_LEN: usize = appkey::APP_KEY_MASKED.len();

fn appkey_compiled_in() -> Option<AppKey> {
    // `from_build` also reads the environment in debug builds; the compiled-in
    // half is what this asserts on, so go through the same path with a clean env.
    std::env::remove_var("ASTRAL_GATEWAY_APP_KEY");
    std::env::remove_var("ASTRAL_GATEWAY_APP_KID");
    AppKey::from_build()
}
