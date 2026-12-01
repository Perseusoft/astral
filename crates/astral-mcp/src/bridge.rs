//! The stdio bridge: what `claude mcp add astral -- astral-mcp` launches.
//!
//! It makes no MCP decisions. It reads the token Astral wrote, connects to
//! Astral's socket, authenticates, and from then on copies bytes: MCP's stdio
//! transport is newline-delimited JSON-RPC, and so is the socket after the
//! handshake. Every tool, permission and notification lives in the app.
//!
//! The bridge never fails at startup and never needs the agent restarted (#159):
//!
//! * Astral closed at start: the bridge answers `initialize`, `ping` and
//!   `tools/list` itself (`offline.rs`) and keeps polling for the app.
//! * The first request that needs Astral (`tools/call`, …) while it is closed
//!   opens it, without asking, when Developer mode was on (`launch.rs`), waits up
//!   to [`Backoff::app_wait`], and forwards the request. With Developer mode off
//!   nothing is opened and the answer says how to enable it.
//! * If the connection to the app drops mid-session (Astral quit or restarted),
//!   the bridge stays up: it reconnects with the token it holds (Astral keeps
//!   its token across restarts), replays the client's handshake and tells the
//!   client the tool list may have changed.
//! * Stop and turning Developer mode off rotate the token **and its epoch**. A
//!   bridge refused at reconnect re-reads the token only when the epoch is
//!   unchanged (the token was re-created, not revoked); otherwise it ends with
//!   the reason, as before. See `transport.rs` for the reasoning.
//! * With Astral closed, a call to a saved-test tool (`daemon::HEADLESS_TOOLS`)
//!   goes to the background service `astrald` when it answers (#160), in a task
//!   of its own; its answer is written between the bridge's other lines, always
//!   whole (a write cut by a dropped connection is finished before anything
//!   else goes out, [`BgOut`]). Without the service, the bridge opens Astral as above.
//! * While such a call runs, each client line is held until it ends and offered
//!   to the call first (`bg::Registry::route`): the client's answer to the
//!   service's `roots/list` and a `notifications/cancelled` for the call go to
//!   the service even if Astral came back meanwhile. Other lines go on to Astral.

use std::collections::{HashSet, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader, ReadHalf, WriteHalf};

use tokio::sync::mpsc;

use crate::daemon::{self, client as bg};
use crate::launch::{Launcher, Outcome};
use crate::offline::{self, Kind};
use crate::transport::{self, Credentials, DevPaths, TransportError};

/// JSON-RPC "server error" code used for "Astral is not reachable".
pub const UNAVAILABLE_CODE: i64 = -32000;

/// The largest first-line peek for the client's name; beyond it the line is just forwarded.
const PEEK_BYTES: usize = 64 * 1024;
/// The largest `tools/list` answer kept to refresh the offline cache.
const LIST_BYTES: usize = 8 * 1024 * 1024;

const HOW_TO_ENABLE: &str = "Open Astral → Settings → Developer and turn on \"Let AI agents control shared tabs (MCP)\".";

/// Why the bridge could not reach Astral, in words for the agent and the user.
#[derive(Debug, thiserror::Error)]
pub enum BridgeError {
    #[error("Astral is not running, or Developer mode (MCP) is off. {HOW_TO_ENABLE}")]
    NotRunning,
    #[error("Astral's MCP socket exists but nothing answers (Astral quit without cleaning up, or is restarting). Start Astral and enable Developer mode. {HOW_TO_ENABLE}")]
    Stale,
    #[error("Astral refused this connection: {0}")]
    Refused(String),
    #[error("{0}")]
    Transport(#[from] TransportError),
    #[error("Astral did not accept the resumed session: {0}")]
    Replay(String),
    #[error("Astral closed the MCP session (Developer mode turned off, the client was disconnected, or Astral quit)")]
    Closed,
}

/// The connection to the app: a Unix socket, or (Windows) the named pipe.
#[cfg(unix)]
type Conn = tokio::net::UnixStream;
#[cfg(windows)]
type Conn = tokio::net::windows::named_pipe::NamedPipeClient;
#[cfg(not(any(unix, windows)))]
type Conn = tokio::io::DuplexStream;

type Link = (BufReader<ReadHalf<Conn>>, WriteHalf<Conn>);

/// Connect and authenticate with `token`. A reconnect passes the token the bridge
/// holds, never a freshly read one, except under the epoch rule in `attempt`:
/// Astral rotates the token when the user presses Stop (and when Developer mode
/// is re-enabled), and a bridge that picked the new one up would undo that.
#[cfg(unix)]
async fn open(paths: &DevPaths, token: &str) -> Result<Conn, BridgeError> {
    let mut stream = match tokio::net::UnixStream::connect(&paths.socket).await {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(BridgeError::NotRunning),
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => return Err(BridgeError::Stale),
        Err(e) => return Err(BridgeError::Transport(e.into())),
    };
    transport::client_handshake_as(&mut stream, token, paths.bridge_id.as_deref()).await.map_err(|e| match e {
        TransportError::Auth(m) => BridgeError::Refused(m),
        other => BridgeError::Transport(other),
    })?;
    Ok(stream)
}

#[cfg(windows)]
async fn open(paths: &DevPaths, token: &str) -> Result<Conn, BridgeError> {
    // The server's user is checked inside `connect_pipe`, before the token
    // goes anywhere.
    let mut stream = match transport::connect_pipe(paths).await? {
        Ok(s) => s,
        Err(transport::PipeOpenFailure::Busy) => return Err(BridgeError::Stale),
        Err(_) => return Err(BridgeError::NotRunning),
    };
    transport::client_handshake_as(&mut stream, token, paths.bridge_id.as_deref()).await.map_err(|e| match e {
        TransportError::Auth(m) => BridgeError::Refused(m),
        other => BridgeError::Transport(other),
    })?;
    Ok(stream)
}

#[cfg(not(any(unix, windows)))]
#[allow(clippy::unused_async)]
async fn open(_paths: &DevPaths, _token: &str) -> Result<Conn, BridgeError> {
    Err(BridgeError::Transport(TransportError::Unsupported))
}

/// Answer every request with `err` until the client hangs up.
pub async fn serve_unavailable<I, O>(stdin: I, mut stdout: O, err: &str)
where
    I: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    let mut lines = BufReader::new(stdin).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        // Notifications (no id) get no answer.
        let Some(id) = msg.get("id").cloned() else { continue };
        if write_error(&mut stdout, &id, err).await.is_err() {
            break;
        }
    }
}

async fn write_error<O: AsyncWrite + Unpin>(stdout: &mut O, id: &Value, message: &str) -> std::io::Result<()> {
    let reply = json!({ "jsonrpc": "2.0", "id": id, "error": { "code": UNAVAILABLE_CODE, "message": message } });
    write_value(stdout, &reply).await
}

