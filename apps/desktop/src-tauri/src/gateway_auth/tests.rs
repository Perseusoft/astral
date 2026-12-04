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
    let expected = format!("{} {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS);
    assert_eq!(refresh[0].header("x-astral-app"), Some(expected.as_str()), "refresh tells the gateway the app version and OS");
    assert_eq!(mock.seen(ENROL_PATH)[0].header("x-astral-app"), Some(expected.as_str()), "so does enrolment");
    assert!(mock.seen("/v1/llm").iter().all(|r| r.header("x-astral-app").is_none()), "other routes do not carry it");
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
        assert!(auth.resync_clock(&mock.base).await.is_ok(), "inside 30 s the answer of the successful resync stands: the offset is already corrected");
    }
    assert_eq!(mock.seen("/health").len(), 1, "and the repeated calls made no request");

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
    let st = auth.st();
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

// -- a revoked install stays revoked (#46 review S3, client half) ---------------

const REVOKED_BODY: &str = r#"{"error":"install_invalid","reason":"revoked","retry":"never","message":"This install was revoked. Use your own key."}"#;

fn snapshot(store: &MemStore) -> std::collections::HashMap<String, String> {
    store.map.lock().expect("lock").clone()
}

/// The webview's own "enrol" on a revoked install must not delete the token: the
/// next launch would enrol a fresh install.
#[tokio::test]
async fn invalidate_enrol_on_a_revoked_install_deletes_nothing() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    call(&auth, &mock, "/v1/llm").await;
    assert_eq!(auth.invalidate("never").await, Ok(false));
    let before = snapshot(&store);
    assert!(before.contains_key("install_token"));

    assert_eq!(auth.invalidate("enrol").await, Ok(false), "no retry is worthwhile on a revoked install");
    assert_eq!(snapshot(&store), before, "and the keychain still holds the credential");

    let next_launch = signer(store.clone(), true);
    call(&next_launch, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "no fresh install was enrolled");
}

/// The sequence of the review: revoked, then an unsigned webview call gets
/// `install_required` with `retry: "enrol"`, the webview invalidates, and the
/// next launch must still be the same (revoked) install.
#[tokio::test]
async fn a_revoked_install_does_not_unrevoke_itself_through_the_webviews_enrol_retry() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        REFRESH_PATH => (401, REVOKED_BODY.into()),
        _ => (401, REVOKED_BODY.into()),
    })
    .await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    call(&auth, &mock, "/v1/llm").await; // the gateway says never to a request Rust made
    assert!(snapshot(&store).contains_key("install_revoked"));

    assert_eq!(auth.invalidate("enrol").await, Ok(false));
    let relaunch = signer(store.clone(), true);
    assert_eq!(relaunch.invalidate("enrol").await, Ok(false), "also as the very first thing a new launch does");
    call(&relaunch, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "the revoked install is never replaced by a new one");
    assert!(snapshot(&store).contains_key("install_token"), "the token is still stored");
}

#[tokio::test]
async fn a_revocation_the_gateway_reports_to_rust_survives_a_restart() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        REFRESH_PATH => (401, REVOKED_BODY.into()),
        _ => (401, REVOKED_BODY.into()),
    })
    .await;
    let store = Arc::new(MemStore::default());
    {
        let auth = signer(store.clone(), true);
        assert_eq!(call(&auth, &mock, "/v1/llm").await.status().as_u16(), 401);
    }
    assert_eq!(snapshot(&store).get("install_revoked").map(String::as_str), Some("This install was revoked. Use your own key."));

    let next = signer(store.clone(), true);
    let reply = call(&next, &mock, "/v1/llm").await;
    assert_eq!(reply.status().as_u16(), 401);
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "a launch that finds the marker enrols nothing");
    assert!(mock.seen("/v1/llm").last().expect("a call").header("x-astral-install").is_none(), "and presents no revoked token");
    let err = next.headers_for(&mock.base, "POST", "/v1/llm", b"{}").await.expect_err("no headers for the webview");
    assert_eq!(err, "This install was revoked. Use your own key.", "the webview is told why");
}

