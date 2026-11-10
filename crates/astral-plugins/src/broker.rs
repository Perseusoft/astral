//! [`PluginBroker`]: every plugin's state, pairing, actions and stream.
//!
//! ```text
//!            registry file + valid manifest           pair_begin
//!   Absent ───────────────────────────────► Discovered ─────────► Pairing
//!     ▲  ◄── file gone / pid dead / `bye` ──    ▲  ▲   ◄─ expired ─┘  │ pair_complete
//!     │                                         │  └── revoke ───┐    ▼
//!     │                                         │           Connected ◄─┐
//!     │                                   re-pair            │  │       │ stream back
//!     │                                         │      401   ▼  ▼ 30 s  │
//!     └──────────────────────────────── Unauthorized    Unreachable ────┘
//! ```
//!
//! - **Absent**: paired, but not running. Never shown for an unpaired plugin
//!   (it is simply not listed).
//! - **Discovered**: running, manifest valid; not paired, or paired and the
//!   stream not up yet.
//! - **Pairing**: a code is on the plugin's screen.
//! - **Connected**: paired, the stream said `ready` (or, without a stream,
//!   the state answered).
//! - **Unauthorized**: the plugin refused our token, or it changed type or
//!   scopes since pairing: "reconnect" in the UI.
//! - **Unreachable**: paired and running, but the stream has been down for
//!   30 s (reconnecting with backoff 1 s → 30 s the whole time).
//!
//! Every action is checked here before it is sent: the plugin must be paired
//! (token in the keychain *and* a pairing record), present, the action
//! declared and resolvable, its scopes granted, its parameters sane and the
//! client-side rate (20/s) respected. Every action is audited.

use crate::audit::{AuditLine, AuditLog};
use crate::client::{http_client, PluginClient, Token, RESPONSE_MAX};
use crate::conformance::{conformance, effective_type, Gap};
use crate::manifest::{PluginManifest, ResolvedAction, EVENTS_ENDPOINT, STATE_ENDPOINT};
use crate::registry::{self, RegistryEntry};
use crate::sse::SseParser;
use crate::store::{PairedRecord, PairedStore};
use crate::types::{music::PlaybackState, Method, PluginType};
use crate::vault::TokenVault;
use crate::{now_ms, now_secs, untrusted, valid_plugin_id, PluginError};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};
use tokio::sync::broadcast;
use tokio::task::JoinHandle;

/// Client-side action budget per plugin per second (§4.2).
const RATE_PER_SEC: usize = 20;
/// Cover fetches stop when this many requests were made in the last second,
/// leaving the rest of [`RATE_PER_SEC`] to the user's actions.
const COVER_RATE: usize = 12;
/// Longest `retry_after_ms` an action waits out once before failing.
const RETRY_429_MAX_MS: u64 = 1000;
/// Longest pairing window honoured, whatever the plugin says.
const PAIRING_MAX: Duration = Duration::from_secs(600);
/// Largest SSE event accepted.
const EVENT_MAX: usize = 1024 * 1024;
/// Hard cap on a list page, whatever the manifest says.
const PAGE_MAX: u64 = 200;
/// Options a plugin record may carry, and their type.
const OPTIONS: &[&str] = &["pauseAstralVideo"];

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Where the broker keeps things and how fast it moves.
#[derive(Debug, Clone)]
pub struct BrokerConfig {
    /// `<data_dir>/astral/plugins/registry`.
    pub registry_dir: PathBuf,
    /// `<data_dir>/astral/plugins` (`paired.json`, `audit.log`).
    pub data_dir: PathBuf,
    /// Sent as `client_version` when pairing.
    pub client_version: String,
    /// How often the registry is scanned (5 s).
    pub scan_interval: Duration,
    /// First reconnect delay (1 s).
    pub reconnect_initial: Duration,
    /// Longest reconnect delay (30 s).
    pub reconnect_max: Duration,
    /// Down this long → `Unreachable` (30 s).
    pub unreachable_after: Duration,
    /// No byte on the stream for this long → reconnect (45 s; keepalives
    /// come every 15 s).
    pub stream_idle: Duration,
    /// State polling period when the plugin has no stream (2 s).
    pub poll_interval: Duration,
}

impl BrokerConfig {
    /// The production layout under the OS data directory.
    #[must_use]
    pub fn default_paths(client_version: &str) -> Option<Self> {
        let data_dir = dirs::data_dir()?.join("astral").join("plugins");
        Some(Self::with_dirs(registry::default_dir()?, data_dir, client_version))
    }

    /// Production timings with explicit directories.
    #[must_use]
    pub fn with_dirs(registry_dir: PathBuf, data_dir: PathBuf, client_version: &str) -> Self {
        Self {
            registry_dir,
            data_dir,
            client_version: client_version.to_owned(),
            scan_interval: Duration::from_secs(5),
            reconnect_initial: Duration::from_secs(1),
            reconnect_max: Duration::from_secs(30),
            unreachable_after: Duration::from_secs(30),
            stream_idle: Duration::from_secs(45),
            poll_interval: Duration::from_secs(2),
        }
    }
}

/// A plugin's status (`plugin:presence.status`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginStatus {
    /// Paired but not running.
    Absent,
    /// Running; not paired, or paired and not connected yet.
    Discovered,
    /// A pairing code is being shown.
    Pairing,
    /// Live.
    Connected,
    /// Token refused, or the plugin changed type/scopes: reconnect.
    Unauthorized,
    /// Stream down for 30 s.
    Unreachable,
}

/// One callable action and the endpoint implementing it, as the UI and the
/// agent see it (`PluginSummary.endpoints[]`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEndpointInfo {
    /// Action name — what `plugin_action` takes.
    pub action: String,
    /// Path template (`:name` segments are filled from params).
    pub path: String,
    /// `GET` / `POST`.
    pub method: &'static str,
    /// The scope the manifest declares for the endpoint (or the profile's).
    pub scope: Option<String>,
    /// Every scope Astral requires before calling it.
    pub scopes: Vec<String>,
    /// Whether every needed scope was granted.
    pub granted: bool,
    /// Whether the user must confirm it.
    pub confirm: bool,
    /// Always `false`: deprecated endpoints are not listed.
    pub deprecated: bool,
    /// For the generated form.
    pub description: Option<String>,
    /// For the generated form.
    pub body_params: Option<Map<String, Value>>,
}

/// One plugin in `plugins_list`. Never carries a token.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginSummary {
    /// Plugin id.
    pub id: String,
    /// Display name.
    pub name: String,
    /// The type Astral treats it as (declared, or `generic` after a
    /// downgrade).
    #[serde(rename = "type")]
    pub plugin_type: PluginType,
    /// `plugin.type` as declared.
    pub declared_type: String,
    /// Informative version.
    pub version: String,
    /// Status.
    pub status: PluginStatus,
    /// Whether a pairing exists.
    pub paired: bool,
    /// Scopes Astral holds (empty when not paired).
    pub scopes: Vec<String>,
    /// Scopes the plugin offers.
    pub offered_scopes: Vec<String>,
    /// Scopes ticked by default in the pairing dialog.
    pub default_scopes: Vec<String>,
    /// Names of the callable actions (declared, resolvable, not deprecated).
    pub actions: Vec<String>,
    /// The same actions with their endpoint, scopes and confirmation flag.
    pub endpoints: Vec<PluginEndpointInfo>,
    /// Conformance gaps.
    pub gaps: Vec<Gap>,
    /// Epoch **milliseconds** of the pairing.
    pub paired_at: Option<i64>,
    /// A sentence for the user: why it cannot be used right now, or that it
    /// was downgraded to `generic`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// `ai_hints.rendering.accent` when it is a `#rrggbb` colour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    /// Whether `plugin_launch` has a verified executable.
    pub can_launch: bool,
    /// Per-plugin options.
    pub options: BTreeMap<String, Value>,
}

/// `plugin_pair_begin` result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingStarted {
    /// Pass back to `plugin_pair_complete`.
    pub pairing_id: String,
    /// Seconds.
    pub expires_in: u64,
}

