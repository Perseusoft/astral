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
//! refusal with `retry: "never"` (revoked) is final for the process, and when the
//! gateway itself said it to a request Rust made it is also remembered across
//! launches (`install_revoked` in the keychain): such a launch enrols nothing and
//! makes at most one refresh attempt with the stored token, the way back for an
//! install the operator restored. A failed enrolment is not retried in a loop: a
//! rate limit waits out `retry_after`, network errors back off a bounded number of
//! times and are then remembered.
//!
//! The state lock is a plain `std` mutex that is never held across an await, so
//! no network or keychain wait can stall a caller of `invalidate` or `clock`.
//! Enrolment and refresh are single flight through a shared "in flight" marker:
//! the first caller leads, the others wait for it (or, for callers that must
//! never wait, get "no credential yet" at once).
//!
//! Neither the app key, the private key nor a whole signature is logged or
//! returned to the webview; both secrets are also registered with
//! `astral_mcp::redact` so they cannot appear in MCP output.

mod appkey;
mod sign;

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use identity_broker::SecretStore;
use ring::signature::Ed25519KeyPair;
use serde::Deserialize;
use tokio::sync::{watch, OnceCell};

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
pub const RESERVED_KEYS: [&str; 5] = [KEY_INSTALL_KEY, KEY_INSTALL_ID, KEY_INSTALL_TOKEN, KEY_RENEW_AFTER, KEY_REVOKED];
const KEY_INSTALL_KEY: &str = "install_key";
const KEY_INSTALL_ID: &str = "install_id";
const KEY_INSTALL_TOKEN: &str = "install_token";
const KEY_RENEW_AFTER: &str = "install_renew_after";
/// Set (to the gateway's own sentence) when the gateway told Rust, on a request
/// Rust made, that this install is revoked. A webview-initiated "never" is never
/// written here.
const KEY_REVOKED: &str = "install_revoked";

/// The largest difference between this device's clock and the server's that is
/// accepted as a skew to correct. Anything further is not a skew, it is a bad
/// (or hostile) value: signing with it would date signatures far in the future.
const MAX_CLOCK_OFFSET_MS: u64 = 24 * 60 * 60 * 1000;
/// At most one webview-triggered resync per this long.
const RESYNC_INTERVAL: Duration = Duration::from_secs(30);

const ENROL_PATH: &str = "/v1/install/enroll";
const REFRESH_PATH: &str = "/v1/install/refresh";
/// Tells the gateway which build this is, so its active-installs-by-version
/// count follows auto-updates. Not part of the signed canonical string.
const APP_INFO_HEADER: &str = "X-Astral-App";

/// `<semver> <os>`, e.g. `0.2.13 macos` (os is `macos`, `windows` or `linux`).
fn app_info() -> String {
    format!("{} {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS)
}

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
    /// The keychain answered on load, so writing to it is safe. When it did
    /// not, the credential lives in memory only and an existing entry is never
    /// overwritten.
    keychain_ok: bool,
    key: Option<Arc<Ed25519KeyPair>>,
    key_b64: Option<String>,
    cred: Option<Credential>,
    /// The gateway revoked this install: never enrol again in this process.
    revoked: Option<String>,
    /// `revoked` is also in the keychain (`install_revoked`).
    revoked_persisted: bool,
    /// This launch found the marker and holds a stored token: one refresh attempt
    /// may still be made to find out whether the operator restored the install.
    recheck_pending: bool,
    /// No enrolment attempt before this instant (rate limit, or a failure).
    enrol_blocked_until: Option<Instant>,
    refresh_blocked_until: Option<Instant>,
    /// An enrolment or refresh is running; its leader drops the sender (which
    /// wakes everyone waiting on this) when it is done or cancelled.
    flight: Option<watch::Receiver<()>>,
}

/// Held by the caller that is enrolling or refreshing. Dropping it, however the
/// leader ends, clears the marker and wakes the waiters.
struct FlightGuard {
    state: Arc<Mutex<State>>,
    _done: watch::Sender<()>,
}

impl Drop for FlightGuard {
    fn drop(&mut self) {
        self.state.lock().unwrap_or_else(PoisonError::into_inner).flight = None;
    }
}

