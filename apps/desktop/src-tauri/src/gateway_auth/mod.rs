//! Proving to the gated gateway that a request comes from an Astral install.
//!
//! The wire contract (`astral-gw/2`) is in [`sign`]. This module is the client
//! half of it, and the one signer every Rust caller of the gateway (`mind.rs`)
//! and of Sentinel (`sentinel/client.rs`) goes through, and the webview reaches
//! through three IPC commands (`commands/gateway.rs`):
//!
//! * the **app key**, compiled in ([`appkey`]), proves "an Astral build";
//! * a per-install **Ed25519 key**, generated on first use and kept in the OS
//!   keychain next to the install token, proves "this install";
//! * the gateway-issued **install token** says which install to meter.
//!
//! The install is enrolled on the first call that needs it (single flight:
//! concurrent callers share one enrolment), refreshed once `renew_after` has
//! passed, and re-enrolled once when the gateway says `retry: "enrol"`. A
//! refusal with `retry: "never"` (revoked) is final for the process. A failed
//! enrolment is not retried in a loop: a rate limit waits out `retry_after`,
//! network errors back off a bounded number of times and are then remembered.
//!
//! Neither the app key, the private key nor a whole signature is logged or
//! returned to the webview; both secrets are also registered with
//! `astral_mcp::redact` so they cannot appear in MCP output.

mod appkey;
mod sign;

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use identity_broker::SecretStore;
use ring::signature::Ed25519KeyPair;
use serde::Deserialize;

pub use appkey::AppKey;
pub use sign::{Service, INSTALL_SIG_HEADER, INSTALL_TOKEN_HEADER};
#[cfg(test)]
pub(crate) use sign::{app_signature, canonical};

const SCOPE: &str = "session";
/// The keychain entries (scope `session`) that are the signer's own. The
/// webview's keychain commands must refuse every one of them: a page that could
/// write `install_key` would plant a key it knows, one that could write
/// `install_token` or `install_id` would swap the identity, and a delete would
/// make the install enrol again.
pub const RESERVED_KEYS: [&str; 4] = [KEY_INSTALL_KEY, KEY_INSTALL_ID, KEY_INSTALL_TOKEN, KEY_RENEW_AFTER];
const KEY_INSTALL_KEY: &str = "install_key";
const KEY_INSTALL_ID: &str = "install_id";
const KEY_INSTALL_TOKEN: &str = "install_token";
const KEY_RENEW_AFTER: &str = "install_renew_after";

/// The largest difference between this device's clock and the server's that is
/// accepted as a skew to correct. Anything further is not a skew, it is a bad
/// (or hostile) value: signing with it would date signatures far in the future.
const MAX_CLOCK_OFFSET_MS: u64 = 24 * 60 * 60 * 1000;
/// At most one webview-triggered resync per this long.
const RESYNC_INTERVAL: Duration = Duration::from_secs(30);

const ENROL_PATH: &str = "/v1/install/enroll";
const REFRESH_PATH: &str = "/v1/install/refresh";

/// Where the install credential lives. The OS keychain in production; a map in
/// tests (the real keychain would prompt, and leave residue).
pub trait CredStore: Send + Sync + 'static {
    fn get(&self, key: &str) -> Result<Option<String>, String>;
    fn set(&self, key: &str, value: &str) -> Result<(), String>;
    fn delete(&self, key: &str) -> Result<(), String>;
}

/// `identity_broker::SecretStore`, scope `session`.
struct Keychain;

impl CredStore for Keychain {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        SecretStore::get(SCOPE, key).map_err(|e| e.to_string())
    }
    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        SecretStore::set(SCOPE, key, value).map_err(|e| e.to_string())
    }
    fn delete(&self, key: &str) -> Result<(), String> {
        SecretStore::delete(SCOPE, key).map_err(|e| e.to_string())
    }
}

/// Timings of the failure paths; tests shrink them.
#[derive(Clone)]
struct Tuning {
    /// Waits between enrolment attempts after a network error or a 5xx. Its
    /// length is the number of retries.
    backoff: Vec<Duration>,
    /// How long a failed enrolment or refresh is not tried again.
    failure_cache: Duration,
    /// The least time between two clock resyncs the webview may trigger.
    resync_interval: Duration,
}