/// `plugin:presence` payload.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceEvent {
    /// Plugin id.
    pub plugin_id: String,
    /// Effective type.
    #[serde(rename = "type")]
    pub plugin_type: PluginType,
    /// New status.
    pub status: PluginStatus,
}

/// `plugin:state` payload.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StateEvent {
    /// Plugin id.
    pub plugin_id: String,
    /// Effective type.
    #[serde(rename = "type")]
    pub plugin_type: PluginType,
    /// The canonical state, `null` when gone.
    pub state: Option<Value>,
}

/// `plugin:queue` payload: the body of the SSE `queue` event (SDK C6, same
/// shape as `GET /uadp/v1/queue`), covers inlined.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueEvent {
    /// Plugin id.
    pub plugin_id: String,
    /// Effective type.
    #[serde(rename = "type")]
    pub plugin_type: PluginType,
    /// `{ items, cursor, total? }`.
    pub queue: Value,
}

/// What the broker announces.
#[derive(Debug, Clone, PartialEq)]
pub enum BrokerEvent {
    /// → `plugin:presence`.
    Presence(PresenceEvent),
    /// → `plugin:state`.
    State(StateEvent),
    /// → `plugin:queue`.
    Queue(QueueEvent),
}

#[derive(Debug)]
struct PendingPairing {
    pairing_id: String,
    expires_at: Instant,
    requested: Vec<String>,
}

#[derive(Debug)]
struct Conn {
    generation: u64,
    task: JoinHandle<()>,
}

#[derive(Debug)]
struct Entry {
    registry: Option<RegistryEntry>,
    manifest: Option<Arc<PluginManifest>>,
    gaps: Vec<Gap>,
    effective: PluginType,
    status: PluginStatus,
    error: Option<String>,
    pairing: Option<PendingPairing>,
    last_state: Option<Value>,
    conn: Option<Conn>,
    rate: VecDeque<Instant>,
}

impl Entry {
    fn new(effective: PluginType) -> Self {
        Self {
            registry: None,
            manifest: None,
            gaps: Vec::new(),
            effective,
            status: PluginStatus::Absent,
            error: None,
            pairing: None,
            last_state: None,
            conn: None,
            rate: VecDeque::new(),
        }
    }

    fn stop_conn(&mut self) {
        if let Some(c) = self.conn.take() {
            c.task.abort();
        }
    }
}

struct Inner {
    cfg: BrokerConfig,
    http: reqwest::Client,
    vault: Arc<dyn TokenVault>,
    store: PairedStore,
    audit: AuditLog,
    entries: Mutex<HashMap<String, Entry>>,
    paired: Mutex<BTreeMap<String, PairedRecord>>,
    events: broadcast::Sender<BrokerEvent>,
    generation: AtomicU64,
    scan_lock: tokio::sync::Mutex<()>,
    covers: crate::covers::CoverCache,
}

/// The plugin broker. Cheap to clone.
#[derive(Clone)]
pub struct PluginBroker {
    inner: Arc<Inner>,
}

impl std::fmt::Debug for PluginBroker {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PluginBroker").field("registry_dir", &self.inner.cfg.registry_dir).finish_non_exhaustive()
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, PluginError> {
    tokio::task::spawn_blocking(f).await.map_err(|e| PluginError::Storage(e.to_string()))
}

/// `Ok` when `pid` is alive and (where the platform can tell) owns the
/// listening socket on `port`; the bearer may then be sent there.
fn owner_check(id: &str, pid: u32, port: u16) -> Result<(), PluginError> {
    match registry::port_owner(pid, port) {
        o if o.trusted() => Ok(()),
        registry::Owner::Dead => Err(PluginError::NotRunning(id.to_owned())),
        _ => Err(PluginError::Unreachable {
            plugin: id.to_owned(),
            reason: "the registry's process does not own the port; nothing was sent".to_owned(),
        }),
    }
}

fn subset(needed: &[String], held: &[String]) -> bool {
    needed.iter().all(|n| held.contains(n))
}

impl PluginBroker {
    /// A broker. Loads pairing records; does not scan or connect until
    /// [`PluginBroker::rescan`] / [`PluginBroker::run`].
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] if the HTTP client cannot be built.
    pub fn new(cfg: BrokerConfig, vault: Arc<dyn TokenVault>) -> Result<Self, PluginError> {
        let store = PairedStore::new(cfg.data_dir.join("paired.json"));
        let audit = AuditLog::new(cfg.data_dir.join("audit.log"));
        let paired = store.load();
        let mut entries = HashMap::new();
        for (id, rec) in &paired {
            entries.insert(id.clone(), Entry::new(PluginType::parse(&rec.plugin_type)));
        }
        let (events, _) = broadcast::channel(256);
        Ok(Self {
            inner: Arc::new(Inner {
                cfg,
                http: http_client()?,
                vault,
                store,
                audit,
                entries: Mutex::new(entries),
                paired: Mutex::new(paired),
                events,
                generation: AtomicU64::new(0),
                scan_lock: tokio::sync::Mutex::new(()),
                covers: Mutex::new(HashMap::new()),
            }),
        })
    }

    /// Subscribe to presence and state events.
    #[must_use]
    pub fn subscribe(&self) -> broadcast::Receiver<BrokerEvent> {
        self.inner.events.subscribe()
    }

    /// Scan forever, every `scan_interval`.
    pub async fn run(&self) {
        loop {
            self.rescan().await;
            tokio::time::sleep(self.inner.cfg.scan_interval).await;
        }
    }

    /// Stop every connection (on quit).
    pub fn shutdown(&self) {
        for e in lock(&self.inner.entries).values_mut() {
            e.stop_conn();
        }
    }

    fn client(&self, id: &str, port: u16) -> PluginClient {
        PluginClient::new(self.inner.http.clone(), id, port)
    }

    // ── Events ───────────────────────────────────────────────────────────

    fn emit_presence(&self, id: &str, plugin_type: PluginType, status: PluginStatus) {
        let _ = self.inner.events.send(BrokerEvent::Presence(PresenceEvent {
            plugin_id: id.to_owned(),
            plugin_type,
            status,
        }));
    }

    fn emit_state(&self, id: &str, plugin_type: PluginType, state: Option<Value>) {
        let _ = self.inner.events.send(BrokerEvent::State(StateEvent { plugin_id: id.to_owned(), plugin_type, state }));
    }

    fn emit_queue(&self, id: &str, queue: Value, generation: u64) {
        let t = {
            let entries = lock(&self.inner.entries);
            match entries.get(id) {
                Some(e) if e.conn.as_ref().map(|c| c.generation) == Some(generation) => e.effective,
                _ => return,
            }
        };
        let _ = self.inner.events.send(BrokerEvent::Queue(QueueEvent { plugin_id: id.to_owned(), plugin_type: t, queue }));
    }

    /// Set a status, announcing it when it changed. With `generation`, only
    /// if that connection is still the current one.
    fn set_status(&self, id: &str, status: PluginStatus, generation: Option<u64>, error: Option<String>) -> bool {
        let changed = {
            let mut entries = lock(&self.inner.entries);
            let Some(e) = entries.get_mut(id) else { return false };
            if let Some(g) = generation {
                if e.conn.as_ref().map(|c| c.generation) != Some(g) {
                    return false;
                }
            }
            e.error = error;
            let changed = e.status != status;
            e.status = status;
            changed.then_some(e.effective)
        };
        if let Some(t) = changed {
            self.emit_presence(id, t, status);
        }
        true
    }

    fn set_state(&self, id: &str, state: Option<Value>, generation: Option<u64>) {
        let t = {
            let mut entries = lock(&self.inner.entries);
            let Some(e) = entries.get_mut(id) else { return };
            if let Some(g) = generation {
                if e.conn.as_ref().map(|c| c.generation) != Some(g) {
                    return;
                }
            }
            if e.last_state == state {
                return;
            }
            e.last_state.clone_from(&state);
            e.effective
        };
        self.emit_state(id, t, state);
    }

    fn audit(&self, id: &str, action: &str, via: &str, result: Result<(), &PluginError>) {
        self.inner.audit.record(&AuditLine {
            ts: now_ms(),
            plugin: id.to_owned(),
            tool: format!("plugin:{id}:{action}"),
            via: via.to_owned(),
            ok: result.is_ok(),
            error: result.err().map(|e| e.code().to_owned()),
        });
    }