/// The gateway says "never" to a refresh Rust makes: persisted too.
#[tokio::test]
async fn a_never_answer_to_a_refresh_is_remembered() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        REFRESH_PATH => (401, REVOKED_BODY.into()),
        _ => (200, "{}".into()),
    })
    .await;
    let store = Arc::new(MemStore::default());
    call(&signer(store.clone(), true), &mock, "/v1/llm").await;
    store.map.lock().expect("lock").insert("install_renew_after".into(), (now_secs() - 10).to_string());

    let auth = signer(store.clone(), true);
    call(&auth, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(REFRESH_PATH).len(), 1);
    assert!(snapshot(&store).contains_key("install_revoked"));
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "a refused refresh of a revoked install does not enrol");
}

/// Enrolment with the key of a revoked install answers `never` (the server side
/// of the same fix): handled the same way, and remembered.
#[tokio::test]
async fn a_never_answer_to_enrolment_is_remembered_and_stops_enrolling() {
    let mock = Mock::start(|req, _| match req.path.as_str() {
        ENROL_PATH => (401, REVOKED_BODY.into()),
        _ => (200, "{}".into()),
    })
    .await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    for _ in 0..3 {
        call(&auth, &mock, "/v1/llm").await;
    }
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "one attempt, then none (not even the failure back-off)");
    assert_eq!(snapshot(&store).get("install_revoked").map(String::as_str), Some("This install was revoked. Use your own key."));

    let next = signer(store.clone(), true);
    call(&next, &mock, "/v1/llm").await;
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "nor on the next launch: no token to check with, so no request at all");
}

/// A webview-initiated "never" never reaches the keychain, whatever follows.
#[tokio::test]
async fn a_webview_initiated_never_writes_no_marker() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    call(&auth, &mock, "/v1/llm").await;
    assert_eq!(auth.invalidate("never").await, Ok(false));
    assert_eq!(auth.invalidate("enrol").await, Ok(false));
    assert!(!snapshot(&store).contains_key("install_revoked"));
}

async fn revoked_store(mock: &Mock) -> Arc<MemStore> {
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);
    call(&auth, mock, "/v1/llm").await;
    store.map.lock().expect("lock").insert("install_revoked".into(), "This install was revoked. Use your own key.".into());
    store
}

/// The way back: the operator restored the install, the one check per launch
/// succeeds, the marker is gone and the install works again.
#[tokio::test]
async fn a_restored_install_comes_back_through_the_one_check_per_launch() {
    let mock = Mock::start(well_behaved()).await;
    let store = revoked_store(&mock).await;

    let auth = signer(store.clone(), true);
    assert_eq!(call(&auth, &mock, "/v1/llm").await.status().as_u16(), 200);
    assert_eq!(mock.seen(REFRESH_PATH).len(), 1, "one cheap check, with the stored token and the install proof");
    let check = &mock.seen(REFRESH_PATH)[0];
    assert_eq!(check.header("x-astral-install"), Some("token-1"));
    assert!(check.header("x-astral-install-sig").is_some());
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "no enrolment");
    assert!(!snapshot(&store).contains_key("install_revoked"), "the marker is cleared");
    assert_eq!(mock.seen("/v1/llm").last().expect("call").header("x-astral-install"), Some("token-101"), "the call carries the refreshed credential");
    assert!(auth.headers_for(&mock.base, "POST", "/v1/llm", b"{}").await.is_ok());
}