impl Default for Tuning {
    fn default() -> Self {
        Self { backoff: vec![Duration::from_millis(500), Duration::from_secs(2)], failure_cache: Duration::from_secs(60), resync_interval: RESYNC_INTERVAL }
    }
}

#[derive(Clone)]
struct Credential {
    id: String,
    token: String,
    /// Unix seconds.
    renew_after: u64,
}

impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credential").field("id", &self.id).field("token", &"<redacted>").field("renew_after", &self.renew_after).finish()
    }
}

#[derive(Default)]
struct State {
    loaded: bool,
    /// The keychain answered on load, so writing to it is safe. When it did
    /// not, the credential lives in memory only and an existing entry is never
    /// overwritten.
    keychain_ok: bool,
    key: Option<Arc<Ed25519KeyPair>>,
    key_b64: Option<String>,
    cred: Option<Credential>,
    /// The gateway revoked this install: never enrol again in this process.
    revoked: Option<String>,
    /// No enrolment attempt before this instant (rate limit, or a failure).
    enrol_blocked_until: Option<Instant>,
    refresh_blocked_until: Option<Instant>,
}

/// Which proofs a request carries.
#[derive(Clone, Default)]
struct SignAs {
    /// Adds `X-Astral-Install-Sig` when present.
    key: Option<Arc<Ed25519KeyPair>>,
    /// `(install id, token)`: adds `X-Astral-Install` and the id in the canonical string.
    install: Option<(String, String)>,
}

/// A gateway answer, fully read. Callers want the status and the body, and a
/// 401 has to be inspected before it is handed back, so the body is buffered.
#[derive(Debug, Clone)]
pub struct GatewayResponse {
    status: u16,
    body: Vec<u8>,
}

impl GatewayResponse {
    pub fn status(&self) -> reqwest::StatusCode {
        reqwest::StatusCode::from_u16(self.status).unwrap_or(reqwest::StatusCode::BAD_GATEWAY)
    }

    pub fn json<T: serde::de::DeserializeOwned>(&self) -> Result<T, serde_json::Error> {
        serde_json::from_slice(&self.body)
    }

    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    fn value(&self) -> serde_json::Value {
        serde_json::from_slice(&self.body).unwrap_or_default()
    }

    /// The gateway's own sentence for a refusal that names one.
    pub fn refusal_message(&self) -> Option<String> {
        self.value()["message"].as_str().map(str::to_owned).filter(|m| !m.is_empty())
    }

    /// `server_time` (unix ms) of a `clock_skew` refusal.
    fn clock_skew(&self) -> Option<f64> {
        let v = self.value();
        (self.status == 401 && v["error"] == "bad_signature" && v["reason"] == "clock_skew").then(|| v["server_time"].as_f64()).flatten()
    }

    /// For an `install_required` / `install_invalid` refusal: what to do next.
    fn install_refusal(&self) -> Option<Retry> {
        let v = self.value();
        if self.status != 401 || !matches!(v["error"].as_str(), Some("install_required" | "install_invalid")) {
            return None;
        }
        Some(if v["retry"] == "never" { Retry::Never } else { Retry::Enrol })
    }
}

/// One POST to the gateway, apart from who signs it.
struct Call<'a> {
    base: &'a str,
    path: &'a str,
    body: &'a [u8],
    extra: &'a [(&'a str, String)],
    timeout: Option<Duration>,
}

enum Retry {
    Enrol,
    Never,
}

#[derive(Deserialize)]
struct Issued {
    install_id: String,
    token: String,
    #[serde(default)]
    renew_after: Option<u64>,
    #[serde(default)]
    expires_at: Option<u64>,
}