    // ── Discovery ────────────────────────────────────────────────────────

    /// Scan the registry once: discover, verify, connect paired plugins,
    /// mark vanished ones absent, expire stale pairings.
    pub async fn rescan(&self) {
        let _guard = self.inner.scan_lock.lock().await;
        let dir = self.inner.cfg.registry_dir.clone();
        let scan = blocking(move || registry::scan(&dir)).await.unwrap_or_default();
        for (path, why) in &scan.ignored {
            tracing::debug!(path = %path.display(), %why, "plugins: registry file ignored");
        }

        let seen: HashMap<String, RegistryEntry> = scan.entries.into_iter().map(|e| (e.id.clone(), e)).collect();
        let gone: Vec<String> = lock(&self.inner.entries)
            .iter()
            .filter(|(id, e)| e.registry.is_some() && !seen.contains_key(*id))
            .map(|(id, _)| id.clone())
            .collect();
        for id in gone {
            self.mark_absent(&id);
        }

        for (id, reg) in seen {
            let known = {
                let entries = lock(&self.inner.entries);
                entries.get(&id).is_some_and(|e| {
                    e.manifest.is_some()
                        && e.registry.as_ref().is_some_and(|r| r.pid == reg.pid && r.port == reg.port)
                })
            };
            if !known {
                self.verify(&id, reg).await;
            }
            self.ensure_connected(&id);
        }
        self.expire_pairings();
    }

    /// Fetch and check the manifest of a (new or moved) registry entry.
    async fn verify(&self, id: &str, reg: RegistryEntry) {
        let result = self.client(id, reg.port).manifest(&reg.plugin_type).await;
        let paired = lock(&self.inner.paired).contains_key(id);
        let mut entries = lock(&self.inner.entries);
        let previous = entries.get(id).map(|e| e.status);
        match result {
            Ok(m) => {
                let gaps = conformance(&m);
                let effective = effective_type(&m, &gaps);
                let e = entries.entry(id.to_owned()).or_insert_with(|| Entry::new(effective));
                if e.registry.as_ref().is_some_and(|r| r.port != reg.port || r.pid != reg.pid) {
                    e.stop_conn();
                    e.pairing = None;
                }
                e.registry = Some(reg);
                e.manifest = Some(Arc::new(m));
                e.gaps = gaps;
                e.effective = effective;
                e.error = None;
                if e.pairing.is_none() && !matches!(e.status, PluginStatus::Unauthorized) {
                    e.status = PluginStatus::Discovered;
                }
                let status = e.status;
                drop(entries);
                if previous != Some(status) {
                    self.emit_presence(id, effective, status);
                }
            }
            Err(PluginError::UnsupportedProtocol { protocol, .. }) => {
                let e = entries.entry(id.to_owned()).or_insert_with(|| Entry::new(PluginType::parse(&reg.plugin_type)));
                e.stop_conn();
                e.manifest = None;
                e.registry = Some(reg);
                e.status = PluginStatus::Discovered;
                e.error = Some(format!("speaks {protocol}, which this version of Astral does not support"));
                let t = e.effective;
                drop(entries);
                if previous != Some(PluginStatus::Discovered) {
                    self.emit_presence(id, t, PluginStatus::Discovered);
                }
            }
            Err(err) => {
                tracing::debug!(%id, error = %err, "plugins: manifest check failed");
                if paired {
                    let e = entries.entry(id.to_owned()).or_insert_with(|| Entry::new(PluginType::parse(&reg.plugin_type)));
                    e.stop_conn();
                    e.manifest = None;
                    e.registry = Some(reg);
                    e.status = PluginStatus::Unreachable;
                    e.error = Some(err.to_string());
                    let t = e.effective;
                    drop(entries);
                    if previous != Some(PluginStatus::Unreachable) {
                        self.emit_presence(id, t, PluginStatus::Unreachable);
                    }
                } else if let Some(e) = entries.remove(id) {
                    // It was listed and is now garbage: unlist it.
                    let t = e.effective;
                    drop(entries);
                    self.emit_presence(id, t, PluginStatus::Absent);
                }
            }
        }
    }

    fn mark_absent(&self, id: &str) {
        let paired = lock(&self.inner.paired).contains_key(id);
        let (t, had_state) = {
            let mut entries = lock(&self.inner.entries);
            let Some(e) = entries.get_mut(id) else { return };
            e.stop_conn();
            e.registry = None;
            e.pairing = None;
            e.status = PluginStatus::Absent;
            let had_state = e.last_state.take().is_some();
            let t = e.effective;
            if !paired {
                entries.remove(id);
            }
            (t, had_state)
        };
        if had_state {
            self.emit_state(id, t, None);
        }
        self.emit_presence(id, t, PluginStatus::Absent);
    }

    /// Who owns `port` for the entry's registry pid; [`registry::Owner::Dead`]
    /// when the entry has no registry file any more.
    fn registry_owner(&self, id: &str, port: u16) -> registry::Owner {
        let pid = lock(&self.inner.entries).get(id).and_then(|e| e.registry.as_ref()).map(|r| r.pid);
        pid.map_or(registry::Owner::Dead, |pid| registry::port_owner(pid, port))
    }

    /// [`Self::mark_absent`] for the connection `generation`, unless a newer
    /// connection has replaced it meanwhile.
    fn mark_absent_if_current(&self, id: &str, generation: u64) {
        let current = lock(&self.inner.entries).get(id).is_some_and(|e| e.conn.as_ref().map(|c| c.generation) == Some(generation));
        if current {
            self.mark_absent(id);
        }
    }

    fn expire_pairings(&self) {
        let now = Instant::now();
        let expired: Vec<(String, PluginType)> = {
            let mut entries = lock(&self.inner.entries);
            entries
                .iter_mut()
                .filter(|(_, e)| e.pairing.as_ref().is_some_and(|p| p.expires_at <= now))
                .map(|(id, e)| {
                    e.pairing = None;
                    e.status = PluginStatus::Discovered;
                    (id.clone(), e.effective)
                })
                .collect()
        };
        for (id, t) in expired {
            self.emit_presence(&id, t, PluginStatus::Discovered);
        }
    }

    /// Start the connection of a paired, present, verified plugin if it is
    /// not running.
    fn ensure_connected(&self, id: &str) {
        let Some(rec) = lock(&self.inner.paired).get(id).cloned() else { return };
        let generation = self.inner.generation.fetch_add(1, Ordering::Relaxed) + 1;
        let mut entries = lock(&self.inner.entries);
        let Some(e) = entries.get_mut(id) else { return };
        let (Some(reg), Some(m)) = (e.registry.clone(), e.manifest.clone()) else { return };
        if e.conn.is_some() || e.pairing.is_some() || e.status == PluginStatus::Unauthorized {
            return;
        }
        if rec.plugin_type != m.plugin.plugin_type || !subset(&rec.scopes, &m.auth.scopes) {
            e.status = PluginStatus::Unauthorized;
            e.error = Some("the plugin changed its type or scopes since it was paired; reconnect it".into());
            let t = e.effective;
            drop(entries);
            self.emit_presence(id, t, PluginStatus::Unauthorized);
            return;
        }
        let weak = Arc::downgrade(&self.inner);
        let task = tokio::spawn(connection(weak, id.to_owned(), reg.port, m, rec.scopes, generation));
        e.conn = Some(Conn { generation, task });
    }

    // ── Pairing ──────────────────────────────────────────────────────────

    /// The scopes ticked by default for `m` (§6.1): the profile's defaults
    /// the plugin offers; for `generic`, everything it offers.
    fn default_scopes(m: &PluginManifest) -> Vec<String> {
        let p = m.declared_type().profile();
        if p.plugin_type == PluginType::Generic {
            return m.auth.scopes.clone();
        }
        m.auth.scopes.iter().filter(|s| p.default_scopes.contains(&s.as_str())).cloned().collect()
    }