#[tokio::test]
async fn a_still_revoked_install_keeps_its_marker_after_the_check() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        REFRESH_PATH => (401, REVOKED_BODY.into()),
        _ => (200, "{}".into()),
    })
    .await;
    let store = revoked_store(&mock).await;
    let auth = signer(store.clone(), true);
    for _ in 0..4 {
        call(&auth, &mock, "/v1/llm").await;
    }
    assert_eq!(mock.seen(REFRESH_PATH).len(), 1, "at most one check per launch, however many calls");
    assert!(snapshot(&store).contains_key("install_revoked"));
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);
    assert!(mock.seen("/v1/llm").iter().skip(1).all(|r| r.header("x-astral-install").is_none()), "no revoked token is presented (the first call is the one that enrolled)");
}

#[tokio::test]
async fn ten_launches_while_revoked_make_ten_requests_in_total_not_ten_enrolments() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        REFRESH_PATH => (401, REVOKED_BODY.into()),
        _ => (200, "{}".into()),
    })
    .await;
    let store = revoked_store(&mock).await;
    let before = mock.seen(ENROL_PATH).len() + mock.seen(REFRESH_PATH).len();
    assert_eq!(before, 1, "the one enrolment that made the install");
    for _ in 0..10 {
        let launch = signer(store.clone(), true);
        call(&launch, &mock, "/v1/llm").await;
        call(&launch, &mock, "/v1/llm").await;
    }
    assert_eq!(mock.seen(REFRESH_PATH).len(), 10, "one check per launch");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "and not one enrolment more");
    assert!(snapshot(&store).contains_key("install_revoked"));
}

/// A check that gets no answer at all keeps the marker and is not repeated.
#[tokio::test]
async fn an_unreachable_gateway_at_the_check_keeps_the_marker() {
    let mock = Mock::start(well_behaved()).await;
    let store = revoked_store(&mock).await;
    let auth = signer(store.clone(), true);
    let http = reqwest::Client::new();
    let reply = auth.post_json(&http, "http://127.0.0.1:1", "/v1/llm", b"{}".to_vec(), &[], None).await;
    assert!(reply.is_err());
    assert!(snapshot(&store).contains_key("install_revoked"));
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);
}