/// What the next caller has to do about the credential.
enum Plan {
    Enrol(Arc<Ed25519KeyPair>),
    Refresh(Arc<Ed25519KeyPair>, Credential),
    /// The once-per-launch check of an install that was revoked on an earlier launch.
    Recheck(Arc<Ed25519KeyPair>, Credential),
}

enum Step {
    Ready(SignAs),
    Wait(watch::Receiver<()>),
    Lead(Plan, FlightGuard),
}

enum EnrolOutcome {
    Issued(Issued),
    /// 429: not before this long.
    Limited(Duration),
    Revoked(String),
    Failed,
}

enum RefreshOutcome {
    Issued(Issued),
    /// 401 with `retry: "enrol"` (or anything but `never`): the token is no good.
    Reenrol,
    Revoked(String),
    Failed,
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

    /// The gateway's own sentence when it refused the request's install proofs:
    /// a 401 whose `error` is `install_required`, `install_invalid` or
    /// `bad_signature` and that carries a `message`. Every caller that reports a
    /// gateway answer to the user uses this one reading, so an install the gateway
    /// will not serve is never reported as "unreachable".
    pub fn install_refusal_message(&self) -> Option<String> {
        let refused = self.status == 401 && matches!(self.value()["error"].as_str(), Some("install_required" | "install_invalid" | "bad_signature"));
        refused.then(|| self.refusal_message()).flatten()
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
    state: Arc<Mutex<State>>,
    /// The keychain is read (and the install key made) once, before anything else.
    init: OnceCell<()>,
    /// `server_now - local_now` in ms, learned by Rust (a `clock_skew` refusal
    /// to a request it made, or the `Date` header of `/health`); never set by
    /// the webview. Bounded by [`MAX_CLOCK_OFFSET_MS`]. This is the gateway's;
    /// Sentinel runs on another host with its own clock, so it has its own
    /// offset (`sentinel_offset_ms`): one shared value would be corrected back
    /// and forth by two hosts that disagree.
    offset_ms: AtomicI64,
    sentinel_offset_ms: AtomicI64,
    /// When the webview last asked for a resync, and whether that one worked.
    /// Held across the request, so concurrent callers share one resync.
    last_resync: tokio::sync::Mutex<Option<(Instant, bool)>>,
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
            state: Arc::default(),
            init: OnceCell::new(),
            offset_ms: AtomicI64::new(0),
            sentinel_offset_ms: AtomicI64::new(0),
            last_resync: tokio::sync::Mutex::new(None),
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

    fn offset_of(&self, service: Service) -> &AtomicI64 {
        match service {
            Service::Gateway => &self.offset_ms,
            Service::Sentinel => &self.sentinel_offset_ms,
        }
    }

    /// The time to sign with for `service`: this device's clock plus that
    /// service's own learned offset.
    fn now_ms_for(&self, service: Service) -> u64 {
        Self::local_ms().saturating_add(self.offset_of(service).load(Ordering::Relaxed)).max(0) as u64
    }

    fn now_ms(&self) -> u64 {
        self.now_ms_for(Service::Gateway)
    }

    /// Adopt the server's clock (unix ms) as an offset from this device's.
    /// Refuses a value that is not finite and positive, or that is more than 24
    /// hours from the local clock (the offset is applied with saturating
    /// arithmetic besides, so no value can overflow it).
    pub(crate) fn set_clock(&self, server_time_ms: f64) -> Result<(), String> {
        self.set_clock_for(Service::Gateway, server_time_ms)
    }

    /// [`Self::set_clock`] for the clock of one service.
    pub(crate) fn set_clock_for(&self, service: Service, server_time_ms: f64) -> Result<(), String> {
        if !server_time_ms.is_finite() || server_time_ms <= 0.0 {
            return Err("the server time must be a positive number of milliseconds".into());
        }
        // `as` saturates for an out-of-range float.
        let offset = (server_time_ms as i64).checked_sub(Self::local_ms()).filter(|o| o.unsigned_abs() <= MAX_CLOCK_OFFSET_MS);
        let Some(offset) = offset else {
            tracing::warn!("[gateway] ignored a server clock that is more than 24 h from this device's clock");
            return Err("the server clock is too far from this device's clock".into());
        };
        self.offset_of(service).store(offset, Ordering::Relaxed);
        Ok(())
    }

    /// `gateway_auth_clock`: learn the server's time ourselves, from the `Date`
    /// header of `GET {base}/health`, and adopt it. The webview supplies no time.
    ///
    /// Rate limited to one resync per interval (30 s, counting failures) so a page
    /// cannot turn the command into a request loop. Inside the window it makes no
    /// request and answers what the last attempt answered: `Ok` when that one
    /// worked (the offset is already corrected, the caller re-signs and retries),
    /// an error when it did not. Concurrent callers share one attempt: the second
    /// waits for the first and gets its answer.
    pub async fn resync_clock(&self, base: &str) -> Result<(), String> {
        let mut last = self.last_resync.lock().await;
        if let Some((at, worked)) = *last {
            if at.elapsed() < self.tuning.resync_interval {
                return if worked { Ok(()) } else { Err("the last attempt to read the gateway's clock failed a moment ago".into()) };
            }
        }
        let started = Instant::now();
        let result = self.read_server_clock(base).await;
        *last = Some((started, result.is_ok()));
        result
    }

    async fn read_server_clock(&self, base: &str) -> Result<(), String> {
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
        let ts = self.now_ms_for(service);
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
            return Err(self.no_credential_message());
        }
        Ok(self.build_headers(Service::Gateway, method, path, body, &who))
    }