    /// Ask the plugin to show a pairing code.
    ///
    /// `scopes`: what to request (defaults to the type's default scopes the
    /// plugin offers); must be offered by the plugin.
    ///
    /// # Errors
    ///
    /// Unknown/absent plugin, unsupported protocol, invalid scopes, or the
    /// plugin's refusal (`pairing_in_progress`, `pairing_disabled`).
    pub async fn pair_begin(&self, id: &str, scopes: Option<Vec<String>>) -> Result<PairingStarted, PluginError> {
        let (port, m) = self.present(id)?;
        let requested = scopes.unwrap_or_else(|| Self::default_scopes(&m));
        if requested.is_empty() || !subset(&requested, &m.auth.scopes) {
            return Err(PluginError::InvalidParams("request at least one scope the plugin offers".into()));
        }
        let result = self.client(id, port).pair_begin(&requested, &self.inner.cfg.client_version).await;
        self.audit(id, "pair.begin", "ui", result.as_ref().map(|_| ()));
        let begin = result?;
        let ttl = Duration::from_secs(begin.expires_in).min(PAIRING_MAX);
        {
            let mut entries = lock(&self.inner.entries);
            let e = entries.get_mut(id).ok_or_else(|| PluginError::NotRunning(id.to_owned()))?;
            e.pairing = Some(PendingPairing {
                pairing_id: begin.pairing_id.clone(),
                expires_at: Instant::now() + ttl,
                requested,
            });
        }
        self.set_status(id, PluginStatus::Pairing, None, None);
        Ok(PairingStarted { pairing_id: begin.pairing_id, expires_in: ttl.as_secs() })
    }

    /// Send the code the user typed; on success the token goes to the
    /// keychain and the plugin connects.
    ///
    /// `scopes`: what the user approved, a subset of what `pair_begin`
    /// requested. Astral enforces `granted ∩ approved`.
    ///
    /// # Errors
    ///
    /// No such pairing, expired, wrong code (`code_invalid` with
    /// `attempts_left`), or storage failure.
    pub async fn pair_complete(
        &self,
        id: &str,
        pairing_id: &str,
        code: &str,
        scopes: Vec<String>,
    ) -> Result<PluginSummary, PluginError> {
        let (port, m) = self.present(id)?;
        let requested = {
            let entries = lock(&self.inner.entries);
            let p = entries
                .get(id)
                .and_then(|e| e.pairing.as_ref())
                .filter(|p| p.pairing_id == pairing_id)
                .ok_or_else(|| PluginError::Pairing("no such pairing in progress; start again".into()))?;
            if p.expires_at <= Instant::now() {
                drop(entries);
                self.cancel_pairing(id);
                return Err(PluginError::Pairing("the pairing expired; start again".into()));
            }
            p.requested.clone()
        };
        if scopes.is_empty() || !subset(&scopes, &requested) {
            return Err(PluginError::InvalidParams("approve at least one of the requested scopes".into()));
        }

        let result = self.client(id, port).pair_complete(pairing_id, code).await;
        let granted = match result {
            Ok(g) => g,
            Err(err) => {
                self.audit(id, "pair.complete", "ui", Err(&err));
                if let PluginError::Remote { code, attempts_left, .. } = &err {
                    let fatal = code == "pairing_expired" || *attempts_left == Some(0) || code != "code_invalid";
                    if fatal {
                        self.cancel_pairing(id);
                    }
                }
                return Err(err);
            }
        };

        let scopes: Vec<String> = scopes.into_iter().filter(|s| granted.scopes.contains(s)).collect();
        let vault = Arc::clone(&self.inner.vault);
        let token = granted.token;
        let stored = {
            let id = id.to_owned();
            let token = token.clone();
            blocking(move || vault.set(&id, &token)).await.and_then(|r| r)
        };
        if let Err(err) = stored {
            // Do not leave a live token behind that nobody holds.
            let _ = self.client(id, port).unpair(&token).await;
            self.cancel_pairing(id);
            self.audit(id, "pair.complete", "ui", Err(&err));
            return Err(err);
        }
        drop(token);

        let exe = lock(&self.inner.entries).get(id).and_then(|e| e.registry.as_ref()).and_then(|r| r.exe.clone());
        let saved = {
            let mut paired = lock(&self.inner.paired);
            let options = paired.get(id).map(|r| r.options.clone()).unwrap_or_default();
            paired.insert(
                id.to_owned(),
                PairedRecord {
                    id: id.to_owned(),
                    name: m.service_name.clone(),
                    plugin_type: m.plugin.plugin_type.clone(),
                    instance_id: granted.plugin_instance_id,
                    scopes,
                    paired_at: now_secs(),
                    exe,
                    options,
                },
            );
            paired.clone()
        };
        let store = self.inner.store.clone();
        blocking(move || store.save(&saved)).await.and_then(|r| r)?;

        {
            let mut entries = lock(&self.inner.entries);
            if let Some(e) = entries.get_mut(id) {
                e.pairing = None;
                e.stop_conn();
                e.status = PluginStatus::Discovered;
                e.error = None;
            }
        }
        self.audit(id, "pair.complete", "ui", Ok(()));
        let t = lock(&self.inner.entries).get(id).map_or(PluginType::Generic, |e| e.effective);
        self.emit_presence(id, t, PluginStatus::Discovered);
        self.ensure_connected(id);
        self.summary(id)
    }

    fn cancel_pairing(&self, id: &str) {
        let had = lock(&self.inner.entries).get_mut(id).and_then(|e| e.pairing.take()).is_some();
        if had {
            self.set_status(id, PluginStatus::Discovered, None, None);
        }
    }

    /// Forget a plugin: `DELETE /uadp/v1/pair` (best-effort), keychain entry
    /// and pairing record removed. Audit lines stay.
    ///
    /// # Errors
    ///
    /// Unknown plugin or a storage failure.
    pub async fn revoke(&self, id: &str) -> Result<(), PluginError> {
        if !valid_plugin_id(id) {
            return Err(PluginError::UnknownPlugin(id.to_owned()));
        }
        let is_paired = lock(&self.inner.paired).contains_key(id);
        let port = {
            let entries = lock(&self.inner.entries);
            if !entries.contains_key(id) && !is_paired {
                return Err(PluginError::UnknownPlugin(id.to_owned()));
            }
            // Best-effort unpair sends the bearer: only to a verified owner.
            entries
                .get(id)
                .and_then(|e| e.registry.as_ref())
                .filter(|r| owner_check(id, r.pid, r.port).is_ok())
                .map(|r| r.port)
        };
        let vault = Arc::clone(&self.inner.vault);
        let token = {
            let id = id.to_owned();
            blocking(move || vault.get(&id)).await.and_then(|r| r).ok().flatten()
        };
        if let (Some(port), Some(token)) = (port, token) {
            if let Err(e) = self.client(id, port).unpair(&token).await {
                tracing::debug!(%id, error = %e, "plugins: best-effort unpair failed");
            }
        }
        let vault = Arc::clone(&self.inner.vault);
        let deleted = {
            let id = id.to_owned();
            blocking(move || vault.delete(&id)).await.and_then(|r| r)
        };
        let saved = {
            let mut paired = lock(&self.inner.paired);
            paired.remove(id);
            paired.clone()
        };
        let store = self.inner.store.clone();
        let result = deleted.and(blocking(move || store.save(&saved)).await.and_then(|r| r));
        self.audit(id, "revoke", "ui", result.as_ref().copied());

        let (t, running, had_state) = {
            let mut entries = lock(&self.inner.entries);
            match entries.get_mut(id) {
                Some(e) => {
                    e.stop_conn();
                    e.pairing = None;
                    e.error = None;
                    let had_state = e.last_state.take().is_some();
                    let running = e.registry.is_some() && e.manifest.is_some();
                    let t = e.effective;
                    if running {
                        e.status = PluginStatus::Discovered;
                    } else {
                        entries.remove(id);
                    }
                    (t, running, had_state)
                }
                None => (PluginType::Generic, false, false),
            }
        };
        if had_state {
            self.emit_state(id, t, None);
        }
        self.emit_presence(id, t, if running { PluginStatus::Discovered } else { PluginStatus::Absent });
        result
    }

    // ── Reading ──────────────────────────────────────────────────────────