async fn write_value<O: AsyncWrite + Unpin>(stdout: &mut O, v: &Value) -> std::io::Result<()> {
    let mut out = v.to_string();
    out.push('\n');
    stdout.write_all(out.as_bytes()).await?;
    stdout.flush().await
}

/// How the bridge paces its reconnect attempts.
#[derive(Debug, Clone, Copy)]
pub struct Backoff {
    /// The wait after the first failed attempt; it doubles up to `max`.
    pub initial: Duration,
    pub max: Duration,
    /// How long the replayed `initialize` may take to be answered.
    pub replay_timeout: Duration,
    /// How long a request that needs Astral waits for it to come up (after the
    /// bridge opened it, or while it restarts) before being answered with an error.
    pub app_wait: Duration,
}

impl Default for Backoff {
    fn default() -> Self {
        Self { initial: Duration::from_millis(250), max: Duration::from_secs(5), replay_timeout: Duration::from_secs(10), app_wait: Duration::from_secs(30) }
    }
}

const HEAD_BYTES: usize = 256;

/// What was seen of one line without keeping it: the id and whether it has a
/// `method` (a request or notification), read at the top level of the JSON
/// wherever they sit, so a line of any length is understood.
#[derive(Debug, Default, Clone, PartialEq)]
struct Scan {
    id: Option<Value>,
    method: bool,
}

enum Capture {
    None,
    /// A string value, quote to quote.
    Str,
    /// A number or literal, up to a delimiter.
    Lit,
}

/// A byte-at-a-time reader of the top-level `"id"` and `"method"` keys of one
/// JSON object. O(1) memory: it never holds the line.
// The flags are the states of one byte-at-a-time parser, not independent options.
#[allow(clippy::struct_excessive_bools)]
struct IdScan {
    depth: u32,
    in_str: bool,
    esc: bool,
    expect_key: bool,
    key_str: bool,
    key: Vec<u8>,
    last_key: u8,
    want_id: bool,
    capture: Capture,
    raw: Vec<u8>,
    out: Scan,
}

impl Default for IdScan {
    fn default() -> Self {
        Self { depth: 0, in_str: false, esc: false, expect_key: false, key_str: false, key: Vec::new(), last_key: 0, want_id: false, capture: Capture::None, raw: Vec::new(), out: Scan::default() }
    }
}

const MAX_ID_BYTES: usize = 512;

impl IdScan {
    fn feed(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.byte(b);
        }
    }

    fn finish_capture(&mut self) {
        if let Ok(v) = serde_json::from_slice::<Value>(&self.raw) {
            if v.is_string() || v.is_number() {
                self.out.id = Some(v);
            }
        }
        self.raw.clear();
        self.capture = Capture::None;
    }

    fn byte(&mut self, b: u8) {
        match self.capture {
            Capture::Str => {
                self.raw.push(b);
                if self.esc {
                    self.esc = false;
                } else if b == b'\\' {
                    self.esc = true;
                } else if b == b'"' {
                    self.finish_capture();
                }
                if self.raw.len() > MAX_ID_BYTES {
                    self.raw.clear();
                    self.capture = Capture::None;
                    self.esc = false;
                }
                return;
            }
            Capture::Lit => {
                if matches!(b, b',' | b'}' | b']' | b' ' | b'\t' | b'\r' | b'\n') {
                    self.finish_capture();
                } else {
                    self.raw.push(b);
                    if self.raw.len() > MAX_ID_BYTES {
                        self.raw.clear();
                        self.capture = Capture::None;
                    }
                    return;
                }
            }
            Capture::None => {}
        }
        if self.in_str {
            if self.esc {
                self.esc = false;
            } else if b == b'\\' {
                self.esc = true;
            } else if b == b'"' {
                self.in_str = false;
                if self.key_str {
                    self.last_key = match self.key.as_slice() {
                        b"id" => b'i',
                        b"method" => b'm',
                        _ => 0,
                    };
                }
            } else if self.key_str && self.key.len() < 8 {
                self.key.push(b);
            }
            return;
        }
        match b {
            b'"' => {
                if self.want_id && self.depth == 1 {
                    self.want_id = false;
                    self.capture = Capture::Str;
                    self.raw.clear();
                    self.raw.push(b'"');
                } else {
                    self.in_str = true;
                    self.key.clear();
                    self.key_str = self.depth == 1 && self.expect_key;
                }
            }
            b'{' | b'[' => {
                self.want_id = false;
                self.depth += 1;
                if self.depth == 1 && b == b'{' {
                    self.expect_key = true;
                }
            }
            b'}' | b']' => self.depth = self.depth.saturating_sub(1),
            b',' => self.expect_key = self.depth == 1,
            b':' if self.depth == 1 => {
                self.expect_key = false;
                match self.last_key {
                    b'i' => self.want_id = true,
                    b'm' => self.out.method = true,
                    _ => {}
                }
                self.last_key = 0;
            }
            b' ' | b'\t' | b'\r' | b'\n' => {}
            _ if self.want_id && self.depth == 1 => {
                self.want_id = false;
                self.capture = Capture::Lit;
                self.raw.clear();
                self.raw.push(b);
            }
            _ => {}
        }
    }

    fn take(&mut self) -> Scan {
        if matches!(self.capture, Capture::Lit) {
            self.finish_capture();
        }
        let out = std::mem::take(&mut self.out);
        *self = Self::default();
        out
    }
}

/// One line being assembled from a byte stream that is forwarded as it arrives.
/// It keeps the line only while it fits in `PEEK_BYTES`; a longer one is
/// forwarded but never looked at beyond its first bytes and its top-level id
/// (a screenshot result is megabytes).
#[derive(Default)]
// The flags are the states of one line in flight, not independent options.
#[allow(clippy::struct_excessive_bools)]
struct Tap {
    buf: Vec<u8>,
    head: Vec<u8>,
    overflow: bool,
    /// The line is to be discarded: part of it already went to a dead connection.
    skip: bool,
    started: bool,
    /// The line is a `tools/list` answer: kept up to `LIST_BYTES` to refresh the cache.
    list_cap: Option<usize>,
    /// Client → Astral only: the line is being held, not forwarded, until it
    /// ends, because it may be meant for a background call (#160).
    held: bool,
    scan: IdScan,
}

/// A finished line: its bytes when they were kept, its first bytes, and what the scan saw.
struct Finished {
    line: Option<Vec<u8>>,
    head: Vec<u8>,
    scan: Scan,
}

impl Finished {
    /// The id to answer when the line is a request that could not be kept.
    fn request_id(&self) -> Option<Value> {
        if self.scan.method {
            self.scan.id.clone()
        } else {
            None
        }
    }

    /// The key `pending` uses, when the line is a response.
    fn response_key(&self) -> Option<String> {
        match &self.line {
            Some(l) => response_id(l),
            None if self.scan.method => None,
            None => self.scan.id.as_ref().map(Value::to_string).or_else(|| response_id_from_head(&self.head)),
        }
    }
}