/// The one signer. See the module docs.
pub struct GatewayAuth {
    app: Option<AppKey>,
    store: Arc<dyn CredStore>,
    http: reqwest::Client,
    state: tokio::sync::Mutex<State>,
    /// `server_now - local_now` in ms, learned by Rust (a `clock_skew` refusal
    /// to a request it made, or the `Date` header of `/health`); never set by
    /// the webview. Bounded by [`MAX_CLOCK_OFFSET_MS`].
    offset_ms: AtomicI64,
    /// When the webview last asked for a resync.
    last_resync: std::sync::Mutex<Option<Instant>>,
    tuning: Tuning,
    /// `false`: no headers, no enrolment (tests that are not about auth).
    enabled: bool,
    register_secrets: bool,
}

impl std::fmt::Debug for GatewayAuth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GatewayAuth").field("app", &self.app).field("enabled", &self.enabled).finish_non_exhaustive()
    }
}

static GLOBAL: OnceLock<Arc<GatewayAuth>> = OnceLock::new();

/// The process-wide signer: this build's app key, the OS keychain.
pub fn global() -> Arc<GatewayAuth> {
    GLOBAL
        .get_or_init(|| {
            let app = AppKey::from_build();
            if app.is_none() {
                tracing::info!("[gateway] this build has no app key; requests carry no X-Gateway-Sig");
            }
            Arc::new(GatewayAuth::new(app, Arc::new(Keychain), true))
        })
        .clone()
}