    /// Port and manifest of a running, verified plugin.
    ///
    /// Every caller sends something to `127.0.0.1:<port>` next (the pairing
    /// code, or the bearer), so this is where the registry's pid is checked:
    /// alive and owning the listening socket, or the port may be squatted.
    fn present(&self, id: &str) -> Result<(u16, Arc<PluginManifest>), PluginError> {
        let (pid, port, m) = {
            let entries = lock(&self.inner.entries);
            let e = entries.get(id).ok_or_else(|| PluginError::UnknownPlugin(id.to_owned()))?;
            let reg = e.registry.as_ref().ok_or_else(|| PluginError::NotRunning(id.to_owned()))?;
            let m = e.manifest.clone().ok_or_else(|| {
                PluginError::Contract(e.error.clone().unwrap_or_else(|| format!("{id} has no valid manifest")))
            })?;
            (reg.pid, reg.port, m)
        };
        owner_check(id, pid, port)?;
        Ok((port, m))
    }

    /// Every plugin: discovered, pairing, connected, and paired-but-absent.
    #[must_use]
    pub fn list(&self) -> Vec<PluginSummary> {
        let mut ids: Vec<String> = lock(&self.inner.entries).keys().cloned().collect();
        for id in lock(&self.inner.paired).keys() {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        ids.sort();
        ids.iter().filter_map(|id| self.summary(id).ok()).collect()
    }

    /// One plugin's summary.
    ///
    /// # Errors
    ///
    /// [`PluginError::UnknownPlugin`].
    pub fn summary(&self, id: &str) -> Result<PluginSummary, PluginError> {
        let rec = lock(&self.inner.paired).get(id).cloned();
        let entries = lock(&self.inner.entries);
        let e = entries.get(id);
        if e.is_none() && rec.is_none() {
            return Err(PluginError::UnknownPlugin(id.to_owned()));
        }
        let m = e.and_then(|e| e.manifest.clone());
        let reg = e.and_then(|e| e.registry.as_ref());
        let held: Vec<String> = rec.as_ref().map(|r| r.scopes.clone()).unwrap_or_default();
        let endpoints: Vec<PluginEndpointInfo> = m
            .as_ref()
            .map(|m| {
                m.actions
                    .iter()
                    .filter_map(|a| m.resolve(a))
                    .filter(|r| !r.deprecated)
                    .map(|r| PluginEndpointInfo {
                        granted: rec.is_some() && subset(&r.scopes, &held),
                        scope: r.scopes.last().cloned(),
                        action: r.name,
                        path: r.path,
                        method: r.method.as_str(),
                        scopes: r.scopes,
                        confirm: r.confirm,
                        deprecated: false,
                        description: r.description,
                        body_params: r.body_params,
                    })
                    .collect()
            })
            .unwrap_or_default();
        let actions = endpoints.iter().map(|e| e.action.clone()).collect();
        let effective = e.map_or_else(|| PluginType::parse(&declared_type_of(m.as_deref(), reg, rec.as_ref())), |e| e.effective);
        let message = e.and_then(|e| e.error.clone()).or_else(|| {
            let downgraded = m.as_ref().is_some_and(|m| m.declared_type() != effective);
            downgraded.then(|| {
                let missing: Vec<&str> =
                    e.map(|e| e.gaps.iter().filter(|g| g.required).filter_map(|g| g.action.as_deref()).collect()).unwrap_or_default();
                format!("does not implement {}; shown as a generic plugin", missing.join(", "))
            })
        });
        let accent = m.as_ref().and_then(|m| {
            let a = m.ai_hints.extra.get("rendering")?.get("accent")?.as_str()?;
            let ok = a.len() == 7 && a.starts_with('#') && a[1..].chars().all(|c| c.is_ascii_hexdigit());
            ok.then(|| a.to_owned())
        });
        let declared_type = declared_type_of(m.as_deref(), reg, rec.as_ref());
        let name = m
            .as_ref()
            .map(|m| m.service_name.clone())
            .or_else(|| reg.map(|r| r.name.clone()).filter(|n| !n.is_empty()))
            .or_else(|| rec.as_ref().map(|r| r.name.clone()).filter(|n| !n.is_empty()))
            .unwrap_or_else(|| id.to_owned());
        Ok(PluginSummary {
            id: id.to_owned(),
            name,
            plugin_type: effective,
            declared_type,
            version: reg.map(|r| r.version.clone()).unwrap_or_default(),
            status: e.map_or(PluginStatus::Absent, |e| e.status),
            paired: rec.is_some(),
            scopes: held,
            offered_scopes: m.as_ref().map(|m| m.auth.scopes.clone()).unwrap_or_default(),
            default_scopes: m.as_deref().map(Self::default_scopes).unwrap_or_default(),
            actions,
            endpoints,
            gaps: e.map(|e| e.gaps.clone()).unwrap_or_default(),
            paired_at: rec.as_ref().map(|r| r.paired_at.saturating_mul(1000)),
            message,
            accent,
            can_launch: rec.as_ref().is_some_and(|r| r.exe.is_some()),
            options: rec.map(|r| r.options).unwrap_or_default(),
        })
    }

    /// The last canonical state received. Never blocks on the plugin.
    ///
    /// # Errors
    ///
    /// [`PluginError::UnknownPlugin`].
    pub fn state(&self, id: &str) -> Result<Option<Value>, PluginError> {
        let is_paired = lock(&self.inner.paired).contains_key(id);
        match lock(&self.inner.entries).get(id) {
            Some(e) => Ok(e.last_state.clone()),
            None if is_paired => Ok(None),
            None => Err(PluginError::UnknownPlugin(id.to_owned())),
        }
    }

    /// The last state, wrapped as untrusted, for a model's context. `None`
    /// when there is none.
    #[must_use]
    pub fn state_for_llm(&self, id: &str) -> Option<String> {
        let state = self.state(id).ok()??;
        Some(untrusted::wrap(&format!("the current state of local plugin {id}"), &state.to_string()))
    }

    /// Wrap an action result for a model.
    #[must_use]
    pub fn wrap_for_llm(id: &str, action: &str, value: &Value) -> String {
        untrusted::wrap(&format!("the result of {action} from local plugin {id}"), &value.to_string())
    }

    /// Recent audit lines of a plugin, newest first.
    #[must_use]
    pub fn audit_lines(&self, id: &str, limit: usize) -> Vec<AuditLine> {
        self.inner.audit.read(Some(id), limit)
    }

    // ── Acting ───────────────────────────────────────────────────────────

    /// Run `action` on a paired plugin. `via` is who asked (`ui`, `chat`,
    /// `mcp:<client>`), for the audit log.
    ///
    /// # Errors
    ///
    /// Anything refused before sending (not paired, not running,
    /// unauthorized, unknown action, scope missing, invalid params, rate
    /// limited) or the plugin's own error.
    ///
    /// `action` may also be an endpoint path (`/uadp/v1/export`) when exactly
    /// one callable action lives there; it is translated to that action's
    /// name, so scopes and confirmation still apply.
    pub async fn action(&self, id: &str, action: &str, params: Value, via: &str) -> Result<Value, PluginError> {
        let name = self.canonical_action(id, action);
        let result = self.action_inner(id, &name, params).await;
        self.audit(id, &name, via, result.as_ref().map(|_| ()));
        result
    }

    fn canonical_action(&self, id: &str, action: &str) -> String {
        if !action.starts_with('/') {
            return action.to_owned();
        }
        let Ok((_, m)) = self.present(id) else { return action.to_owned() };
        let mut names: Vec<String> = m
            .actions
            .iter()
            .filter_map(|a| m.resolve(a))
            .filter(|r| !r.deprecated && r.path == action)
            .map(|r| r.name)
            .collect();
        names.dedup();
        if names.len() == 1 {
            names.remove(0)
        } else {
            action.to_owned()
        }
    }

    async fn action_inner(&self, id: &str, action: &str, params: Value) -> Result<Value, PluginError> {
        let rec = lock(&self.inner.paired).get(id).cloned();
        let rec = rec.ok_or_else(|| {
            if lock(&self.inner.entries).contains_key(id) {
                PluginError::NotPaired(id.to_owned())
            } else {
                PluginError::UnknownPlugin(id.to_owned())
            }
        })?;
        let (port, m) = self.present(id)?;
        let (status, last_state) = {
            let entries = lock(&self.inner.entries);
            let e = entries.get(id).ok_or_else(|| PluginError::NotRunning(id.to_owned()))?;
            (e.status, e.last_state.clone())
        };
        if status == PluginStatus::Unauthorized {
            return Err(PluginError::Unauthorized(id.to_owned()));
        }
        let resolved = m
            .resolve(action)
            .filter(|r| !r.deprecated)
            .ok_or_else(|| PluginError::UnknownAction { plugin: id.to_owned(), action: action.to_owned() })?;
        if let Some(missing) = resolved.scopes.iter().find(|s| !rec.scopes.contains(s)) {
            return Err(PluginError::ScopeMissing { needed: missing.clone() });
        }
        let mut params = match params {
            Value::Null => Map::new(),
            Value::Object(o) => o,
            _ => return Err(PluginError::InvalidParams("params must be an object".into())),
        };
        if action == "playback.control" && matches!(m.declared_type(), PluginType::Music | PluginType::Video) {
            check_control(&m, &params, last_state.as_ref())?;
        }
        let path = fill_path(&resolved.path, &mut params)?;
        self.wait_rate(id).await?;

        let vault = Arc::clone(&self.inner.vault);
        let token = {
            let id = id.to_owned();
            blocking(move || vault.get(&id)).await??
        }
        .ok_or_else(|| PluginError::NotPaired(id.to_owned()))?;

        let client = self.client(id, port);
        let query = if resolved.method == Method::Get { query_of(&params, &m)? } else { Vec::new() };
        let body = (resolved.method == Method::Post).then_some(Value::Object(params));
        let mut result = client.request(resolved.method, &path, &query, body.as_ref(), &token).await;
        // A `429` means the plugin did nothing, so one retry is safe even for
        // a mutation; only when the wait is short enough to be invisible.
        if let Err(PluginError::Remote { status: 429, retry_after_ms: Some(ms), .. }) = &result {
            if *ms <= RETRY_429_MAX_MS {
                tokio::time::sleep(Duration::from_millis(*ms + 10)).await;
                self.record_request(id);
                result = client.request(resolved.method, &path, &query, body.as_ref(), &token).await;
            }
        }
        match result {
            Err(PluginError::Unauthorized(p)) => {
                self.unauthorized(id);
                Err(PluginError::Unauthorized(p))
            }
            Ok(mut v) => {
                crate::covers::inline(&client, &token, &self.inner.covers, &|| self.take_rate_below(id, COVER_RATE).is_ok(), &mut v).await;
                self.maybe_update_state(id, &m, &resolved, &v);
                Ok(v)
            }
            Err(e) => Err(e),
        }
    }

    fn unauthorized(&self, id: &str) {
        if let Some(e) = lock(&self.inner.entries).get_mut(id) {
            e.stop_conn();
        }
        self.set_status(id, PluginStatus::Unauthorized, None, Some("the plugin no longer accepts Astral's token".into()));
    }

    /// A mutation that answers with the new canonical state updates the
    /// cache right away (the stream will repeat it).
    fn maybe_update_state(&self, id: &str, m: &PluginManifest, r: &ResolvedAction, v: &Value) {
        let Some(t) = m.declared_type().profile().state_type else { return };
        if r.method == Method::Post && v.get("uadp_type").and_then(Value::as_str) == Some(t) {
            self.set_state(id, Some(v.clone()), None);
        }
    }

    /// Count a request the plugin will count (stream open, state poll)
    /// without refusing it.
    fn record_request(&self, id: &str) {
        if let Some(e) = lock(&self.inner.entries).get_mut(id) {
            e.rate.push_back(Instant::now());
            if e.rate.len() > RATE_PER_SEC * 4 {
                e.rate.pop_front();
            }
        }
    }

    /// Take an action slot, waiting (once, at most a second) for the oldest
    /// request to leave the window rather than failing a short burst.
    async fn wait_rate(&self, id: &str) -> Result<(), PluginError> {
        if self.take_rate(id).is_ok() {
            return Ok(());
        }
        let wait = lock(&self.inner.entries)
            .get(id)
            .and_then(|e| e.rate.front().copied())
            .map_or(Duration::ZERO, |t| Duration::from_secs(1).saturating_sub(t.elapsed()));
        tokio::time::sleep(wait + Duration::from_millis(5)).await;
        self.take_rate(id)
    }

    fn take_rate(&self, id: &str) -> Result<(), PluginError> {
        self.take_rate_below(id, RATE_PER_SEC)
    }

    /// Spend one request of the per-plugin budget if fewer than `limit` were
    /// spent in the last second.
    fn take_rate_below(&self, id: &str, limit: usize) -> Result<(), PluginError> {
        let mut entries = lock(&self.inner.entries);
        let e = entries.get_mut(id).ok_or_else(|| PluginError::NotRunning(id.to_owned()))?;
        let now = Instant::now();
        while e.rate.front().is_some_and(|t| now.duration_since(*t) >= Duration::from_secs(1)) {
            e.rate.pop_front();
        }
        if e.rate.len() >= limit {
            return Err(PluginError::RateLimited(id.to_owned()));
        }
        e.rate.push_back(now);
        Ok(())
    }

    /// Open a paired plugin that is not running, with the executable that was
    /// verified when it was paired. A running plugin is left alone.
    ///
    /// # Errors
    ///
    /// Not paired, no verified executable, or the spawn failed.
    pub async fn launch(&self, id: &str) -> Result<(), PluginError> {
        let rec = lock(&self.inner.paired).get(id).cloned();
        let rec = rec.ok_or_else(|| PluginError::NotPaired(id.to_owned()))?;
        if lock(&self.inner.entries).get(id).is_some_and(|e| e.registry.is_some()) {
            return Ok(());
        }
        let exe = rec
            .exe
            .ok_or_else(|| PluginError::Launch(format!("Astral does not know where {id} is installed yet")))?;
        let result = blocking(move || spawn_detached(&exe)).await.and_then(|r| r);
        self.audit(id, "launch", "ui", result.as_ref().copied());
        result
    }

    /// Set a per-plugin option (`pauseAstralVideo`: bool).
    ///
    /// # Errors
    ///
    /// Not paired, unknown option or wrong type, storage failure.
    pub async fn set_option(&self, id: &str, key: &str, value: Value) -> Result<(), PluginError> {
        if !OPTIONS.contains(&key) {
            return Err(PluginError::InvalidParams(format!("unknown option {key}")));
        }
        if !value.is_boolean() {
            return Err(PluginError::InvalidParams(format!("{key} is a boolean")));
        }
        let saved = {
            let mut paired = lock(&self.inner.paired);
            let rec = paired.get_mut(id).ok_or_else(|| PluginError::NotPaired(id.to_owned()))?;
            rec.options.insert(key.to_owned(), value);
            paired.clone()
        };
        let store = self.inner.store.clone();
        blocking(move || store.save(&saved)).await?
    }
}

fn declared_type_of(m: Option<&PluginManifest>, reg: Option<&RegistryEntry>, rec: Option<&PairedRecord>) -> String {
    m.map(|m| m.plugin.plugin_type.clone())
        .or_else(|| reg.map(|r| r.plugin_type.clone()))
        .or_else(|| rec.map(|r| r.plugin_type.clone()))
        .unwrap_or_default()
}

/// Fill `:name` segments from `params` (removing them). Values must be ids:
/// `[A-Za-z0-9._:~-]`, 1–512 characters, not `.`/`..`.
fn fill_path(template: &str, params: &mut Map<String, Value>) -> Result<String, PluginError> {
    let mut out = Vec::new();
    for seg in template.split('/') {
        if let Some(name) = seg.strip_prefix(':') {
            let v = params.remove(name).ok_or_else(|| PluginError::InvalidParams(format!("{name} is required")))?;
            let s = match &v {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => return Err(PluginError::InvalidParams(format!("{name} must be an id"))),
            };
            let ok = (1..=512).contains(&s.len())
                && s != "."
                && s != ".."
                && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '~' | '-'));
            if !ok {
                return Err(PluginError::InvalidParams(format!("{name} is not a valid id")));
            }
            out.push(s);
        } else {
            out.push(seg.to_owned());
        }
    }
    Ok(out.join("/"))
}