/// A token the gateway no longer knows (not a revocation answer) is not a way
/// to keep a stale marker forever: it is cleared and the normal enrolment runs.
#[tokio::test]
async fn a_stale_token_at_the_check_clears_the_marker_and_enrols() {
    let mock = Mock::start(|req, nth| match req.path.as_str() {
        ENROL_PATH => (200, issued(nth, FAR)),
        REFRESH_PATH => (401, r#"{"error":"install_invalid","reason":"unknown","retry":"enrol"}"#.into()),
        _ => (200, "{}".into()),
    })
    .await;
    let store = revoked_store(&mock).await;
    let auth = signer(store.clone(), true);
    assert_eq!(call(&auth, &mock, "/v1/llm").await.status().as_u16(), 200);
    assert_eq!(mock.seen(ENROL_PATH).len(), 2);
    assert!(!snapshot(&store).contains_key("install_revoked"));
}

// -- a resync inside the window answers what the last one did (review N1) --------

#[tokio::test]
async fn a_resync_inside_the_window_is_ok_when_the_last_one_worked_and_an_error_when_it_failed() {
    let mock = Mock::start(well_behaved()).await;
    mock.set_date_ms(Some(local_ms()));
    let ok = signer(Arc::new(MemStore::default()), true);
    ok.resync_clock(&mock.base).await.expect("first resync");
    assert!(ok.resync_clock(&mock.base).await.is_ok());
    assert_eq!(mock.seen("/health").len(), 1, "no network call inside the window");

    mock.set_date_ms(None);
    let bad = signer(Arc::new(MemStore::default()), true);
    assert!(bad.resync_clock(&mock.base).await.is_err(), "no Date header: the attempt failed");
    assert!(bad.resync_clock(&mock.base).await.is_err(), "and inside the window that failure is what is answered");
    assert_eq!(mock.seen("/health").len(), 2, "still no extra call");
}

/// Two requests hit `clock_skew` together: both resyncs succeed (the second
/// waits for the first and shares its answer), so both requests can retry.
#[tokio::test]
async fn concurrent_resyncs_share_one_attempt_and_both_succeed() {
    let mock = Mock::start(well_behaved()).await;
    mock.set_date_ms(Some(local_ms() - 300_000));
    mock.delay("/health", Duration::from_millis(300));
    let auth = Arc::new(signer(Arc::new(MemStore::default()), true));
    let (a, b) = (auth.clone(), auth.clone());
    let (base_a, base_b) = (mock.base.clone(), mock.base.clone());
    let first = tokio::spawn(async move { a.resync_clock(&base_a).await });
    let second = tokio::spawn(async move { b.resync_clock(&base_b).await });
    assert!(first.await.expect("joined").is_ok());
    assert!(second.await.expect("joined").is_ok());
    assert_eq!(mock.seen("/health").len(), 1);
}

// -- the state lock is not held across enrolment I/O (review N3) -------------------

async fn timed<T>(f: impl std::future::Future<Output = T>) -> (T, Duration) {
    let started = Instant::now();
    let out = f.await;
    (out, started.elapsed())
}

#[tokio::test]
async fn a_slow_enrolment_delays_neither_a_non_waiting_caller_nor_invalidate_nor_the_clock() {
    let mock = Mock::start(well_behaved()).await;
    mock.delay(ENROL_PATH, Duration::from_secs(2));
    mock.set_date_ms(Some(local_ms()));
    let auth = Arc::new(signer(Arc::new(MemStore::default()), true));
    let http = reqwest::Client::new();

    let (leader_auth, leader_base) = (auth.clone(), mock.base.clone());
    let leader = tokio::spawn(async move {
        let http = reqwest::Client::new();
        leader_auth.post_json(&http, &leader_base, "/v1/llm", b"{}".to_vec(), &[], None).await.map(|r| r.status().as_u16())
    });
    // Wait until the enrolment request is actually on the wire.
    for _ in 0..100 {
        if !mock.seen(ENROL_PATH).is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "the enrolment is in flight");

    let (none, waited) = timed(auth.post_json_nowait(&http, &mock.base, "/v1/mark/resolve", b"{}".to_vec(), &[], None)).await;
    assert!(none.is_none(), "no credential yet");
    assert!(waited < Duration::from_millis(100), "a non-waiting caller waited {waited:?}");
    assert!(mock.seen("/v1/mark/resolve").is_empty(), "and sent nothing");

    let (dropped, waited) = timed(auth.invalidate("enrol")).await;
    assert!(dropped.is_ok());
    assert!(waited < Duration::from_millis(100), "invalidate waited {waited:?}");
    let (clock, waited) = timed(auth.resync_clock(&mock.base)).await;
    assert!(clock.is_ok());
    assert!(waited < Duration::from_millis(100), "the clock waited {waited:?}");

    assert_eq!(leader.await.expect("joined").expect("answers"), 200);
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "still one enrolment");
}