impl Tap {
    fn push(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        self.started = true;
        // The id is read even from a line that is being discarded: it still
        // has to be answered.
        self.scan.feed(bytes);
        if self.skip {
            return;
        }
        let room = HEAD_BYTES.saturating_sub(self.head.len());
        self.head.extend_from_slice(&bytes[..room.min(bytes.len())]);
        if !self.overflow {
            if self.buf.len() + bytes.len() > self.list_cap.unwrap_or(PEEK_BYTES) {
                self.overflow = true;
                self.buf.clear();
            } else {
                self.buf.extend_from_slice(bytes);
            }
        }
    }

    fn finish(&mut self) -> Finished {
        let line = if self.skip || self.overflow { None } else { Some(std::mem::take(&mut self.buf)) };
        let head = std::mem::take(&mut self.head);
        let scan = self.scan.take();
        *self = Self::default();
        Finished { line, head, scan }
    }

    fn mid_line(&self) -> bool {
        self.started
    }

    /// Part of the line in progress is not kept (too long, or half-sent to a dead
    /// connection), so it can only be answered with an error once it ends.
    fn discarding(&self) -> bool {
        self.started && (self.skip || self.overflow)
    }

    /// The app connection died: a half-forwarded line can never be completed.
    /// A held line was not forwarded at all: it is kept.
    fn on_drop(&mut self) {
        if self.started && !self.held {
            self.skip = true;
            self.buf.clear();
        }
    }

    /// A new connection is up: the part of a line the client wrote while
    /// disconnected, if it was kept, goes first. (A line that is being
    /// discarded has been read to its end by then, see `reconnect`.)
    fn on_reconnect(&mut self) -> Option<Vec<u8>> {
        // A held line goes out whole once it ends (`pump_up`).
        if !self.held && !self.skip && !self.overflow && !self.buf.is_empty() {
            return Some(self.buf.clone());
        }
        None
    }
}

/// What the bridge remembers of the client, to bring a new app session to the same state.
#[derive(Default)]
struct Replay {
    init: Option<Vec<u8>>,
    initialized: Option<Vec<u8>>,
    named: bool,
    seq: u64,
}

/// Requests sent to the app that have no response yet.
struct Shared {
    pending: Mutex<HashSet<String>>,
    /// The ids among them that are `tools/list`: their answer refreshes the offline cache.
    lists: Mutex<HashSet<String>>,
    paths: DevPaths,
    /// The background calls in flight (#160): client lines meant for them go there.
    bg: bg::Registry,
}

impl Shared {
    fn new(paths: DevPaths, bg: bg::Registry) -> Self {
        Self { pending: Mutex::default(), lists: Mutex::default(), paths, bg }
    }

    fn pending(&self) -> std::sync::MutexGuard<'_, HashSet<String>> {
        self.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn lists(&self) -> std::sync::MutexGuard<'_, HashSet<String>> {
        self.lists.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Forward bookkeeping for a request line sent to the app.
    fn sent(&self, id: &Value, method: &str) {
        self.pending().insert(id.to_string());
        if method == "tools/list" {
            self.lists().insert(id.to_string());
        }
    }
}

/// Records the handshake lines and returns the id and method when `line` is a request.
fn note_client_line(line: &[u8], rp: &mut Replay) -> Option<(Value, String)> {
    let v: Value = serde_json::from_slice(line).ok()?;
    let method = v.get("method").and_then(Value::as_str);
    match method {
        Some("initialize") => {
            rp.init = Some(line.to_vec());
            if !rp.named {
                if let Some(who) = client_of_initialize(line) {
                    rp.named = true;
                    crate::bridge_log::log("INFO", &format!("client: {who}"));
                }
            }
        }
        Some("notifications/initialized") => rp.initialized = Some(line.to_vec()),
        _ => {}
    }
    let method = method?;
    v.get("id").cloned().map(|id| (id, method.to_owned()))
}

/// The id of a response (not a request or notification), as the key `pending` uses.
fn response_id(line: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(line).ok()?;
    if v.get("method").is_some() {
        return None;
    }
    v.get("id").map(Value::to_string)
}

/// The same for a line too long to parse: the id is read from its first bytes
/// (the app writes `{"jsonrpc":"2.0","id":..` first). A miss only means a
/// spurious error for an id that was in fact answered, which a client ignores.
fn response_id_from_head(head: &[u8]) -> Option<String> {
    // The head is cut at a byte count, so it may end inside a character.
    let text = match std::str::from_utf8(head) {
        Ok(t) => t,
        Err(e) => std::str::from_utf8(&head[..e.valid_up_to()]).ok()?,
    };
    if text.contains("\"method\"") {
        return None;
    }
    let rest = text[text.find("\"id\":")? + 5..].trim_start();
    let end = if let Some(body) = rest.strip_prefix('"') { body.find('"')? + 2 } else { rest.find([',', '}']).unwrap_or(rest.len()) };
    let id: Value = serde_json::from_str(rest.get(..end)?).ok()?;
    Some(id.to_string())
}

enum UpEnd {
    ClientClosed,
    Client(String),
    App,
}

/// Client → Astral. The bytes are forwarded as they arrive, in order, in chunks
/// of at most the read buffer: a line of any length is never held whole. Lines
/// that fit in `PEEK_BYTES` are looked at, for the handshake and the request id.
async fn pump_up<I, W>(client: &mut BufReader<I>, sock_w: &mut W, tap: &mut Tap, rp: &mut Replay, shared: &Shared) -> UpEnd
where
    I: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    loop {
        let chunk = match client.fill_buf().await {
            Ok([]) => return UpEnd::ClientClosed,
            Ok(c) => c,
            Err(e) => return UpEnd::Client(format!("reading the client's stdin failed: {e}")),
        };
        let (take, line_done) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        // A background call is running: a new line may be its answer to the
        // service's `roots/list` or its cancellation. Held until it ends (#160).
        if !tap.mid_line() && shared.bg.busy() {
            tap.held = true;
        }
        if tap.held {
            if tap.buf.len() + take <= PEEK_BYTES {
                tap.push(&chunk[..take]);
                client.consume(take);
                if line_done {
                    let done = tap.finish();
                    let Some(line) = done.line else { continue };
                    if shared.bg.route(&line) {
                        continue;
                    }
                    // Recorded first: if the write fails, the drop answers it.
                    if let Some((id, method)) = note_client_line(&line, rp) {
                        shared.sent(&id, &method);
                    }
                    if let Err(e) = sock_w.write_all(&line).await {
                        crate::bridge_log::log("ERROR", &format!("writing to Astral failed: {e}"));
                        return UpEnd::App;
                    }
                }
                continue;
            }
            // Too long to be meant for the call: what was held goes now, the rest streams.
            tap.held = false;
            let head = tap.buf.clone();
            if let Err(e) = sock_w.write_all(&head).await {
                crate::bridge_log::log("ERROR", &format!("writing to Astral failed: {e}"));
                return UpEnd::App;
            }
        }
        if !tap.skip {
            if let Err(e) = sock_w.write_all(&chunk[..take]).await {
                crate::bridge_log::log("ERROR", &format!("writing to Astral failed: {e}"));
                return UpEnd::App;
            }
        }
        tap.push(&chunk[..take]);
        client.consume(take);
        if line_done {
            let done = tap.finish();
            let sent = match &done.line {
                Some(line) => note_client_line(line, rp),
                // Too long to keep, but it went to the app whole: it is in flight.
                None => done.request_id().map(|id| (id, String::new())),
            };
            if let Some((id, method)) = sent {
                shared.sent(&id, &method);
            }
        }
    }
}