/// Query pairs for a `GET`: scalars only; `limit` bounded by the manifest's
/// `max_page_size` (≤ 200).
fn query_of(params: &Map<String, Value>, m: &PluginManifest) -> Result<Vec<(String, String)>, PluginError> {
    let max_page = m.pagination.as_ref().and_then(|p| p.max_page_size).map_or(PAGE_MAX, u64::from).min(PAGE_MAX);
    let mut q = Vec::new();
    for (k, v) in params {
        let s = match v {
            Value::String(s) => s.clone(),
            Value::Bool(b) => b.to_string(),
            Value::Number(n) if k == "limit" => {
                let n = n.as_u64().filter(|n| *n >= 1).ok_or_else(|| PluginError::InvalidParams("limit".into()))?;
                n.min(max_page).to_string()
            }
            Value::Number(n) => n.to_string(),
            Value::Null => continue,
            _ => return Err(PluginError::InvalidParams(format!("{k} must be a string, number or boolean"))),
        };
        if s.len() > 2048 {
            return Err(PluginError::InvalidParams(format!("{k} is too long")));
        }
        q.push((k.clone(), s));
    }
    Ok(q)
}

/// `playback.control` sanity (§6.2, §8.1, SDK C8/C9): the verb must be one of the type's
/// and, if the manifest enumerates verbs, one it declares; `volume` within
/// `0..=1`; `seek` within `[0, duration]`; `shuffle` with a boolean `on`; `repeat`
/// with `mode` one of `off|all|one`.
/// The agent's per-step limits (+0.20 volume, ≤ 5 `next` per turn) are the
/// agent's (Phase D); these are the floor for every caller.
fn check_control(m: &PluginManifest, params: &Map<String, Value>, last: Option<&Value>) -> Result<(), PluginError> {
    let bad = |s: &str| Err(PluginError::InvalidParams(s.to_owned()));
    let Some(verb) = params.get("action").and_then(Value::as_str) else {
        return bad("action is required");
    };
    let p = m.declared_type().profile();
    if !p.required_verbs.contains(&verb) && !p.optional_verbs.contains(&verb) {
        return bad("unknown playback action");
    }
    if let Some(declared) = m.control_verbs() {
        if !declared.iter().any(|v| v == verb) {
            return Err(PluginError::UnknownAction { plugin: m.service_id.clone(), action: format!("playback.control {verb}") });
        }
    }
    match verb {
        "volume" => {
            let v = params.get("value").and_then(Value::as_f64);
            if !v.is_some_and(|v| (0.0..=1.0).contains(&v)) {
                return bad("volume value must be between 0 and 1");
            }
        }
        "seek" => {
            let pos = params.get("position_s").and_then(Value::as_f64);
            let Some(pos) = pos.filter(|p| p.is_finite() && *p >= 0.0) else {
                return bad("position_s must be a non-negative number");
            };
            let duration = last.and_then(PlaybackState::from_value).and_then(|s| s.duration_s());
            if duration.is_some_and(|d| pos > d) {
                return bad("position_s is past the end of the item");
            }
        }
        // SDK §7 (C8): `{ "action": "shuffle", "on": bool }`, `{ "action": "repeat", "mode": "off|all|one" }`.
        "shuffle" if !params.get("on").is_some_and(Value::is_boolean) => {
            return bad("shuffle needs on: true or false");
        }
        "repeat" if !matches!(params.get("mode").and_then(Value::as_str), Some("off" | "all" | "one")) => {
            return bad("repeat mode must be off, all or one");
        }
        _ => {}
    }
    Ok(())
}