/// Callers that wait still share the one enrolment, and a caller that arrives
/// later is served by it rather than starting another.
#[tokio::test]
async fn waiting_callers_share_a_slow_enrolment() {
    let mock = Mock::start(well_behaved()).await;
    mock.delay(ENROL_PATH, Duration::from_millis(400));
    let auth = Arc::new(signer(Arc::new(MemStore::default()), true));
    let mut tasks = Vec::new();
    for i in 0..6u64 {
        let (auth, base) = (auth.clone(), mock.base.clone());
        tasks.push(tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(i * 50)).await;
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

/// A non-waiting caller on a fresh install starts the enrolment in the
/// background, so a later call finds a credential.
#[tokio::test]
async fn a_non_waiting_caller_starts_the_enrolment_in_the_background() {
    let mock = Mock::start(well_behaved()).await;
    let auth = Arc::new(signer(Arc::new(MemStore::default()), true));
    let http = reqwest::Client::new();
    assert!(auth.post_json_nowait(&http, &mock.base, "/v1/mark/resolve", b"{}".to_vec(), &[], None).await.is_none());
    for _ in 0..100 {
        if let Some(Ok(reply)) = auth.post_json_nowait(&http, &mock.base, "/v1/mark/resolve", b"{}".to_vec(), &[], None).await {
            assert_eq!(reply.status().as_u16(), 200);
            assert_eq!(mock.seen("/v1/mark/resolve")[0].header("x-astral-install"), Some("token-1"));
            assert_eq!(mock.seen(ENROL_PATH).len(), 1);
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("the background enrolment never produced a credential");
}

/// A leader that is cancelled mid-enrolment must not leave the others waiting.
#[tokio::test]
async fn a_cancelled_leader_does_not_strand_the_waiters() {
    let mock = Mock::start(well_behaved()).await;
    mock.delay(ENROL_PATH, Duration::from_millis(500));
    let auth = Arc::new(signer(Arc::new(MemStore::default()), true));
    let (a, base) = (auth.clone(), mock.base.clone());
    let leader = tokio::spawn(async move {
        let http = reqwest::Client::new();
        let _ = a.post_json(&http, &base, "/v1/llm", b"{}".to_vec(), &[], None).await;
    });
    tokio::time::sleep(Duration::from_millis(100)).await;
    let (b, base) = (auth.clone(), mock.base.clone());
    let waiter = tokio::spawn(async move {
        let http = reqwest::Client::new();
        b.post_json(&http, &base, "/v1/llm", b"{}".to_vec(), &[], None).await.expect("answers").status().as_u16()
    });
    tokio::time::sleep(Duration::from_millis(50)).await;
    leader.abort();
    mock.delay(ENROL_PATH, Duration::ZERO);
    let status = tokio::time::timeout(Duration::from_secs(5), waiter).await.expect("the waiter is not stranded").expect("joined");
    assert_eq!(status, 200);
}

// -- the webview and Rust must mean the same gateway (review S1) ------------------

#[test]
fn origins_are_compared_after_normalisation() {
    for (base, origin) in [
        ("https://gw.example.test", "https://gw.example.test"),
        ("https://gw.example.test/", "https://gw.example.test"),
        ("https://GW.Example.test", "https://gw.example.test"),
        ("https://gw.example.test", "HTTPS://gw.example.test:443"),
        ("https://gw.example.test:443", "https://gw.example.test/"),
        ("http://127.0.0.1:4030", "http://127.0.0.1:4030"),
        ("http://localhost:80", "http://localhost"),
    ] {
        assert!(same_origin(base, origin), "{base} and {origin} are the same origin");
    }
    for (base, origin) in [
        ("https://gw.example.test", "http://gw.example.test"),
        ("https://gw.example.test", "https://gw.example.test:8443"),
        ("https://gw.example.test", "https://evil.example.test"),
        ("https://gw.example.test", "https://gw.example.test.evil.test"),
        ("https://gw.example.test", "https://gw.example.test@evil.test"),
        ("http://127.0.0.1:4030", "http://localhost:4030"),
        ("http://127.0.0.1:4030", "http://127.0.0.1:4031"),
        ("https://gw.example.test", "https://gw.example.test/v1/llm"),
        ("https://gw.example.test", "https://gw.example.test/?x=1"),
        ("https://gw.example.test", "https://user:pw@gw.example.test"),
        ("https://gw.example.test", ""),
        ("https://gw.example.test", "null"),
        ("https://gw.example.test", "file:///etc/passwd"),
        ("https://gw.example.test", "gw.example.test"),
        ("not a url", "not a url"),
        ("", ""),
    ] {
        assert!(!same_origin(base, origin), "{base} and {origin:?} are different origins");
    }
}

/// The dev setup of the review: the webview calls a local gateway while Rust is
/// enrolled at another. A request for the other origin gets no headers, makes no
/// network call (so no enrolment, not even to the gateway Rust talks to), and
/// touches nothing in the keychain.
#[tokio::test]
async fn a_request_for_another_origin_gets_no_headers_no_network_call_and_changes_nothing() {
    let mock = Mock::start(well_behaved()).await;
    let store = Arc::new(MemStore::default());
    let auth = signer(store.clone(), true);

    // Fresh install: nothing is enrolled, nothing is generated.
    let err = auth.headers_for_origin(&mock.base, "http://127.0.0.1:4030", "POST", "/v1/llm", b"{}").await.expect_err("another origin");
    assert!(!err.is_empty());
    assert!(mock.seen(ENROL_PATH).is_empty() && mock.seen("/v1/llm").is_empty() && mock.seen("/health").is_empty(), "the gateway saw nothing");
    assert!(snapshot(&store).is_empty(), "and the keychain was not written");

    // An enrolled install: the stored credential is not deleted or rotated by the mismatch.
    auth.headers_for_origin(&mock.base, &mock.base, "POST", "/v1/llm", b"{}").await.expect("the matching origin works");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);
    let before = snapshot(&store);
    for other in ["http://localhost:4030", "https://gw.example.test", "http://127.0.0.1:9", "null", ""] {
        assert!(auth.headers_for_origin(&mock.base, other, "POST", "/v1/llm", b"{}").await.is_err(), "{other:?}");
    }
    assert_eq!(snapshot(&store), before, "nothing deleted, nothing rewritten");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1, "no enrolment either");
    assert!(auth.headers_for_origin(&mock.base, &mock.base, "POST", "/v1/llm", b"{}").await.is_ok(), "and the credential still works");
    assert_eq!(mock.seen(ENROL_PATH).len(), 1);
}

#[tokio::test]
async fn the_matching_origin_gets_the_three_headers_whatever_its_spelling() {
    let mock = Mock::start(well_behaved()).await;
    let auth = signer(Arc::new(MemStore::default()), true);
    let upper = mock.base.replacen("http://", "HTTP://", 1);
    for origin in [mock.base.clone(), format!("{}/", mock.base), upper] {
        let headers = auth.headers_for_origin(&mock.base, &origin, "POST", "/v1/llm", b"{}").await.expect("same origin");
        assert_eq!(headers.len(), 3, "{origin}");
    }
}

// -- each service has its own clock (review N2) ------------------------------------

/// Two hosts with different clocks: what Sentinel's `clock_skew` taught the signer
/// must not move the time the gateway's requests are signed with, or each service
/// would correct the other's offset in turn.
#[tokio::test]
async fn the_gateways_and_sentinels_clock_offsets_are_independent() {
    let auth = signer(Arc::new(MemStore::default()), true);
    let ts = |service: Service| {
        let sig = auth.build_headers(service, "POST", "/v1/x", b"{}", &SignAs::default()).into_iter().find(|(n, _)| n == "X-Gateway-Sig").expect("app proof").1;
        sig.split('.').nth(2).expect("ts").parse::<i64>().expect("numeric ts")
    };
    let near = |a: i64, b: i64| (a - b).abs() < 5_000;
    auth.set_clock_for(Service::Gateway, local_ms() as f64 + 600_000.0).expect("gateway +10 min");
    auth.set_clock_for(Service::Sentinel, local_ms() as f64 - 1_200_000.0).expect("sentinel -20 min");
    assert!(near(ts(Service::Gateway), local_ms() as i64 + 600_000), "the gateway keeps its offset");
    assert!(near(ts(Service::Sentinel), local_ms() as i64 - 1_200_000), "Sentinel has its own");
    // Learning Sentinel's again leaves the gateway's alone, and the reverse.
    auth.set_clock_for(Service::Sentinel, local_ms() as f64 + 30_000.0).expect("sentinel");
    assert!(near(ts(Service::Gateway), local_ms() as i64 + 600_000));
    auth.set_clock(local_ms() as f64 - 90_000.0).expect("gateway");
    assert!(near(ts(Service::Sentinel), local_ms() as i64 + 30_000));
}