enum DownEnd {
    /// Astral hung up (or the read failed).
    App,
    Stdout(String),
}

/// Astral → client, line-aware only to know which requests are answered.
/// `tap` is the caller's, so it can tell afterwards whether a response line was
/// left half written, whichever side ended the session.
async fn pump_down<R, O>(sock_r: &mut BufReader<R>, stdout: &mut O, shared: &Shared, tap: &mut Tap, bg_out: &mut BgOut) -> DownEnd
where
    R: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    loop {
        // Between two lines from Astral: a background-service answer may go out.
        // Both futures are cancel-safe (`fill_buf` consumes nothing), and so is
        // the write: a line cut by this task being cancelled is finished first
        // by whoever writes next.
        if !tap.mid_line() {
            if let Err(e) = bg_out.finish(stdout).await {
                return DownEnd::Stdout(format!("writing to the client failed: {e}"));
            }
            tokio::select! {
                biased;
                Some(line) = bg_out.rx.recv() => {
                    if let Err(e) = bg_out.write(line, stdout).await {
                        return DownEnd::Stdout(format!("writing to the client failed: {e}"));
                    }
                    continue;
                }
                r = sock_r.fill_buf() => if let Err(e) = r {
                    crate::bridge_log::log("ERROR", &format!("disconnected: reading from Astral failed: {e}"));
                    return DownEnd::App;
                },
            }
        }
        let chunk = match sock_r.fill_buf().await {
            Ok([]) => {
                crate::bridge_log::log("ERROR", "disconnected: Astral closed the socket (Developer mode off, client disconnected, Astral quit or crashed)");
                return DownEnd::App;
            }
            Ok(c) => c,
            Err(e) => {
                crate::bridge_log::log("ERROR", &format!("disconnected: reading from Astral failed: {e}"));
                return DownEnd::App;
            }
        };
        let (take, line_done) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        // Recorded before the write: if this task is cancelled inside it, the
        // line counts as started and gets its newline.
        tap.push(&chunk[..take]);
        // The answer to a `tools/list` is far over the peek size: kept whole
        // (to refresh the offline cache) once its id, which comes first, is known.
        if tap.list_cap.is_none() && !tap.overflow && !tap.scan.out.method {
            if let Some(id) = &tap.scan.out.id {
                if shared.lists().contains(&id.to_string()) {
                    tap.list_cap = Some(LIST_BYTES);
                }
            }
        }
        if let Err(e) = stdout.write_all(&chunk[..take]).await {
            return DownEnd::Stdout(format!("writing to the client failed: {e}"));
        }
        if let Err(e) = stdout.flush().await {
            return DownEnd::Stdout(format!("writing to the client failed: {e}"));
        }
        sock_r.consume(take);
        if line_done {
            let done = tap.finish();
            if let Some(id) = done.response_key() {
                shared.pending().remove(&id);
                if shared.lists().remove(&id) {
                    if let Some(line) = &done.line {
                        offline::write_tools_cache(&shared.paths, line);
                    }
                }
            }
        }
    }
}

/// Lines from background-service calls, for the client (#160). Each is written
/// whole: how much of the current one went out is kept, so a write cut short
/// by its task being cancelled (the app connection dropped) is finished by
/// [`Self::finish`] before anything else is written to the client.
struct BgOut {
    rx: mpsc::UnboundedReceiver<Vec<u8>>,
    cur: Option<(Vec<u8>, usize)>,
}

impl BgOut {
    fn new(rx: mpsc::UnboundedReceiver<Vec<u8>>) -> Self {
        Self { rx, cur: None }
    }

    /// Write `line` (after finishing one that was cut).
    async fn write<O: AsyncWrite + Unpin>(&mut self, line: Vec<u8>, stdout: &mut O) -> std::io::Result<()> {
        self.finish(stdout).await?;
        self.cur = Some((line, 0));
        self.finish(stdout).await
    }

    /// Finish the line a cancelled write left half written, if any. Cancel-safe.
    async fn finish<O: AsyncWrite + Unpin>(&mut self, stdout: &mut O) -> std::io::Result<()> {
        let mut wrote = false;
        while let Some((line, pos)) = self.cur.as_mut() {
            if *pos >= line.len() {
                self.cur = None;
                break;
            }
            let n = stdout.write(&line[*pos..]).await?;
            if n == 0 {
                return Err(std::io::ErrorKind::WriteZero.into());
            }
            *pos += n;
            wrote = true;
        }
        if wrote {
            stdout.flush().await?;
        }
        Ok(())
    }
}

enum SessionEnd {
    ClientClosed,
    Client,
    AppDropped,
}

/// One connected stretch: copy both ways until either side ends.
#[allow(clippy::too_many_arguments)]
async fn session<I, O>(link: &mut Link, client: &mut BufReader<I>, tap: &mut Tap, down: &mut Tap, rp: &mut Replay, shared: &Shared, stdout: &mut O, bg_out: &mut BgOut) -> SessionEnd
where
    I: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    let (sock_r, sock_w) = link;
    tokio::select! {
        r = pump_up(client, sock_w, tap, rp, shared) => match r {
            UpEnd::ClientClosed => {
                let _ = sock_w.shutdown().await;
                crate::bridge_log::log("INFO", "disconnected: the client closed stdin");
                SessionEnd::ClientClosed
            }
            UpEnd::Client(why) => {
                let _ = sock_w.shutdown().await;
                crate::bridge_log::log("ERROR", &format!("disconnected: {why}"));
                SessionEnd::Client
            }
            UpEnd::App => SessionEnd::AppDropped,
        },
        r = pump_down(sock_r, stdout, shared, down, bg_out) => match r {
            DownEnd::App => SessionEnd::AppDropped,
            DownEnd::Stdout(why) => {
                crate::bridge_log::log("ERROR", &format!("disconnected: {why}"));
                SessionEnd::Client
            }
        },
    }
}

enum Next {
    Line(Finished),
    Eof,
    Err(String),
}