impl GatewayAuth {
    fn new(app: Option<AppKey>, store: Arc<dyn CredStore>, register_secrets: bool) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).build().unwrap_or_else(|_| reqwest::Client::new());
        if register_secrets {
            if let Some(app) = &app {
                astral_mcp::redact::set_literal_secrets("gateway-app-key", [app.secret_text()]);
            }
        }
        Self {
            app,
            store,
            http,
            state: tokio::sync::Mutex::new(State::default()),
            offset_ms: AtomicI64::new(0),
            last_resync: std::sync::Mutex::new(None),
            tuning: Tuning::default(),
            enabled: true,
            register_secrets,
        }
    }

    /// A real signer over the given in-memory keychain, with short back-offs.
    #[cfg(test)]
    pub(crate) fn for_test(app: Option<AppKey>, store: Arc<dyn CredStore>) -> Self {
        let mut auth = Self::new(app, store, false);
        auth.tuning = Tuning { backoff: vec![Duration::from_millis(5), Duration::from_millis(5)], failure_cache: Duration::from_secs(60), resync_interval: RESYNC_INTERVAL };
        auth
    }

    /// A signer that adds nothing and never enrols: for tests of code that
    /// merely talks to a stub gateway.
    #[cfg(test)]
    pub fn inert() -> Self {
        Self { enabled: false, ..Self::new(None, Arc::new(Keychain), false) }
    }

    // -- time -----------------------------------------------------------------

    fn local_ms() -> i64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
    }

    fn now_ms(&self) -> u64 {
        Self::local_ms().saturating_add(self.offset_ms.load(Ordering::Relaxed)).max(0) as u64
    }

    /// Adopt the server's clock (unix ms) as an offset from this device's.
    /// Refuses a value that is not finite and positive, or that is more than 24
    /// hours from the local clock (the offset is applied with saturating
    /// arithmetic besides, so no value can overflow it).
    pub(crate) fn set_clock(&self, server_time_ms: f64) -> Result<(), String> {
        if !server_time_ms.is_finite() || server_time_ms <= 0.0 {
            return Err("the server time must be a positive number of milliseconds".into());
        }
        // `as` saturates for an out-of-range float.
        let offset = (server_time_ms as i64).checked_sub(Self::local_ms()).filter(|o| o.unsigned_abs() <= MAX_CLOCK_OFFSET_MS);
        let Some(offset) = offset else {
            tracing::warn!("[gateway] ignored a server clock that is more than 24 h from this device's clock");
            return Err("the server clock is too far from this device's clock".into());
        };
        self.offset_ms.store(offset, Ordering::Relaxed);
        Ok(())
    }

    /// `gateway_auth_clock`: learn the server's time ourselves, from the `Date`
    /// header of `GET {base}/health`, and adopt it. The webview supplies no time.
    /// Rate limited (one resync per 30 s, counting failures) so a page cannot
    /// turn the command into a request loop.
    pub async fn resync_clock(&self, base: &str) -> Result<(), String> {
        {
            let mut last = self.last_resync.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if last.is_some_and(|t| t.elapsed() < self.tuning.resync_interval) {
                return Err("the clock was synced a moment ago".into());
            }
            *last = Some(Instant::now());
        }
        let response = self
            .http
            .get(format!("{base}/health"))
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .map_err(|_| "could not reach the gateway to read its clock".to_string())?;
        let server = response
            .headers()
            .get(reqwest::header::DATE)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| httpdate::parse_http_date(v).ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .ok_or_else(|| "the gateway sent no usable Date header".to_string())?;
        self.set_clock(server.as_millis() as f64)
    }

    // -- headers --------------------------------------------------------------

    /// Every proof header for one request, signed at one `unix_ms`.
    fn build_headers(&self, service: Service, method: &str, path: &str, body: &[u8], who: &SignAs) -> Vec<(String, String)> {
        let ts = self.now_ms();
        let install_id = who.install.as_ref().map_or("", |(id, _)| id.as_str());
        let canonical = sign::canonical(service, method, path, ts, body, install_id);
        let mut out = Vec::with_capacity(3);
        if let Some(app) = &self.app {
            out.push((sign::APP_SIG_HEADER.to_owned(), sign::app_signature(app, &canonical, ts)));
        }
        if let Some((_, token)) = &who.install {
            out.push((sign::INSTALL_TOKEN_HEADER.to_owned(), token.clone()));
        }
        if let Some(key) = &who.key {
            out.push((sign::INSTALL_SIG_HEADER.to_owned(), sign::install_signature(key, &canonical, ts)));
        }
        out
    }

    /// `X-Gateway-Sig` alone, for a caller that has no install (Sentinel). The
    /// service is part of what is signed, so it is named by the caller.
    pub fn app_signature_for(&self, service: Service, method: &str, path: &str, body: &[u8]) -> Option<String> {
        self.app.as_ref()?;
        self.build_headers(service, method, path, body, &SignAs::default()).into_iter().find(|(n, _)| n == sign::APP_SIG_HEADER).map(|(_, v)| v)
    }

    /// Every header to add to one gateway request, enrolling first if needed.
    /// This is what `gateway_auth_headers` hands the webview.
    ///
    /// The webview never gets a signature that is not bound to this install: with
    /// no install credential (revoked, or enrolment failed or is backing off) this
    /// is an error and no header, not an app-only signature over an empty install
    /// id (which is what enrolment uses, and must not leave Rust).
    pub async fn headers_for(&self, base: &str, method: &str, path: &str, body: &[u8]) -> Result<Vec<(String, String)>, String> {
        if !self.enabled {
            return Ok(Vec::new());
        }
        let who = self.ensure_credential(base).await;
        if who.install.is_none() || who.key.is_none() {
            return Err(self.no_credential_message().await);
        }
        Ok(self.build_headers(Service::Gateway, method, path, body, &who))
    }

    async fn no_credential_message(&self) -> String {
        match &self.state.lock().await.revoked {
            Some(why) => why.clone(),
            None => "this install has no gateway credential right now".into(),
        }
    }

    // -- sending --------------------------------------------------------------

    /// One POST with the given proofs; one retry when the gateway answers
    /// `clock_skew` (signing with the offset it names).
    async fn raw_send(&self, http: &reqwest::Client, call: &Call<'_>, who: &SignAs) -> Result<GatewayResponse, reqwest::Error> {
        let Call { base, path, body, extra, timeout } = *call;
        let mut attempt = 0;
        loop {
            let mut request = http.post(format!("{base}{path}")).header(reqwest::header::CONTENT_TYPE, "application/json");
            for (name, value) in extra {
                request = request.header(*name, value);
            }
            for (name, value) in self.build_headers(Service::Gateway, "POST", path, body, who) {
                request = request.header(name, value);
            }
            if let Some(t) = timeout {
                request = request.timeout(t);
            }
            let response = request.body(body.to_vec()).send().await?;
            let status = response.status().as_u16();
            let reply = GatewayResponse { status, body: response.bytes().await?.to_vec() };
            if attempt == 0 {
                if let Some(server_time) = reply.clock_skew() {
                    attempt += 1;
                    if self.set_clock(server_time).is_ok() {
                        continue;
                    }
                }
            }
            return Ok(reply);
        }
    }

    /// POST a JSON body to a gateway route with every proof attached.
    ///
    /// Handles the gateway's refusals itself: `clock_skew` once, and
    /// `install_required` / `install_invalid` with `retry: "enrol"` by dropping
    /// the credential, enrolling once and sending the request once more. With
    /// `retry: "never"` it stops and enrols no more. The refusal is returned to
    /// the caller as an ordinary response.
    pub async fn post_json(
        &self,
        http: &reqwest::Client,
        base: &str,
        path: &str,
        body: Vec<u8>,
        extra: &[(&str, String)],
        timeout: Option<Duration>,
    ) -> Result<GatewayResponse, reqwest::Error> {
        let mut re_enrolled = false;
        loop {
            let who = if self.enabled { self.ensure_credential(base).await } else { SignAs::default() };
            let reply = self.raw_send(http, &Call { base, path, body: &body, extra, timeout }, &who).await?;
            if !self.enabled {
                return Ok(reply);
            }
            match reply.install_refusal() {
                Some(Retry::Enrol) if !re_enrolled => {
                    re_enrolled = true;
                    if !self.drop_credential().await {
                        return Ok(reply);
                    }
                }
                Some(Retry::Never) => {
                    let message = reply.refusal_message().unwrap_or_else(|| "this install was revoked".into());
                    self.mark_revoked(message).await;
                    return Ok(reply);
                }
                _ => return Ok(reply),
            }
        }
    }

    // -- the webview's two state commands -------------------------------------

    /// `gateway_auth_invalidate`: `reason` is the 401 body's `retry`. `"enrol"`
    /// drops the stored token (the key stays) and says a retry is worthwhile;
    /// `"never"` marks the install revoked **in memory only**: the keychain is
    /// not touched, so a page that lies about a refusal costs the free tier until
    /// the next launch and cannot revoke the install for good.
    pub async fn invalidate(&self, reason: &str) -> Result<bool, String> {
        match reason {
            "enrol" => Ok(self.drop_credential().await),
            "never" => {
                self.mark_revoked("this install was revoked".into()).await;
                Ok(false)
            }
            _ => Err("reason must be \"enrol\" or \"never\"".into()),
        }
    }

    /// Forget the token (memory and keychain), keep the key. `true` when a new
    /// enrolment is allowed to follow (not revoked, not rate limited).
    async fn drop_credential(&self) -> bool {
        let mut st = self.state.lock().await;
        st.cred = None;
        st.refresh_blocked_until = None;
        let allowed = st.revoked.is_none() && st.enrol_blocked_until.is_none_or(|t| Instant::now() >= t);
        let keychain_ok = st.keychain_ok;
        drop(st);
        if keychain_ok {
            self.persist(vec![(KEY_INSTALL_ID, None), (KEY_INSTALL_TOKEN, None), (KEY_RENEW_AFTER, None)]).await;
        }
        allowed
    }

    async fn mark_revoked(&self, message: String) {
        tracing::warn!("[gateway] this install was revoked by the gateway: {message}");
        let mut st = self.state.lock().await;
        st.revoked = Some(message);
        st.cred = None;
    }

    // -- the credential -------------------------------------------------------

    /// Run `f` (keychain calls, blocking) off the async workers.
    async fn blocking<T: Send + 'static>(&self, f: impl FnOnce(Arc<dyn CredStore>) -> T + Send + 'static) -> Option<T> {
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || f(store)).await.ok()
    }

    /// Write (`Some`) or delete (`None`) keychain items, off the async workers.
    /// `false` when any of them failed.
    async fn persist(&self, items: Vec<(&'static str, Option<String>)>) -> bool {
        self.blocking(move |store| {
            items.iter().all(|(key, value)| {
                let done = match value {
                    Some(v) => store.set(key, v),
                    None => store.delete(key),
                };
                if let Err(e) = &done {
                    tracing::warn!("[gateway] could not persist {key} in the keychain: {e}");
                }
                done.is_ok()
            })
        })
        .await
        .unwrap_or(false)
    }

    /// Read the stored key and credential, once.
    async fn load(&self, st: &mut State) {
        st.loaded = true;
        let read = self
            .blocking(|store| {
                let get = |k: &str| store.get(k);
                Some((get(KEY_INSTALL_KEY).ok()?, get(KEY_INSTALL_ID).ok()?, get(KEY_INSTALL_TOKEN).ok()?, get(KEY_RENEW_AFTER).ok()?))
            })
            .await
            .flatten();
        let Some((key, id, token, renew)) = read else {
            tracing::warn!("[gateway] keychain unavailable: the install credential stays in memory (one enrolment per launch)");
            st.keychain_ok = false;
            return;
        };
        st.keychain_ok = true;
        if let Some(b64) = key {
            if let Some(pair) = STANDARD.decode(b64.trim()).ok().and_then(|der| Ed25519KeyPair::from_pkcs8(&der).ok()) {
                st.key = Some(Arc::new(pair));
                st.key_b64 = Some(b64.trim().to_owned());
            }
        }
        if let (Some(id), Some(token)) = (id.filter(|v| !v.is_empty()), token.filter(|v| !v.is_empty())) {
            let renew_after = renew.and_then(|v| v.trim().parse().ok()).unwrap_or(0);
            st.cred = Some(Credential { id, token, renew_after });
        }
        self.register(st);
    }

    /// Make sure there is a key; generate and keep one on first use.
    async fn ensure_key(&self, st: &mut State) {
        if st.key.is_some() {
            return;
        }
        let rng = ring::rand::SystemRandom::new();
        let Ok(doc) = Ed25519KeyPair::generate_pkcs8(&rng) else {
            tracing::error!("[gateway] the OS random generator refused: no install key, requests carry no install proof");
            return;
        };
        let Ok(pair) = Ed25519KeyPair::from_pkcs8(doc.as_ref()) else { return };
        let b64 = STANDARD.encode(doc.as_ref());
        st.key = Some(Arc::new(pair));
        st.key_b64 = Some(b64.clone());
        if st.keychain_ok {
            st.keychain_ok = self.persist(vec![(KEY_INSTALL_KEY, Some(b64))]).await;
        }
        self.register(st);
    }

    /// Keep the private key and the token out of MCP output.
    fn register(&self, st: &State) {
        if !self.register_secrets {
            return;
        }
        let secrets: Vec<String> = st.key_b64.iter().cloned().chain(st.cred.iter().map(|c| c.token.clone())).collect();
        astral_mcp::redact::set_literal_secrets("gateway-install", secrets);
    }

    /// The proofs to attach right now. Loads, enrols and refreshes as needed.
    async fn ensure_credential(&self, base: &str) -> SignAs {
        let mut st = self.state.lock().await;
        if !st.loaded {
            self.load(&mut st).await;
        }
        self.ensure_key(&mut st).await;
        let Some(key) = st.key.clone() else { return SignAs::default() };

        let now = Instant::now();
        let open = |until: Option<Instant>| until.is_none_or(|t| now >= t);
        match st.cred.clone() {
            Some(cred) if unix_secs(self.now_ms()) >= cred.renew_after && open(st.refresh_blocked_until) => {
                self.refresh(&mut st, base, &key, &cred).await;
            }
            None if st.revoked.is_none() && open(st.enrol_blocked_until) => {
                self.enrol(&mut st, base, &key).await;
            }
            _ => {}
        }
        match &st.cred {
            Some(c) => SignAs { key: Some(key), install: Some((c.id.clone(), c.token.clone())) },
            None => SignAs::default(),
        }
    }

    async fn store_issued(&self, st: &mut State, issued: Issued) {
        let now = unix_secs(self.now_ms());
        let renew_after = issued
            .renew_after
            .or_else(|| issued.expires_at.map(|e| now + e.saturating_sub(now) / 2))
            .unwrap_or(now + 3600);
        st.cred = Some(Credential { id: issued.install_id, token: issued.token, renew_after });
        self.register(st);
        if st.keychain_ok {
            let c = st.cred.clone().expect("just set");
            let items = vec![(KEY_INSTALL_ID, Some(c.id)), (KEY_INSTALL_TOKEN, Some(c.token)), (KEY_RENEW_AFTER, Some(c.renew_after.to_string()))];
            st.keychain_ok = self.persist(items).await;
        }
    }

    async fn enrol(&self, st: &mut State, base: &str, key: &Arc<Ed25519KeyPair>) {
        let client = format!("astral-desktop/{} {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS);
        let body = serde_json::json!({ "client": client.chars().take(64).collect::<String>(), "public_key": sign::public_key_b64(key) }).to_string();
        let who = SignAs { key: Some(key.clone()), install: None };
        let attempts = 1 + self.tuning.backoff.len();
        for attempt in 0..attempts {
            let call = Call { base, path: ENROL_PATH, body: body.as_bytes(), extra: &[], timeout: None };
            match self.raw_send(&self.http, &call, &who).await {
                Ok(r) if r.status().is_success() => match r.json::<Issued>() {
                    Ok(issued) => {
                        tracing::info!("[gateway] install enrolled");
                        self.store_issued(st, issued).await;
                        return;
                    }
                    Err(e) => {
                        tracing::warn!("[gateway] enrolment answered with an unreadable body: {e}");
                        break;
                    }
                },
                Ok(r) if r.status().as_u16() == 429 => {
                    let wait = r.value()["retry_after"].as_u64().unwrap_or(60).clamp(1, 86_400);
                    tracing::warn!("[gateway] enrolment is rate limited; not trying again for {wait}s (the free tier is unavailable, BYOK still works)");
                    st.enrol_blocked_until = Some(Instant::now() + Duration::from_secs(wait));
                    return;
                }
                Ok(r) if r.status().is_server_error() => tracing::warn!("[gateway] enrolment answered HTTP {}", r.status()),
                Ok(r) => {
                    tracing::warn!("[gateway] enrolment refused: HTTP {} {}", r.status(), r.refusal_message().unwrap_or_default());
                    break;
                }
                Err(e) => tracing::warn!("[gateway] enrolment could not reach the gateway: {e}"),
            }
            if let Some(wait) = self.tuning.backoff.get(attempt) {
                tokio::time::sleep(*wait).await;
            }
        }
        st.enrol_blocked_until = Some(Instant::now() + self.tuning.failure_cache);
    }

    async fn refresh(&self, st: &mut State, base: &str, key: &Arc<Ed25519KeyPair>, cred: &Credential) {
        let who = SignAs { key: Some(key.clone()), install: Some((cred.id.clone(), cred.token.clone())) };
        let call = Call { base, path: REFRESH_PATH, body: b"{}", extra: &[], timeout: None };
        match self.raw_send(&self.http, &call, &who).await {
            Ok(r) if r.status().is_success() => match r.json::<Issued>() {
                Ok(issued) => return self.store_issued(st, issued).await,
                Err(e) => tracing::warn!("[gateway] refresh answered with an unreadable body: {e}"),
            },
            Ok(r) if r.status().as_u16() == 401 => {
                // The credential is no good: enrol again, unless the gateway
                // says this install is revoked.
                match r.install_refusal() {
                    Some(Retry::Never) => {
                        st.revoked = Some(r.refusal_message().unwrap_or_else(|| "this install was revoked".into()));
                        st.cred = None;
                    }
                    _ => {
                        st.cred = None;
                        if st.revoked.is_none() {
                            self.enrol(st, base, key).await;
                        }
                    }
                }
                return;
            }
            Ok(r) => tracing::warn!("[gateway] refresh answered HTTP {}", r.status()),
            Err(e) => tracing::warn!("[gateway] refresh could not reach the gateway: {e}"),
        }
        // The old token is still good until it expires; try again later.
        st.refresh_blocked_until = Some(Instant::now() + self.tuning.failure_cache);
    }
}

fn unix_secs(ms: u64) -> u64 {
    ms / 1000
}

#[cfg(test)]
pub(crate) mod testkit;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod interop;