    /// [`Self::headers_for`] for a request the webview is about to send to
    /// `origin` (scheme://host[:port]). It answers only for the gateway this
    /// build talks to (`base`): for any other origin it is an error, with no
    /// header, no enrolment and nothing touched. Otherwise a token minted for one
    /// gateway would be presented to another, which answers `install_invalid` and
    /// has the helper discard a good credential and enrol again.
    pub async fn headers_for_origin(&self, base: &str, origin: &str, method: &str, path: &str, body: &[u8]) -> Result<Vec<(String, String)>, String> {
        if !same_origin(base, origin) {
            return Err("this request is not for the gateway this install is enrolled at".into());
        }
        self.headers_for(base, method, path, body).await
    }

    fn no_credential_message(&self) -> String {
        match &self.st().revoked {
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
            if path == ENROL_PATH || path == REFRESH_PATH {
                request = request.header(APP_INFO_HEADER, app_info());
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
    /// `retry: "never"` it stops and enrols no more (and remembers it across
    /// launches). The refusal is returned to the caller as an ordinary response.
    pub async fn post_json(
        &self,
        http: &reqwest::Client,
        base: &str,
        path: &str,
        body: Vec<u8>,
        extra: &[(&str, String)],
        timeout: Option<Duration>,
    ) -> Result<GatewayResponse, reqwest::Error> {
        // `None` is only the answer to a caller that passed a background handle.
        self.post_inner(None, http, base, path, body, extra, timeout).await.expect("a waiting call always gets an answer")
    }

    /// [`Self::post_json`] for a caller that must never wait for an enrolment: a
    /// brand mark is not worth a pause in front of an answer. While the install
    /// has no credential yet, this is `None` at once (an enrolment is started in
    /// the background when none is running, so a later call finds one). A
    /// credential that is due for a refresh is used as it is while the refresh
    /// runs in the background.
    pub async fn post_json_nowait(
        self: &Arc<Self>,
        http: &reqwest::Client,
        base: &str,
        path: &str,
        body: Vec<u8>,
        extra: &[(&str, String)],
        timeout: Option<Duration>,
    ) -> Option<Result<GatewayResponse, reqwest::Error>> {
        self.post_inner(Some(self), http, base, path, body, extra, timeout).await
    }

    #[allow(clippy::too_many_arguments)]
    async fn post_inner(
        &self,
        background: Option<&Arc<Self>>,
        http: &reqwest::Client,
        base: &str,
        path: &str,
        body: Vec<u8>,
        extra: &[(&str, String)],
        timeout: Option<Duration>,
    ) -> Option<Result<GatewayResponse, reqwest::Error>> {
        let mut re_enrolled = false;
        loop {
            let who = match (self.enabled, background) {
                (false, _) => SignAs::default(),
                (true, None) => self.ensure_credential(base).await,
                (true, Some(auth)) => auth.credential_without_waiting(base).await?,
            };
            let reply = match self.raw_send(http, &Call { base, path, body: &body, extra, timeout }, &who).await {
                Ok(r) => r,
                Err(e) => return Some(Err(e)),
            };
            if !self.enabled {
                return Some(Ok(reply));
            }
            match reply.install_refusal() {
                Some(Retry::Enrol) if !re_enrolled => {
                    re_enrolled = true;
                    if !self.drop_credential().await {
                        return Some(Ok(reply));
                    }
                }
                Some(Retry::Never) => {
                    let message = reply.refusal_message().unwrap_or_else(|| "this install was revoked".into());
                    self.mark_revoked(message, true).await;
                    return Some(Ok(reply));
                }
                _ => return Some(Ok(reply)),
            }
        }
    }

    // -- the webview's two state commands -------------------------------------

    /// `gateway_auth_invalidate`: `reason` is the 401 body's `retry`. `"enrol"`
    /// drops the stored token (the key stays) and says a retry is worthwhile;
    /// `"never"` marks the install revoked **in memory only**: the keychain is
    /// not touched, so a page that lies about a refusal costs the free tier until
    /// the next launch and cannot revoke the install for good.
    ///
    /// On a revoked install `"enrol"` does nothing (and says no retry): a revoked
    /// install must not forget its token and enrol a fresh one on the next launch.
    pub async fn invalidate(&self, reason: &str) -> Result<bool, String> {
        match reason {
            "enrol" => Ok(self.drop_credential().await),
            "never" => {
                self.mark_revoked("this install was revoked".into(), false).await;
                Ok(false)
            }
            _ => Err("reason must be \"enrol\" or \"never\"".into()),
        }
    }

    /// Forget the token (memory and keychain), keep the key. `true` when a new
    /// enrolment is allowed to follow (not revoked, not rate limited). A revoked
    /// install forgets nothing.
    async fn drop_credential(&self) -> bool {
        self.init().await;
        let allowed = {
            let mut st = self.st();
            if st.revoked.is_some() {
                return false;
            }
            st.cred = None;
            st.refresh_blocked_until = None;
            st.enrol_blocked_until.is_none_or(|t| Instant::now() >= t)
        };
        self.persist_if_keychain(vec![(KEY_INSTALL_ID, None), (KEY_INSTALL_TOKEN, None), (KEY_RENEW_AFTER, None)]).await;
        allowed
    }

    /// Mark the install revoked for this process. `remember` (only for a refusal
    /// the gateway sent to a request Rust made) also writes the marker, so the
    /// next launch does not enrol a fresh install either.
    async fn mark_revoked(&self, message: String, remember: bool) {
        self.init().await;
        tracing::warn!("[gateway] this install was revoked by the gateway: {message}");
        let write = {
            let mut st = self.st();
            st.revoked = Some(message.clone());
            st.cred = None;
            let write = remember && !st.revoked_persisted;
            if write {
                st.revoked_persisted = true;
            }
            write
        };
        if write {
            self.persist_if_keychain(vec![(KEY_REVOKED, Some(message.chars().take(500).collect()))]).await;
        }
    }

    // -- the credential -------------------------------------------------------

    fn st(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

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

    /// [`Self::persist`] when the keychain answered on load. A failed write turns
    /// the keychain off for the rest of the process (memory only from then on).
    async fn persist_if_keychain(&self, items: Vec<(&'static str, Option<String>)>) {
        if items.is_empty() || !self.st().keychain_ok {
            return;
        }
        let writes = items.iter().any(|(_, v)| v.is_some());
        let ok = self.persist(items).await;
        if writes && !ok {
            self.st().keychain_ok = false;
        }
    }

    async fn init(&self) {
        self.init.get_or_init(|| self.load_state()).await;
    }

    /// Read the stored key, credential and revocation marker, once; make and keep
    /// an install key on first use. No lock is held while the keychain answers.
    async fn load_state(&self) {
        type Stored = (Option<String>, Option<String>, Option<String>, Option<String>, Option<String>);
        let read: Option<Stored> = self
            .blocking(|store| {
                let get = |k: &str| store.get(k);
                Some((get(KEY_INSTALL_KEY).ok()?, get(KEY_INSTALL_ID).ok()?, get(KEY_INSTALL_TOKEN).ok()?, get(KEY_RENEW_AFTER).ok()?, get(KEY_REVOKED).ok()?))
            })
            .await
            .flatten();
        let mut keychain_ok = read.is_some();
        let (mut key, mut key_b64, mut cred, mut revoked) = (None, None, None, None);
        match read {
            None => tracing::warn!("[gateway] keychain unavailable: the install credential stays in memory (one enrolment per launch)"),
            Some((stored_key, id, token, renew, marker)) => {
                if let Some(b64) = stored_key {
                    if let Some(pair) = STANDARD.decode(b64.trim()).ok().and_then(|der| Ed25519KeyPair::from_pkcs8(&der).ok()) {
                        key = Some(Arc::new(pair));
                        key_b64 = Some(b64.trim().to_owned());
                    }
                }
                if let (Some(id), Some(token)) = (id.filter(|v| !v.is_empty()), token.filter(|v| !v.is_empty())) {
                    let renew_after = renew.and_then(|v| v.trim().parse().ok()).unwrap_or(0);
                    cred = Some(Credential { id, token, renew_after });
                }
                revoked = marker.filter(|v| !v.trim().is_empty());
            }
        }
        if key.is_none() {
            let rng = ring::rand::SystemRandom::new();
            match Ed25519KeyPair::generate_pkcs8(&rng) {
                Err(_) => tracing::error!("[gateway] the OS random generator refused: no install key, requests carry no install proof"),
                Ok(doc) => {
                    if let Ok(pair) = Ed25519KeyPair::from_pkcs8(doc.as_ref()) {
                        let b64 = STANDARD.encode(doc.as_ref());
                        key = Some(Arc::new(pair));
                        key_b64 = Some(b64.clone());
                        if keychain_ok {
                            keychain_ok = self.persist(vec![(KEY_INSTALL_KEY, Some(b64))]).await;
                        }
                    }
                }
            }
        }
        let mut st = self.st();
        st.keychain_ok = keychain_ok;
        st.key = key;
        st.key_b64 = key_b64;
        st.recheck_pending = revoked.is_some() && cred.is_some();
        st.revoked_persisted = revoked.is_some();
        st.revoked = revoked;
        st.cred = cred;
        self.register(&st);
    }

    /// Keep the private key and the token out of MCP output.
    fn register(&self, st: &State) {
        if !self.register_secrets {
            return;
        }
        let secrets: Vec<String> = st.key_b64.iter().cloned().chain(st.cred.iter().map(|c| c.token.clone())).collect();
        astral_mcp::redact::set_literal_secrets("gateway-install", secrets);
    }

    /// The proofs a caller may attach to what the state holds right now.
    fn sign_as(st: &State) -> SignAs {
        match (&st.key, &st.cred, &st.revoked) {
            (Some(key), Some(c), None) => SignAs { key: Some(key.clone()), install: Some((c.id.clone(), c.token.clone())) },
            _ => SignAs::default(),
        }
    }

    /// Decide, under the lock and without awaiting, what this caller does next.
    fn next_step(&self) -> Step {
        let mut st = self.st();
        let Some(key) = st.key.clone() else { return Step::Ready(SignAs::default()) };
        if let Some(rx) = &st.flight {
            return Step::Wait(rx.clone());
        }
        let now = Instant::now();
        let open = |until: Option<Instant>| until.is_none_or(|t| now >= t);
        let plan = match st.cred.clone() {
            Some(cred) if st.revoked.is_some() => st.recheck_pending.then_some(Plan::Recheck(key, cred)),
            Some(cred) if unix_secs(self.now_ms()) >= cred.renew_after && open(st.refresh_blocked_until) => Some(Plan::Refresh(key, cred)),
            None if st.revoked.is_none() && open(st.enrol_blocked_until) => Some(Plan::Enrol(key)),
            _ => None,
        };
        let Some(plan) = plan else { return Step::Ready(Self::sign_as(&st)) };
        if matches!(plan, Plan::Recheck(..)) {
            st.recheck_pending = false;
        }
        let (done, rx) = watch::channel(());
        st.flight = Some(rx);
        Step::Lead(plan, FlightGuard { state: self.state.clone(), _done: done })
    }

    /// The proofs to attach right now. Loads, enrols and refreshes as needed; a
    /// caller that arrives while another is enrolling waits for that one.
    async fn ensure_credential(&self, base: &str) -> SignAs {
        self.init().await;
        loop {
            match self.next_step() {
                Step::Ready(who) => return who,
                Step::Wait(mut flight) => {
                    // `changed` returns once the leader drops its sender, whether it
                    // finished or was cancelled.
                    let _ = flight.changed().await;
                }
                Step::Lead(plan, guard) => {
                    self.lead(plan, base, guard).await;
                    return Self::sign_as(&self.st());
                }
            }
        }
    }

    /// [`Self::ensure_credential`] for a caller that must not wait: `None` while
    /// there is no credential to use yet. Any enrolment that is needed and not yet
    /// running is started in the background; a refresh never holds the caller up,
    /// the current credential is used meanwhile.
    async fn credential_without_waiting(self: &Arc<Self>, base: &str) -> Option<SignAs> {
        self.init().await;
        let ready = |who: SignAs| who.install.is_some().then_some(who);
        match self.next_step() {
            Step::Ready(who) => ready(who),
            Step::Wait(_) => ready(Self::sign_as(&self.st())),
            Step::Lead(plan, guard) => {
                let (auth, base) = (self.clone(), base.to_owned());
                tokio::spawn(async move { auth.lead(plan, &base, guard).await });
                ready(Self::sign_as(&self.st()))
            }
        }
    }

    // -- enrolment and refresh (single flight: only the leader runs these) ----

    /// Run `plan` and record its outcome. `_flight` is dropped last, which clears
    /// the in-flight marker and wakes the callers waiting for this.
    async fn lead(&self, plan: Plan, base: &str, _flight: FlightGuard) {
        match plan {
            Plan::Enrol(key) => {
                let outcome = self.try_enrol(base, &key).await;
                self.apply_enrol(outcome).await;
            }
            Plan::Refresh(key, cred) => match self.try_refresh(base, &key, &cred).await {
                RefreshOutcome::Issued(issued) => self.store_issued(issued, false).await,
                RefreshOutcome::Revoked(message) => self.mark_revoked(message, true).await,
                RefreshOutcome::Reenrol => {
                    // The credential is no good: enrol again (the key stays).
                    self.st().cred = None;
                    let outcome = self.try_enrol(base, &key).await;
                    self.apply_enrol(outcome).await;
                }
                RefreshOutcome::Failed => {
                    // The old token is still good until it expires; try again later.
                    self.st().refresh_blocked_until = Some(Instant::now() + self.tuning.failure_cache);
                }
            },
            Plan::Recheck(key, cred) => match self.try_refresh(base, &key, &cred).await {
                // The operator restored the install: back in service, marker gone.
                RefreshOutcome::Issued(issued) => self.store_issued(issued, true).await,
                // Still revoked, or no answer: stay as we are; no second try this launch.
                RefreshOutcome::Revoked(_) | RefreshOutcome::Failed => {}
                RefreshOutcome::Reenrol => {
                    // Not a revocation answer: the stored token is simply no good.
                    // Clear the marker and enrol; a gateway that still knows the key
                    // as revoked answers `never` to that and the marker comes back.
                    {
                        let mut st = self.st();
                        st.revoked = None;
                        st.revoked_persisted = false;
                        st.cred = None;
                    }
                    self.persist_if_keychain(vec![(KEY_REVOKED, None)]).await;
                    let outcome = self.try_enrol(base, &key).await;
                    self.apply_enrol(outcome).await;
                }
            },
        }
    }

    async fn apply_enrol(&self, outcome: EnrolOutcome) {
        match outcome {
            EnrolOutcome::Issued(issued) => self.store_issued(issued, false).await,
            EnrolOutcome::Limited(wait) => {
                tracing::warn!("[gateway] enrolment is rate limited; not trying again for {}s (the free tier is unavailable, BYOK still works)", wait.as_secs());
                self.st().enrol_blocked_until = Some(Instant::now() + wait);
            }
            EnrolOutcome::Revoked(message) => self.mark_revoked(message, true).await,
            EnrolOutcome::Failed => self.st().enrol_blocked_until = Some(Instant::now() + self.tuning.failure_cache),
        }
    }

    /// Adopt a freshly issued credential and keep it. `lift_revocation` (the
    /// once-per-launch check succeeded) also clears the revocation.
    async fn store_issued(&self, issued: Issued, lift_revocation: bool) {
        let now = unix_secs(self.now_ms());
        let renew_after = issued
            .renew_after
            .or_else(|| issued.expires_at.map(|e| now + e.saturating_sub(now) / 2))
            .unwrap_or(now + 3600);
        let cred = Credential { id: issued.install_id, token: issued.token, renew_after };
        let mut items = vec![(KEY_INSTALL_ID, Some(cred.id.clone())), (KEY_INSTALL_TOKEN, Some(cred.token.clone())), (KEY_RENEW_AFTER, Some(cred.renew_after.to_string()))];
        {
            let mut st = self.st();
            st.cred = Some(cred);
            if lift_revocation {
                st.revoked = None;
                st.revoked_persisted = false;
                items.push((KEY_REVOKED, None));
                tracing::info!("[gateway] the gateway accepted this install again; the revocation is lifted");
            }
            self.register(&st);
        }
        self.persist_if_keychain(items).await;
    }

    async fn try_enrol(&self, base: &str, key: &Arc<Ed25519KeyPair>) -> EnrolOutcome {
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
                        return EnrolOutcome::Issued(issued);
                    }
                    Err(e) => {
                        tracing::warn!("[gateway] enrolment answered with an unreadable body: {e}");
                        break;
                    }
                },
                Ok(r) if r.status().as_u16() == 429 => {
                    return EnrolOutcome::Limited(Duration::from_secs(r.value()["retry_after"].as_u64().unwrap_or(60).clamp(1, 86_400)));
                }
                Ok(r) if r.status().is_server_error() => tracing::warn!("[gateway] enrolment answered HTTP {}", r.status()),
                Ok(r) => {
                    // The key of a revoked install cannot enrol again: `never`.
                    if matches!(r.install_refusal(), Some(Retry::Never)) {
                        return EnrolOutcome::Revoked(r.refusal_message().unwrap_or_else(|| "this install was revoked".into()));
                    }
                    tracing::warn!("[gateway] enrolment refused: HTTP {} {}", r.status(), r.refusal_message().unwrap_or_default());
                    break;
                }
                Err(e) => tracing::warn!("[gateway] enrolment could not reach the gateway: {e}"),
            }
            if let Some(wait) = self.tuning.backoff.get(attempt) {
                tokio::time::sleep(*wait).await;
            }
        }
        EnrolOutcome::Failed
    }

    async fn try_refresh(&self, base: &str, key: &Arc<Ed25519KeyPair>, cred: &Credential) -> RefreshOutcome {
        let who = SignAs { key: Some(key.clone()), install: Some((cred.id.clone(), cred.token.clone())) };
        let call = Call { base, path: REFRESH_PATH, body: b"{}", extra: &[], timeout: None };
        match self.raw_send(&self.http, &call, &who).await {
            Ok(r) if r.status().is_success() => match r.json::<Issued>() {
                Ok(issued) => return RefreshOutcome::Issued(issued),
                Err(e) => tracing::warn!("[gateway] refresh answered with an unreadable body: {e}"),
            },
            Ok(r) if r.status().as_u16() == 401 => {
                return match r.install_refusal() {
                    Some(Retry::Never) => RefreshOutcome::Revoked(r.refusal_message().unwrap_or_else(|| "this install was revoked".into())),
                    _ => RefreshOutcome::Reenrol,
                };
            }
            Ok(r) => tracing::warn!("[gateway] refresh answered HTTP {}", r.status()),
            Err(e) => tracing::warn!("[gateway] refresh could not reach the gateway: {e}"),
        }
        RefreshOutcome::Failed
    }
}

/// `true` when `origin` (what the webview is about to call: scheme://host[:port])
/// and `base` (the gateway URL this build uses) name the same origin, compared
/// after normalisation: scheme and host case, default ports, a trailing slash. A
/// string that is not an http(s) origin matches nothing.
pub fn same_origin(base: &str, origin: &str) -> bool {
    fn parse(s: &str) -> Option<url::Origin> {
        let u = url::Url::parse(s.trim()).ok()?;
        if !matches!(u.scheme(), "http" | "https") || u.host_str().is_none() {
            return None;
        }
        Some(u.origin())
    }
    let origin_url = url::Url::parse(origin.trim()).ok();
    // The webview sends an origin, not a URL: anything with a path, query or
    // fragment is not one.
    if !origin_url.is_some_and(|u| u.path() == "/" && u.query().is_none() && u.fragment().is_none() && u.username().is_empty() && u.password().is_none()) {
        return false;
    }
    match (parse(base), parse(origin)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// A closed loopback port (the discard port): nothing listens, so a request to it
/// fails at once and nothing leaves the machine.
pub const CLOSED_PORT: &str = "http://127.0.0.1:9";

/// For the `examples/*_e2e.rs` apps and probes, which can be run bare: point the
/// gateway and Sentinel at a closed loopback port unless the caller chose an
/// address. The examples build their own Tauri app and make no gateway call
/// today, but a call added later would otherwise enrol at the production gateway
/// (the default) and spend one of the owner's daily enrolments per run.
pub fn keep_examples_offline() {
    // Examples never touch the owner's keychain or app data (debug builds
    // only; a release build has neither the switch nor this block).
    #[cfg(debug_assertions)]
    {
        if let Err(why) = examples_scratch_guard() {
            eprintln!("astral example: refusing to start: {why}");
            std::process::exit(2);
        }
        identity_broker::keystore::enable_memory_store_for_examples();
        crate::commands::browser_profile::examples_open_ephemeral_tabs();
        if identity_broker::keystore::memory_store_active() {
            tracing::warn!("example run: the secret store is in process memory, the OS keychain is not used");
        }
    }
    for (var, value) in [("ASTRAL_GATEWAY_URL", CLOSED_PORT.to_owned()), ("SENTINEL_BASE_URL", format!("{CLOSED_PORT}/v1"))] {
        if std::env::var_os(var).is_none() {
            std::env::set_var(var, value);
        }
    }
}

/// Escape hatch for `examples_scratch_guard`: set it to run an example against
/// a data directory outside the temp dir (Windows CI, where `dirs` ignores HOME).
#[cfg(debug_assertions)]
const ALLOW_REAL_HOME_ENV: &str = "ASTRAL_E2E_ALLOW_REAL_HOME";

/// Whether `data_dir` is inside `temp` (both canonicalised when they exist).
#[cfg(debug_assertions)]
fn is_under_temp(data_dir: &std::path::Path, temp: &std::path::Path) -> bool {
    // Canonicalise the deepest ancestor that exists (macOS: /var -> /private/var).
    let canon = |p: &std::path::Path| {
        let mut rest = std::path::PathBuf::new();
        let mut cur = p.to_path_buf();
        loop {
            if let Ok(c) = cur.canonicalize() {
                return c.join(rest);
            }
            match (cur.file_name().map(std::ffi::OsStr::to_owned), cur.parent().map(std::path::Path::to_path_buf)) {
                (Some(name), Some(parent)) => {
                    rest = std::path::Path::new(&name).join(rest);
                    cur = parent;
                }
                _ => return p.to_path_buf(),
            }
        }
    };
    let (d, t) = (canon(data_dir), canon(temp));
    d.starts_with(&t) || d.starts_with("/tmp") || d.starts_with("/private/tmp")
}

#[cfg(debug_assertions)]
fn examples_scratch_guard() -> Result<(), String> {
    if std::env::var_os(ALLOW_REAL_HOME_ENV).is_some_and(|v| !v.is_empty()) {
        return Ok(());
    }
    let data = dirs::data_dir().ok_or("no data directory")?;
    if is_under_temp(&data, &std::env::temp_dir()) {
        Ok(())
    } else {
        Err(format!(
            "the data directory {} is not under a temp dir; run the example with HOME=$(mktemp -d) (scripts/ci/desktop-e2e.sh does), or set {ALLOW_REAL_HOME_ENV}=1",
            data.display()
        ))
    }
}

fn unix_secs(ms: u64) -> u64 {
    ms / 1000
}

#[cfg(all(test, debug_assertions))]
mod scratch_guard_tests {
    use super::is_under_temp;
    use std::path::Path;

    #[test]
    fn the_real_data_dir_is_refused_and_a_temp_one_is_not() {
        let temp = std::env::temp_dir();
        assert!(is_under_temp(&temp.join("astral-e2e-home.x/Library/Application Support"), &temp));
        assert!(!is_under_temp(Path::new("/Users/someone/Library/Application Support"), &temp));
        assert!(!is_under_temp(Path::new("/home/someone/.local/share"), &temp));
    }
}

#[cfg(test)]
pub(crate) mod testkit;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod interop;