/// The next complete line from the client while there is no app connection.
/// Cancel-safe: the partial line lives in `tap`.
async fn next_line<I: AsyncRead + Unpin>(client: &mut BufReader<I>, tap: &mut Tap) -> Next {
    loop {
        let chunk = match client.fill_buf().await {
            Ok([]) => return Next::Eof,
            Ok(c) => c,
            Err(e) => return Next::Err(format!("reading the client's stdin failed: {e}")),
        };
        let (take, line_done) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        tap.push(&chunk[..take]);
        client.consume(take);
        if line_done {
            return Next::Line(tap.finish());
        }
    }
}

async fn read_replay_line<R: AsyncRead + Unpin>(r: &mut BufReader<R>, max: usize) -> std::io::Result<Vec<u8>> {
    let mut line = Vec::new();
    loop {
        let chunk = r.fill_buf().await?;
        if chunk.is_empty() {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "Astral closed the connection"));
        }
        let (take, done) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        line.extend_from_slice(&chunk[..take]);
        r.consume(take);
        if done {
            return Ok(line);
        }
        if line.len() > max {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "the answer is too long"));
        }
    }
}

/// Connect, authenticate, and bring the new app session to the client's state:
/// the client's own `initialize` (under a bridge-owned id, so its answer can be
/// told apart and swallowed) and its `notifications/initialized`. Returns the
/// link and whether the new session says it sends `tools/list_changed`.
async fn try_connect(paths: &DevPaths, token: &str, init: Option<Vec<u8>>, initialized: Option<Vec<u8>>, seq: u64, timeout: Duration) -> Result<(Link, bool), BridgeError> {
    let conn = open(paths, token).await?;
    let (r, mut w) = tokio::io::split(conn);
    let mut r = BufReader::new(r);
    let mut list_changed = false;
    let replay = |why: String| BridgeError::Replay(why);
    if let Some(init) = init {
        let mut v: Value = serde_json::from_slice(&init).map_err(|e| replay(e.to_string()))?;
        let rid = format!("astral-bridge-reinit-{seq}");
        v["id"] = json!(rid);
        write_value(&mut w, &v).await.map_err(|e| replay(e.to_string()))?;
        let line = tokio::time::timeout(timeout, read_replay_line(&mut r, 1024 * 1024))
            .await
            .map_err(|_| replay("no answer to the replayed initialize".into()))?
            .map_err(|e| replay(e.to_string()))?;
        let answer: Value = serde_json::from_slice(&line).map_err(|e| replay(e.to_string()))?;
        if answer.get("id") != Some(&json!(rid)) || answer.get("result").is_none() {
            return Err(replay("the replayed initialize was not accepted".into()));
        }
        list_changed = answer.pointer("/result/capabilities/tools/listChanged") == Some(&json!(true));
        if let Some(note) = initialized {
            w.write_all(&note).await.map_err(|e| replay(e.to_string()))?;
            w.flush().await.map_err(|e| replay(e.to_string()))?;
        }
        // The list Astral will serve, kept for the next time it is closed. A
        // failure here leaves a half-read line on the stream, so it is a failed attempt.
        let rid = format!("astral-bridge-tools-{seq}");
        write_value(&mut w, &json!({ "jsonrpc": "2.0", "id": rid, "method": "tools/list" })).await.map_err(|e| replay(e.to_string()))?;
        let read = async {
            loop {
                let line = read_replay_line(&mut r, LIST_BYTES).await?;
                if serde_json::from_slice::<Value>(&line).is_ok_and(|v| v.get("id") == Some(&json!(rid))) {
                    return Ok::<_, std::io::Error>(line);
                }
            }
        };
        let line = tokio::time::timeout(timeout, read).await.map_err(|_| replay("no answer to the tools/list that refreshes the cache".into()))?.map_err(|e| replay(e.to_string()))?;
        offline::write_tools_cache(paths, &line);
    }
    Ok(((r, w), list_changed))
}

/// A request that needs Astral, held until it is up (or the wait runs out).
struct Held {
    id: Value,
    line: Vec<u8>,
    deadline: Instant,
}

enum ReconnectEnd {
    /// Connected; the requests that were waiting for it, in order.
    Up(Link, bool, Vec<Held>),
    ClientClosed,
    Client(String),
    Refused(String),
}

const NOT_HELD: &str = "This request was cut by the connection to Astral dropping, or is too long to hold while astral-mcp reconnects. Retry the call in a few seconds.";
const RECONNECTING: &str = "Astral is not reachable right now and astral-mcp is reconnecting. Retry in a few seconds.";

/// What the bridge does while it has no connection to Astral: answers the
/// requests it can (`offline.rs`), opens Astral for one that needs it
/// (`launch.rs`) and holds that request until the app is up.
struct Away {
    paths: DevPaths,
    /// The grant this bridge holds (see `transport.rs`); `None` until a token exists.
    creds: Option<Credentials>,
    launcher: Launcher,
    held: VecDeque<Held>,
    wait: Duration,
    /// Lines from background-service calls, for the client (#160).
    bg_out: mpsc::UnboundedSender<Vec<u8>>,
    /// The background calls in flight (shared with `Shared::bg`).
    bg: bg::Registry,
    bg_seq: u64,
}

impl Away {
    fn new(paths: &DevPaths, creds: Option<Credentials>, wait: Duration, bg_out: mpsc::UnboundedSender<Vec<u8>>, bg: bg::Registry) -> Self {
        Self { paths: paths.clone(), creds, launcher: Launcher::new(paths), held: VecDeque::new(), wait, bg_out, bg, bg_seq: 0 }
    }

    fn next_deadline(&self) -> Option<Instant> {
        self.held.front().map(|h| h.deadline)
    }

    /// A client line seen while disconnected. A line that could not be kept
    /// (it was half-sent to the dead connection, or is longer than `PEEK_BYTES`)
    /// is answered with an error, found by its top-level id.
    async fn on_line<O: AsyncWrite + Unpin>(&mut self, done: Finished, rp: &mut Replay, stdout: &mut O) -> std::io::Result<()> {
        let Some(line) = &done.line else {
            return match done.request_id() {
                Some(id) => write_error(stdout, &id, NOT_HELD).await,
                None => Ok(()),
            };
        };
        // The client answering a background-service request (roots/list), or
        // cancelling a background call.
        if self.bg.route(line) {
            return Ok(());
        }
        let Some((id, method)) = note_client_line(line, rp) else { return Ok(()) };
        match offline::classify(&method) {
            Kind::Local => {
                let result = if method == "initialize" {
                    let asked = serde_json::from_slice::<Value>(line).ok().and_then(|v| v.pointer("/params/protocolVersion").and_then(Value::as_str).map(str::to_owned));
                    offline::initialize_result(asked.as_deref())
                } else {
                    offline::local_result(&method, &self.paths)
                };
                write_value(stdout, &json!({ "jsonrpc": "2.0", "id": id, "result": result })).await
            }
            Kind::Unavailable => {
                let why = if Launcher::developer_mode_was_on(&self.paths) { RECONNECTING.to_owned() } else { BridgeError::NotRunning.to_string() };
                write_error(stdout, &id, &why).await
            }
            Kind::NeedsApp => self.hold(id, line.clone(), rp, stdout).await,
        }
    }