/// Start `exe` detached. On macOS an executable inside a bundle is opened
/// through `open` so the app starts as an app (Dock, activation).
fn spawn_detached(exe: &str) -> Result<(), PluginError> {
    use std::process::{Command, Stdio};
    let path = std::path::Path::new(exe);
    if !path.is_absolute() || !path.is_file() {
        return Err(PluginError::Launch(format!("{exe} is not an installed executable")));
    }
    let mut cmd = if cfg!(target_os = "macos") {
        match exe.find(".app/Contents/MacOS/") {
            Some(i) => {
                let mut c = Command::new("/usr/bin/open");
                c.arg(&exe[..i + 4]);
                c
            }
            None => Command::new(path),
        }
    } else {
        Command::new(path)
    };
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| PluginError::Launch(format!("could not start {exe}: {e}")))?;
    // Reap it whenever it exits so no zombie is left behind.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

// ── The connection task ──────────────────────────────────────────────────

enum StreamEnd {
    /// Dropped or failed: reconnect.
    Retry,
    /// The token was refused: stop.
    Unauthorized,
    /// `bye`: the app is quitting.
    Bye,
}

/// One paired plugin's connection: `GET /state`, then the SSE stream (or
/// polling every 2 s without one), reconnecting with backoff until aborted.
///
/// Holds only a `Weak` to the broker, so a dropped broker ends it. The token
/// is read from the keychain once per connection (it cannot change without a
/// new pairing, which starts a new connection).
async fn connection(weak: Weak<Inner>, id: String, port: u16, m: Arc<PluginManifest>, scopes: Vec<String>, generation: u64) {
    let profile = m.declared_type().profile();
    let can_read = profile.read_scope.is_none_or(|s| scopes.iter().any(|x| x == s));
    let state_event = profile.state_event;

    let token = {
        let Some(inner) = weak.upgrade() else { return };
        let broker = PluginBroker { inner };
        // Generic (no state) or no read scope: nothing to stream; paired and
        // present is connected.
        if state_event.is_none() || !can_read {
            broker.set_status(&id, PluginStatus::Connected, Some(generation), None);
            return;
        }
        let vault = Arc::clone(&broker.inner.vault);
        let key = id.clone();
        match blocking(move || vault.get(&key)).await {
            Ok(Ok(Some(t))) => t,
            Ok(Ok(None)) => {
                broker.set_status(&id, PluginStatus::Unauthorized, Some(generation), Some("no token in the keychain; reconnect it".into()));
                return;
            }
            _ => {
                broker.set_status(&id, PluginStatus::Unreachable, Some(generation), Some("the keychain is unavailable".into()));
                return;
            }
        }
    };

    let mut backoff: Option<Duration> = None;
    let mut down_since: Option<Instant> = None;
    loop {
        let Some(inner) = weak.upgrade() else { return };
        let broker = PluginBroker { inner };
        let cfg = broker.inner.cfg.clone();
        let client = broker.client(&id, port);

        // Dead pid: stop now. Live pid not owning the port: back off, send nothing.
        let owner = broker.registry_owner(&id, port);
        if owner == registry::Owner::Dead {
            broker.mark_absent_if_current(&id, generation);
            return;
        }
        if !owner.trusted() {
            broker.set_status(&id, PluginStatus::Unreachable, Some(generation), Some("the registry's process does not own the port".into()));
            let delay = backoff.map_or(cfg.reconnect_initial, |d| (d * 2).min(cfg.reconnect_max));
            backoff = Some(delay);
            drop(broker);
            tokio::time::sleep(delay).await;
            continue;
        }

        broker.record_request(&id);
        let mut first = fetch_state(&client, &m, &token).await;
        if let Ok(Some(state)) = &mut first {
            crate::covers::inline(&client, &token, &broker.inner.covers, &|| broker.take_rate_below(&id, COVER_RATE).is_ok(), state).await;
        }
        let end = match (&first, m.sse()) {
            (Err(PluginError::Unauthorized(_)), _) => StreamEnd::Unauthorized,
            (Err(_), None) => StreamEnd::Retry,
            (Ok(state), None) => {
                if let Some(state) = state {
                    broker.set_state(&id, Some(state.clone()), Some(generation));
                }
                broker.set_status(&id, PluginStatus::Connected, Some(generation), None);
                down_since = None;
                backoff = None;
                drop(broker);
                tokio::time::sleep(cfg.poll_interval).await;
                continue;
            }
            (_, Some(rt)) => {
                if let Ok(Some(state)) = &first {
                    broker.set_state(&id, Some(state.clone()), Some(generation));
                }
                let path = rt.endpoint.as_str().to_owned();
                stream(&broker, &client, &id, &path, &token, state_event, generation, &cfg, &mut down_since, &mut backoff).await
            }
        };
        match end {
            StreamEnd::Unauthorized => {
                broker.unauthorized(&id);
                return;
            }
            StreamEnd::Bye => {
                broker.set_state(&id, None, Some(generation));
                broker.set_status(&id, PluginStatus::Absent, Some(generation), None);
                // Let the next scan decide: file gone → absent; still there → verify and reconnect.
                if let Some(e) = lock(&broker.inner.entries).get_mut(&id) {
                    if e.conn.as_ref().map(|c| c.generation) == Some(generation) {
                        e.conn = None;
                        e.manifest = None;
                    }
                }
                return;
            }
            StreamEnd::Retry => {}
        }
        let since = *down_since.get_or_insert_with(Instant::now);
        if since.elapsed() >= cfg.unreachable_after {
            broker.set_status(&id, PluginStatus::Unreachable, Some(generation), None);
        }
        let delay = backoff.map_or(cfg.reconnect_initial, |d| (d * 2).min(cfg.reconnect_max));
        backoff = Some(delay);
        drop(broker);
        tokio::time::sleep(delay).await;
    }
}