    /// A request that needs Astral. Developer mode off: say how to enable it and
    /// open nothing. Otherwise open Astral if it is not running (once per
    /// minute) and keep the request until the connection is up.
    async fn hold<O: AsyncWrite + Unpin>(&mut self, id: Value, line: Vec<u8>, rp: &Replay, stdout: &mut O) -> std::io::Result<()> {
        let dev_on = Launcher::developer_mode_was_on(&self.paths);
        let app_up = dev_on && app_socket_answers(&self.paths).await;
        let headless = serde_json::from_slice::<Value>(&line).is_ok_and(|v| daemon::is_headless_call(&v));
        // Only asked when it matters: connecting may start the service.
        let service = if dev_on && !app_up && headless { self.background().await } else { None };
        match daemon::route(dev_on, app_up, headless, service.is_some()) {
            daemon::Route::Refuse => return write_error(stdout, &id, &BridgeError::NotRunning.to_string()).await,
            daemon::Route::Background => {
                if let Some(conn) = service {
                    self.bg_seq += 1;
                    let call = bg::Call { id, line, init: rp.init.clone(), initialized: rp.initialized.clone(), seq: self.bg_seq };
                    crate::bridge_log::log("INFO", "Astral is closed: running the call in the background service");
                    // Routable before the task runs: a cancellation right after the request is not missed.
                    let ctl = self.bg.register(&call.id);
                    tokio::spawn(bg::run_registered(conn, call, self.bg_out.clone(), self.bg.clone(), ctl));
                }
                return Ok(());
            }
            daemon::Route::App => {}
        }
        if !app_up {
            if let Outcome::Failed(why) = self.launcher.ensure().await {
                return write_error(stdout, &id, &why).await;
            }
        }
        if self.held.len() >= 16 {
            return write_error(stdout, &id, "Too many requests are waiting for Astral to start. Retry in a few seconds.").await;
        }
        self.held.push_back(Held { id, line, deadline: Instant::now() + self.wait });
        Ok(())
    }

    /// Answer the held requests whose wait is over.
    async fn expire<O: AsyncWrite + Unpin>(&mut self, stdout: &mut O) -> std::io::Result<()> {
        let now = Instant::now();
        while self.held.front().is_some_and(|h| h.deadline <= now) {
            if let Some(h) = self.held.pop_front() {
                let msg = format!("Astral did not become ready within {} seconds. Open Astral (Developer mode on), then retry.", self.wait.as_secs());
                write_error(stdout, &h.id, &msg).await?;
            }
        }
        Ok(())
    }

    /// The background service, connected and authenticated with this bridge's grant.
    async fn background(&mut self) -> Option<bg::Conn> {
        if self.creds.is_none() {
            self.creds = transport::read_credentials(&self.paths).ok();
        }
        let token = self.creds.as_ref()?.token.clone();
        bg::connect(&daemon::daemon_paths(&self.paths), &token).await
    }

    async fn fail_all<O: AsyncWrite + Unpin>(&mut self, stdout: &mut O, why: &str) {
        while let Some(h) = self.held.pop_front() {
            let _ = write_error(stdout, &h.id, why).await;
        }
    }
}

/// Sleeps until `at`; never, when there is none.
async fn until(at: Option<Instant>) {
    match at {
        Some(at) => tokio::time::sleep_until(tokio::time::Instant::from_std(at)).await,
        None => std::future::pending().await,
    }
}

/// Does something listen on Astral's socket? (A bare connect: no token sent.)
#[cfg(unix)]
async fn app_socket_answers(paths: &DevPaths) -> bool {
    tokio::net::UnixStream::connect(&paths.socket).await.is_ok()
}

#[cfg(windows)]
async fn app_socket_answers(paths: &DevPaths) -> bool {
    matches!(transport::connect_pipe(paths).await, Ok(Ok(_)))
}

#[cfg(not(any(unix, windows)))]
#[allow(clippy::unused_async)]
async fn app_socket_answers(_paths: &DevPaths) -> bool {
    false
}

/// One connection attempt with the grant the bridge holds (read from disk when
/// it holds none). Refused with a held grant: the files are read again, and the
/// new token is tried **only if the epoch is present and unchanged**, i.e. the
/// token was re-created without a revocation. Any other refusal stands.
async fn attempt(paths: DevPaths, creds: Option<Credentials>, init: Option<Vec<u8>>, initialized: Option<Vec<u8>>, seq: u64, timeout: Duration) -> (Result<(Link, bool), BridgeError>, Option<Credentials>) {
    let mut creds = creds.or_else(|| transport::read_credentials(&paths).ok());
    let mut adopted = false;
    loop {
        let Some(c) = creds.clone() else { return (Err(BridgeError::NotRunning), None) };
        match try_connect(&paths, &c.token, init.clone(), initialized.clone(), seq, timeout).await {
            Err(BridgeError::Refused(m)) if !adopted => {
                adopted = true;
                match transport::read_credentials(&paths) {
                    Ok(fresh) if c.epoch.is_some() && fresh.epoch == c.epoch && fresh.token != c.token => {
                        crate::bridge_log::log("INFO", "Astral re-created its token without revoking the grant (same epoch); using it");
                        creds = Some(fresh);
                    }
                    _ => return (Err(BridgeError::Refused(m)), creds),
                }
            }
            other => return (other, creds),
        }
    }
}

/// Retry with backoff until Astral takes the bridge back, while still answering
/// the client: what needs no Astral is answered, what needs it opens it and
/// waits, the rest gets an error, so nothing hangs.
async fn reconnect<I, O>(away: &mut Away, client: &mut BufReader<I>, tap: &mut Tap, rp: &mut Replay, stdout: &mut O, backoff: Backoff, bg_out: &mut BgOut) -> ReconnectEnd
where
    I: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    if bg_out.finish(stdout).await.is_err() {
        return ReconnectEnd::Client("writing to the client failed".into());
    }
    let mut delay = backoff.initial;
    let mut attempt_no = 0u32;
    loop {
        attempt_no += 1;
        rp.seq += 1;
        let used = (rp.init.clone(), rp.initialized.clone());
        let fut = attempt(away.paths.clone(), away.creds.clone(), used.0.clone(), used.1.clone(), rp.seq, backoff.replay_timeout);
        tokio::pin!(fut);
        let (outcome, creds) = loop {
            tokio::select! {
                r = &mut fut => break r,
                n = next_line(client, tap) => match n {
                    Next::Eof => return ReconnectEnd::ClientClosed,
                    Next::Err(e) => return ReconnectEnd::Client(e),
                    Next::Line(l) => if away.on_line(l, rp, stdout).await.is_err() {
                        return ReconnectEnd::Client("writing to the client failed".into());
                    },
                },
                () = until(away.next_deadline()) => if away.expire(stdout).await.is_err() {
                    return ReconnectEnd::Client("writing to the client failed".into());
                },
                Some(line) = bg_out.rx.recv() => if bg_out.write(line, stdout).await.is_err() {
                    return ReconnectEnd::Client("writing to the client failed".into());
                },
            }
        };
        away.creds = creds;
        match outcome {
            Ok((link, list_changed)) => {
                // The client's handshake moved while this attempt ran: the new
                // session was brought up to the old state. Try again.
                if used != (rp.init.clone(), rp.initialized.clone()) {
                    continue;
                }
                // A line that is not being kept (half-sent to the dead socket, or
                // too long) is read to its end first, so its request gets an answer.
                while tap.discarding() {
                    match next_line(client, tap).await {
                        Next::Eof => return ReconnectEnd::ClientClosed,
                        Next::Err(e) => return ReconnectEnd::Client(e),
                        Next::Line(l) => {
                            if away.on_line(l, rp, stdout).await.is_err() {
                                return ReconnectEnd::Client("writing to the client failed".into());
                            }
                        }
                    }
                }
                crate::bridge_log::log("INFO", &format!("connected to Astral (attempt {attempt_no})"));
                return ReconnectEnd::Up(link, list_changed, away.held.drain(..).collect());
            }
            Err(BridgeError::Refused(m)) => {
                let e = BridgeError::Refused(m.clone());
                away.fail_all(stdout, &e.to_string()).await;
                return ReconnectEnd::Refused(m);
            }
            Err(e) => {
                if attempt_no <= 3 || attempt_no.is_multiple_of(20) {
                    crate::bridge_log::log("WARN", &format!("reconnect attempt {attempt_no} failed: {e}"));
                }
            }
        }
        let cap = if away.held.is_empty() { backoff.max } else { backoff.max.min(Duration::from_millis(500)) };
        let sleep = tokio::time::sleep(delay.min(cap));
        tokio::pin!(sleep);
        loop {
            tokio::select! {
                () = &mut sleep => break,
                n = next_line(client, tap) => match n {
                    Next::Eof => return ReconnectEnd::ClientClosed,
                    Next::Err(e) => return ReconnectEnd::Client(e),
                    Next::Line(l) => if away.on_line(l, rp, stdout).await.is_err() {
                        return ReconnectEnd::Client("writing to the client failed".into());
                    },
                },
                () = until(away.next_deadline()) => if away.expire(stdout).await.is_err() {
                    return ReconnectEnd::Client("writing to the client failed".into());
                },
                Some(line) = bg_out.rx.recv() => if bg_out.write(line, stdout).await.is_err() {
                    return ReconnectEnd::Client("writing to the client failed".into());
                },
            }
        }
        delay = (delay * 2).min(backoff.max);
    }
}

/// Run the bridge until the client hangs up.
///
/// It never fails because Astral is closed: it answers `initialize`, `ping` and
/// `tools/list` itself, and the first request that needs the app opens it (when
/// Developer mode was on) and waits for it, see the module docs. Once a session
/// has been established, losing the app connection does not end the bridge: it
/// reconnects with the token it holds, replays the client's `initialize` and
/// `initialized` to the new app session (swallowing the duplicate answer), and
/// tells the client the tool list may have changed. If Astral refuses the token
/// and the epoch shows the grant was revoked (Stop pressed, Developer mode
/// turned off and on), the bridge ends with that reason: the client has to
/// restart the MCP server to get a new grant.
///
/// # Errors
///
/// [`BridgeError`] saying why the session ended; the caller prints it to stderr
/// and exits non-zero.
pub async fn run<I, O>(paths: &DevPaths, stdin: I, stdout: O) -> Result<(), BridgeError>
where
    I: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    run_with(paths, stdin, stdout, Backoff::default()).await
}

/// [`run`] with the reconnect pacing chosen by the caller (tests use short waits).
///
/// # Errors
///
/// As [`run`].
pub async fn run_with<I, O>(paths: &DevPaths, stdin: I, mut stdout: O, backoff: Backoff) -> Result<(), BridgeError>
where
    I: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    crate::bridge_log::log("INFO", &format!("connecting to {}", paths.socket.display()));
    // This process's id for Astral (tab ownership survives a reconnect, #165). If the RNG fails
    // the bridge still works: Astral then tells it from other clients by connection.
    let mut with_id = paths.clone();
    with_id.bridge_id = transport::new_token().ok().map(|t| t[..32].to_owned());
    let paths = &with_id;
    // The grant is taken now, when there is one: a bridge started while Astral is
    // closed still holds the grant that was current then, so a later Stop ends it.
    let creds = transport::read_credentials(paths).ok();
    let (bg_tx, bg_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let mut bg_out = BgOut::new(bg_rx);
    let registry = bg::Registry::default();
    let mut away = Away::new(paths, creds.clone(), backoff.app_wait, bg_tx, registry.clone());
    let first = match &creds {
        Some(c) => open(paths, &c.token).await,
        None => Err(BridgeError::NotRunning),
    };
    let mut link: Option<Link> = match first {
        Ok(conn) => {
            crate::bridge_log::log("INFO", "connected: Astral accepted the handshake");
            let (r, w) = tokio::io::split(conn);
            Some((BufReader::new(r), w))
        }
        Err(e) => {
            crate::bridge_log::log("WARN", &format!("Astral is not reachable at start: {e}; answering what needs no Astral and opening it when a tool is called"));
            None
        }
    };
    let mut client = BufReader::new(stdin);
    let (mut tap, mut down, mut rp, shared) = (Tap::default(), Tap::default(), Replay::default(), Shared::new(paths.clone(), registry));
    loop {
        let Some(current) = link.as_mut() else {
            match reconnect(&mut away, &mut client, &mut tap, &mut rp, &mut stdout, backoff, &mut bg_out).await {
                ReconnectEnd::Up(mut new_link, list_changed, held) => {
                    if list_changed {
                        let note = json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" });
                        if write_value(&mut stdout, &note).await.is_err() {
                            return Err(BridgeError::Closed);
                        }
                    }
                    // The requests that waited for Astral, in the order they came.
                    for h in held {
                        if new_link.1.write_all(&h.line).await.is_ok() {
                            let method = serde_json::from_slice::<Value>(&h.line).ok().and_then(|v| v.get("method").and_then(Value::as_str).map(str::to_owned)).unwrap_or_default();
                            shared.sent(&h.id, &method);
                        }
                    }
                    if let Some(head) = tap.on_reconnect() {
                        let _ = new_link.1.write_all(&head).await;
                    }
                    link = Some(new_link);
                }
                ReconnectEnd::ClientClosed => {
                    crate::bridge_log::log("INFO", "disconnected: the client closed stdin while Astral was unreachable");
                    return Ok(());
                }
                ReconnectEnd::Client(why) => {
                    crate::bridge_log::log("ERROR", &format!("disconnected: {why}"));
                    return Err(BridgeError::Closed);
                }
                ReconnectEnd::Refused(m) => {
                    // Stop or a re-enabled Developer mode revoked the grant (the
                    // epoch changed): end as before, so the client restarts the
                    // MCP server and gets a fresh one, with the reason on stderr.
                    let e = BridgeError::Refused(m);
                    crate::bridge_log::log("ERROR", &format!("could not resume: {e}"));
                    return Err(e);
                }
            }
            continue;
        };
        match session(current, &mut client, &mut tap, &mut down, &mut rp, &shared, &mut stdout, &mut bg_out).await {
            SessionEnd::ClientClosed => return Ok(()),
            SessionEnd::Client => return Err(BridgeError::Closed),
            SessionEnd::AppDropped => {
                crate::bridge_log::log("WARN", "lost the connection to Astral; reconnecting");
                // A background answer cut mid-line goes out whole before anything else.
                if bg_out.finish(&mut stdout).await.is_err() {
                    return Err(BridgeError::Closed);
                }
                tap.on_drop();
                // A half-written response line must not run into the error lines
                // below, whichever side noticed the drop first.
                if down.mid_line() {
                    if stdout.write_all(b"\n").await.is_err() || stdout.flush().await.is_err() {
                        return Err(BridgeError::Closed);
                    }
                    down = Tap::default();
                }
                shared.lists().clear();
                let lost: Vec<String> = shared.pending().drain().collect();
                for key in lost {
                    let Ok(id) = serde_json::from_str::<Value>(&key) else { continue };
                    let msg = "The connection to Astral dropped while this request was in flight; astral-mcp is reconnecting. Retry the call.";
                    if write_error(&mut stdout, &id, msg).await.is_err() {
                        return Err(BridgeError::Closed);
                    }
                }
                link = None;
            }
        }
    }
}