/// `GET /uadp/v1/state`, falling back to the profile's `playback.state`
/// route on `404`. `Ok(None)` when neither answers with an object.
async fn fetch_state(client: &PluginClient, m: &PluginManifest, token: &Token) -> Result<Option<Value>, PluginError> {
    let v = match client.request(Method::Get, STATE_ENDPOINT, &[], None, token).await {
        Err(PluginError::Remote { status: 404, .. }) => match m.resolve("playback.state") {
            Some(r) if r.method == Method::Get => client.request(Method::Get, &r.path, &[], None, token).await?,
            _ => return Ok(None),
        },
        other => other?,
    };
    Ok(v.is_object().then_some(v))
}

#[allow(clippy::too_many_arguments)]
async fn stream(
    broker: &PluginBroker,
    client: &PluginClient,
    id: &str,
    path: &str,
    token: &Token,
    state_event: Option<&str>,
    generation: u64,
    cfg: &BrokerConfig,
    down_since: &mut Option<Instant>,
    backoff: &mut Option<Duration>,
) -> StreamEnd {
    let path = if path.is_empty() { EVENTS_ENDPOINT } else { path };
    broker.record_request(id);
    let mut resp = match client.events(path, token).await {
        Ok(r) => r,
        Err(PluginError::Unauthorized(_)) => return StreamEnd::Unauthorized,
        Err(e) => {
            tracing::debug!(%id, error = %e, "plugins: stream did not open");
            return StreamEnd::Retry;
        }
    };
    let mut parser = SseParser::new(EVENT_MAX);
    loop {
        let Ok(Ok(Some(chunk))) = tokio::time::timeout(cfg.stream_idle, resp.chunk()).await else {
            return StreamEnd::Retry;
        };
        let Ok(events) = parser.push(&chunk) else { return StreamEnd::Retry };
        for ev in events {
            match ev.event.as_str() {
                "ready" => {
                    *down_since = None;
                    *backoff = None;
                    if !broker.set_status(id, PluginStatus::Connected, Some(generation), None) {
                        return StreamEnd::Retry;
                    }
                }
                "bye" => return StreamEnd::Bye,
                name if Some(name) == state_event && ev.data.len() <= RESPONSE_MAX => {
                    if let Ok(mut v @ Value::Object(_)) = serde_json::from_str::<Value>(&ev.data) {
                        crate::covers::inline(client, token, &broker.inner.covers, &|| broker.take_rate_below(id, COVER_RATE).is_ok(), &mut v).await;
                        broker.set_state(id, Some(v), Some(generation));
                    }
                }
                "queue" if ev.data.len() <= RESPONSE_MAX => {
                    if let Ok(mut v @ Value::Object(_)) = serde_json::from_str::<Value>(&ev.data) {
                        crate::covers::inline(client, token, &broker.inner.covers, &|| broker.take_rate_below(id, COVER_RATE).is_ok(), &mut v).await;
                        broker.emit_queue(id, v, generation);
                    }
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::tests::sdk_music_manifest;

    fn manifest() -> PluginManifest {
        PluginManifest::parse(sdk_music_manifest().to_string().as_bytes(), "myplayer", "music").unwrap()
    }

    #[test]
    fn path_params_are_ids_only() {
        let mut p = serde_json::json!({ "id": "tidal:251380837", "q": "x" }).as_object().unwrap().clone();
        assert_eq!(fill_path("/uadp/v1/playlists/:id", &mut p).unwrap(), "/uadp/v1/playlists/tidal:251380837");
        assert!(!p.contains_key("id"));
        for bad in ["..", "a/b", "a?b", "", "a b", "%2e%2e"] {
            let mut p = serde_json::json!({ "id": bad }).as_object().unwrap().clone();
            assert!(fill_path("/uadp/v1/playlists/:id", &mut p).is_err(), "{bad}");
        }
        let mut p = Map::new();
        assert!(fill_path("/uadp/v1/playlists/:id", &mut p).is_err());
    }

    #[test]
    fn list_limits_are_capped_by_the_manifest() {
        let m = manifest();
        let p = serde_json::json!({ "limit": 5000, "cursor": "abc", "q": null }).as_object().unwrap().clone();
        let q = query_of(&p, &m).unwrap();
        assert!(q.contains(&("limit".into(), "200".into())));
        assert!(q.contains(&("cursor".into(), "abc".into())));
        assert_eq!(q.len(), 2);
        let p = serde_json::json!({ "x": [1] }).as_object().unwrap().clone();
        assert!(query_of(&p, &m).is_err());
    }

    #[test]
    fn control_parameters_are_bounded() {
        let m = manifest();
        let ok = |v: Value| check_control(&m, v.as_object().unwrap(), None);
        assert!(ok(serde_json::json!({ "action": "toggle" })).is_ok());
        assert!(ok(serde_json::json!({ "action": "volume", "value": 0.5 })).is_ok());
        assert!(ok(serde_json::json!({ "action": "volume", "value": 1.5 })).is_err());
        assert!(ok(serde_json::json!({ "action": "seek", "position_s": -1 })).is_err());
        assert!(ok(serde_json::json!({ "action": "explode" })).is_err());
        assert!(ok(serde_json::json!({ "action": "shuffle", "on": true })).is_ok());
        assert!(ok(serde_json::json!({ "action": "shuffle", "value": 1 })).is_err());
        assert!(ok(serde_json::json!({ "action": "repeat", "mode": "all" })).is_ok());
        assert!(ok(serde_json::json!({ "action": "repeat", "value": "all" })).is_err());
        assert!(ok(serde_json::json!({})).is_err());
        // A verb the manifest does not declare is refused before sending.
        let mut v = sdk_music_manifest();
        v["endpoints"][1]["body_params"]["action"] = "play|pause|toggle|next|previous".into();
        let narrow = PluginManifest::parse(v.to_string().as_bytes(), "myplayer", "music").unwrap();
        let p = serde_json::json!({ "action": "seek", "position_s": 1 });
        assert!(matches!(check_control(&narrow, p.as_object().unwrap(), None), Err(PluginError::UnknownAction { .. })));
        let state = serde_json::json!({ "playing": true, "item": { "id": "x", "duration_s": 100 } });
        let p = serde_json::json!({ "action": "seek", "position_s": 150 });
        assert!(check_control(&m, p.as_object().unwrap(), Some(&state)).is_err());
        let p = serde_json::json!({ "action": "seek", "position_s": 50 });
        assert!(check_control(&m, p.as_object().unwrap(), Some(&state)).is_ok());
    }

    #[test]
    fn default_scopes_follow_the_profile_and_the_offer() {
        let m = manifest();
        assert_eq!(PluginBroker::default_scopes(&m), vec!["player:read", "player:control", "library:read"]);
    }
}