/// `name version` from an `initialize` request line, and nothing else of it.
fn client_of_initialize(line: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(line).ok()?;
    if v.get("method")?.as_str()? != "initialize" {
        return None;
    }
    let info = v.get("params")?.get("clientInfo")?;
    let clean = |s: &str| s.chars().filter(|c| !c.is_control()).take(64).collect::<String>();
    let name = clean(info.get("name")?.as_str()?);
    let version = info.get("version").and_then(Value::as_str).map(clean).unwrap_or_default();
    Some(format!("{name} {version}").trim().to_owned())
}

#[cfg(test)]
mod client_tests {
    use super::*;

    #[test]
    fn only_the_client_name_is_taken_from_initialize() {
        let init = br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"claude-code","version":"2.0.1"},"secret":"x"}}"#;
        assert_eq!(client_of_initialize(init).as_deref(), Some("claude-code 2.0.1"));
        assert_eq!(client_of_initialize(br#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"click"}}"#), None);
        assert_eq!(client_of_initialize(b"not json"), None);
    }

    fn scan(line: &str) -> Scan {
        let mut s = IdScan::default();
        // Fed in uneven pieces, as the pump does.
        for piece in line.as_bytes().chunks(7) {
            s.feed(piece);
        }
        s.take()
    }

    #[test]
    fn the_scan_finds_the_top_level_id_wherever_it_is() {
        let id = |n: i64| Scan { id: Some(json!(n)), method: true };
        assert_eq!(scan(r#"{"jsonrpc":"2.0","id":5,"method":"tools/call"}"#), id(5));
        assert_eq!(scan(r#"{"method":"tools/call","params":{"id":99,"a":[{"id":98}]},"id":5}"#), id(5), "nested ids are not the request's");
        assert_eq!(scan(r#"{ "params" : { "s": "a\"id\":3" }, "id" : 12 , "method" : "x" }"#), id(12));
        assert_eq!(scan(r#"{"id":"abc-1","method":"x"}"#), Scan { id: Some(json!("abc-1")), method: true });
        assert_eq!(scan(r#"{"id":7}"#), Scan { id: Some(json!(7)), method: false }, "a bare id with no method is not a request");
        assert_eq!(scan(r#"{"method":"notifications/initialized"}"#), Scan { id: None, method: true });
    }

    /// Finding 3: a background answer whose write is cancelled half-way is
    /// finished, once, before anything else is written.
    #[tokio::test]
    async fn a_background_line_cut_by_cancellation_is_finished_first() {
        use tokio::io::AsyncReadExt;
        let (mut w, mut r) = tokio::io::duplex(8);
        let (tx, rx) = mpsc::unbounded_channel();
        let mut out = BgOut::new(rx);
        let line = b"{\"jsonrpc\":\"2.0\",\"id\":7,\"result\":{}}\n".to_vec();
        // The pipe takes 8 bytes and blocks: the write is cancelled there.
        assert!(tokio::time::timeout(Duration::from_millis(50), out.write(line.clone(), &mut w)).await.is_err());
        let mut first = [0u8; 8];
        r.read_exact(&mut first).await.unwrap();
        assert_eq!(&first, &line[..8]);
        // The next line waits for the rest of the cut one.
        tx.send(b"{\"next\":1}\n".to_vec()).unwrap();
        let next = out.rx.recv().await.unwrap();
        let reader = tokio::spawn(async move {
            let mut all = Vec::new();
            let mut buf = [0u8; 64];
            while all.iter().filter(|b| **b == b'\n').count() < 2 {
                let n = r.read(&mut buf).await.unwrap();
                all.extend_from_slice(&buf[..n]);
            }
            all
        });
        out.write(next, &mut w).await.unwrap();
        let rest = reader.await.unwrap();
        let mut want = line[8..].to_vec();
        want.extend_from_slice(b"{\"next\":1}\n");
        assert_eq!(rest, want, "the cut line is finished once, then the next one");
        assert!(out.cur.is_none());
    }

    #[test]
    fn a_held_line_survives_a_drop_and_is_not_sent_twice() {
        let mut t = Tap { held: true, ..Tap::default() };
        t.push(b"{\"jsonrpc\":\"2.0\",\"id\":\"astral-bg-1-1\",");
        t.on_drop();
        assert!(!t.skip && !t.discarding(), "never forwarded: kept");
        assert_eq!(t.on_reconnect(), None, "a held line goes out whole when it ends");
        t.push(b"\"result\":{}}\n");
        let done = t.finish();
        assert!(done.line.is_some_and(|l| l.ends_with(b"}}\n")));
    }

    #[test]
    fn a_response_id_cut_inside_a_character_is_still_read() {
        let head = "{\"jsonrpc\":\"2.0\",\"id\":4,\"result\":{\"t\":\"é".as_bytes();
        let cut = &head[..head.len() - 1];
        assert_eq!(response_id_from_head(cut).as_deref(), Some("4"));
    }
}
