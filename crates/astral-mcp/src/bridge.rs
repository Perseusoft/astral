//! The stdio bridge: what `claude mcp add astral -- astral-mcp` launches.
//!
//! It makes no MCP decisions. It reads the token Astral wrote, connects to
//! Astral's socket, authenticates, and from then on copies bytes: MCP's stdio
//! transport is newline-delimited JSON-RPC, and so is the socket after the
//! handshake. Every tool, permission and notification lives in the app.
//!
//! If the connection to the app drops mid-session, the bridge stays up (see
//! [`run`]): it reconnects, replays the client's handshake and keeps the client
//! from hanging.
//!
//! When Astral cannot be reached it still behaves as an MCP server for just
//! long enough to say why: every request is answered with a JSON-RPC error
//! naming the cause (not running, Developer mode off, token rotated), because
//! a bridge that simply exits shows up in the agent as an unexplained failure.

use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader, ReadHalf, WriteHalf};

use crate::transport::{self, DevPaths, TransportError};

/// JSON-RPC "server error" code used for "Astral is not reachable".
pub const UNAVAILABLE_CODE: i64 = -32000;

/// The largest first-line peek for the client's name; beyond it the line is just forwarded.
const PEEK_BYTES: usize = 64 * 1024;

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

/// The token Astral wrote, read once when the bridge starts.
fn first_token(paths: &DevPaths) -> Result<String, BridgeError> {
    transport::read_token(paths).map_err(|_| BridgeError::NotRunning)
}

/// Connect and authenticate with `token`. A reconnect passes the token the bridge
/// first authenticated with, never a freshly read one: Astral rotates the token
/// when the user presses Stop (and when Developer mode is re-enabled), and a
/// bridge that picked the new one up would undo that.
#[cfg(unix)]
async fn open(paths: &DevPaths, token: &str) -> Result<Conn, BridgeError> {
    let mut stream = match tokio::net::UnixStream::connect(&paths.socket).await {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(BridgeError::NotRunning),
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => return Err(BridgeError::Stale),
        Err(e) => return Err(BridgeError::Transport(e.into())),
    };
    transport::client_handshake(&mut stream, token).await.map_err(|e| match e {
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
    transport::client_handshake(&mut stream, token).await.map_err(|e| match e {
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
}

impl Default for Backoff {
    fn default() -> Self {
        Self { initial: Duration::from_millis(250), max: Duration::from_secs(5), replay_timeout: Duration::from_secs(10) }
    }
}

const HEAD_BYTES: usize = 256;

/// One line being assembled from a byte stream that is forwarded as it arrives.
/// It keeps the line only while it fits in `PEEK_BYTES`; a longer one is
/// forwarded but never looked at (a screenshot result is megabytes).
#[derive(Default)]
struct Tap {
    buf: Vec<u8>,
    head: Vec<u8>,
    overflow: bool,
    /// The line is to be discarded: part of it already went to a dead connection.
    skip: bool,
    started: bool,
}

impl Tap {
    fn push(&mut self, bytes: &[u8]) {
        if bytes.is_empty() {
            return;
        }
        self.started = true;
        if self.skip {
            return;
        }
        let room = HEAD_BYTES.saturating_sub(self.head.len());
        self.head.extend_from_slice(&bytes[..room.min(bytes.len())]);
        if !self.overflow {
            if self.buf.len() + bytes.len() > PEEK_BYTES {
                self.overflow = true;
                self.buf.clear();
            } else {
                self.buf.extend_from_slice(bytes);
            }
        }
    }

    /// The finished line (`None` when it was too long or discarded) and its first bytes.
    fn finish(&mut self) -> (Option<Vec<u8>>, Vec<u8>) {
        let line = if self.skip || self.overflow { None } else { Some(std::mem::take(&mut self.buf)) };
        let head = std::mem::take(&mut self.head);
        *self = Self::default();
        (line, head)
    }

    fn mid_line(&self) -> bool {
        self.started
    }

    /// The app connection died: a half-forwarded line can never be completed.
    fn on_drop(&mut self) {
        if self.started {
            self.skip = true;
            self.buf.clear();
        }
    }

    /// A new connection is up: the part of a line the client wrote while
    /// disconnected, if it was kept, goes first.
    fn on_reconnect(&mut self) -> Option<Vec<u8>> {
        if self.overflow {
            self.skip = true;
            self.buf.clear();
            return None;
        }
        if !self.skip && !self.buf.is_empty() {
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
#[derive(Default)]
struct Shared {
    pending: Mutex<HashSet<String>>,
}

impl Shared {
    fn pending(&self) -> std::sync::MutexGuard<'_, HashSet<String>> {
        self.pending.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Records the handshake lines and returns the id when `line` is a request.
fn note_client_line(line: &[u8], rp: &mut Replay) -> Option<Value> {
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
    if method.is_some() {
        v.get("id").cloned()
    } else {
        None
    }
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
    let text = std::str::from_utf8(head).ok().or_else(|| std::str::from_utf8(&head[..head.len().saturating_sub(3)]).ok())?;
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
        if !tap.skip {
            if let Err(e) = sock_w.write_all(&chunk[..take]).await {
                crate::bridge_log::log("ERROR", &format!("writing to Astral failed: {e}"));
                return UpEnd::App;
            }
        }
        tap.push(&chunk[..take]);
        client.consume(take);
        if line_done {
            if let (Some(line), _) = tap.finish() {
                if let Some(id) = note_client_line(&line, rp) {
                    shared.pending().insert(id.to_string());
                }
            }
        }
    }
}

enum DownEnd {
    /// Astral hung up (or the read failed); `partial` is true when a line had been half forwarded.
    App { partial: bool },
    Stdout(String),
}

/// Astral → client, line-aware only to know which requests are answered.
async fn pump_down<R, O>(sock_r: &mut BufReader<R>, stdout: &mut O, shared: &Shared) -> DownEnd
where
    R: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    let mut tap = Tap::default();
    loop {
        let chunk = match sock_r.fill_buf().await {
            Ok([]) => {
                crate::bridge_log::log("ERROR", "disconnected: Astral closed the socket (Developer mode off, client disconnected, Astral quit or crashed)");
                return DownEnd::App { partial: tap.mid_line() };
            }
            Ok(c) => c,
            Err(e) => {
                crate::bridge_log::log("ERROR", &format!("disconnected: reading from Astral failed: {e}"));
                return DownEnd::App { partial: tap.mid_line() };
            }
        };
        let (take, line_done) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        if let Err(e) = stdout.write_all(&chunk[..take]).await {
            return DownEnd::Stdout(format!("writing to the client failed: {e}"));
        }
        if let Err(e) = stdout.flush().await {
            return DownEnd::Stdout(format!("writing to the client failed: {e}"));
        }
        tap.push(&chunk[..take]);
        sock_r.consume(take);
        if line_done {
            let (line, head) = tap.finish();
            let id = match line {
                Some(l) => response_id(&l),
                None => response_id_from_head(&head),
            };
            if let Some(id) = id {
                shared.pending().remove(&id);
            }
        }
    }
}

enum SessionEnd {
    ClientClosed,
    Client,
    AppDropped { down_partial: bool },
}

/// One connected stretch: copy both ways until either side ends.
async fn session<I, O>(link: &mut Link, client: &mut BufReader<I>, tap: &mut Tap, rp: &mut Replay, shared: &Shared, stdout: &mut O) -> SessionEnd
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
            UpEnd::App => SessionEnd::AppDropped { down_partial: false },
        },
        r = pump_down(sock_r, stdout, shared) => match r {
            DownEnd::App { partial } => SessionEnd::AppDropped { down_partial: partial },
            DownEnd::Stdout(why) => {
                crate::bridge_log::log("ERROR", &format!("disconnected: {why}"));
                SessionEnd::Client
            }
        },
    }
}

enum Next {
    Line(Option<Vec<u8>>),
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
            return Next::Line(tap.finish().0);
        }
    }
}

async fn read_replay_line<R: AsyncRead + Unpin>(r: &mut BufReader<R>) -> std::io::Result<Vec<u8>> {
    const MAX: usize = 1024 * 1024;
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
        if line.len() > MAX {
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
        let line = tokio::time::timeout(timeout, read_replay_line(&mut r))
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
    }
    Ok(((r, w), list_changed))
}

enum ReconnectEnd {
    Up(Link, bool),
    ClientClosed,
    Client(String),
    Refused(String),
}

const RECONNECTING: &str = "Astral is not reachable right now and astral-mcp is reconnecting. Retry in a few seconds.";

/// Retry with backoff until Astral takes the bridge back, while still answering
/// every client request (with an error) so none of them hangs.
#[allow(clippy::too_many_arguments)]
async fn reconnect<I, O>(paths: &DevPaths, token: &str, client: &mut BufReader<I>, tap: &mut Tap, rp: &mut Replay, stdout: &mut O, backoff: Backoff) -> ReconnectEnd
where
    I: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    let mut delay = backoff.initial;
    let mut attempt_no = 0u32;
    loop {
        attempt_no += 1;
        rp.seq += 1;
        let attempt = try_connect(paths, token, rp.init.clone(), rp.initialized.clone(), rp.seq, backoff.replay_timeout);
        tokio::pin!(attempt);
        let outcome = loop {
            tokio::select! {
                r = &mut attempt => break r,
                n = next_line(client, tap) => match n {
                    Next::Eof => return ReconnectEnd::ClientClosed,
                    Next::Err(e) => return ReconnectEnd::Client(e),
                    Next::Line(l) => if answer(l, rp, stdout).await.is_err() {
                        return ReconnectEnd::Client("writing to the client failed".into());
                    },
                },
            }
        };
        match outcome {
            Ok((link, list_changed)) => {
                crate::bridge_log::log("INFO", &format!("reconnected to Astral (attempt {attempt_no})"));
                return ReconnectEnd::Up(link, list_changed);
            }
            Err(BridgeError::Refused(m)) => return ReconnectEnd::Refused(m),
            Err(e) => crate::bridge_log::log("WARN", &format!("reconnect attempt {attempt_no} failed: {e}")),
        }
        let sleep = tokio::time::sleep(delay);
        tokio::pin!(sleep);
        loop {
            tokio::select! {
                () = &mut sleep => break,
                n = next_line(client, tap) => match n {
                    Next::Eof => return ReconnectEnd::ClientClosed,
                    Next::Err(e) => return ReconnectEnd::Client(e),
                    Next::Line(l) => if answer(l, rp, stdout).await.is_err() {
                        return ReconnectEnd::Client("writing to the client failed".into());
                    },
                },
            }
        }
        delay = (delay * 2).min(backoff.max);
    }
}

/// A client line seen while disconnected: requests get the "reconnecting" error.
async fn answer<O: AsyncWrite + Unpin>(line: Option<Vec<u8>>, rp: &mut Replay, stdout: &mut O) -> std::io::Result<()> {
    let Some(line) = line else { return Ok(()) };
    match note_client_line(&line, rp) {
        Some(id) => write_error(stdout, &id, RECONNECTING).await,
        None => Ok(()),
    }
}

/// Run the bridge until the client hangs up.
///
/// If Astral cannot be reached at start, every request is answered with the
/// cause and the call returns it once the client hangs up. Once a session has
/// been established, losing the app connection does not end the bridge: it
/// answers requests with an error, reconnects with the token it started with
/// (see `open`), replays the client's `initialize` and `initialized` to the new
/// app session (swallowing the duplicate answer), and tells the client the tool
/// list may have changed. If Astral refuses the token (Stop pressed, Developer
/// mode re-enabled, Astral restarted) the bridge ends with that reason: the
/// client has to restart the MCP server, as before.
///
/// # Errors
///
/// [`BridgeError`] saying why Astral could not be reached or why the session
/// ended; the caller prints it to stderr and exits non-zero.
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
    let first = async {
        let token = first_token(paths)?;
        let conn = open(paths, &token).await?;
        Ok::<_, BridgeError>((token, conn))
    }
    .await;
    let (token, conn) = match first {
        Ok(v) => v,
        Err(e) => {
            crate::bridge_log::log("ERROR", &format!("could not reach Astral: {e}; answering every request with that error until the client hangs up"));
            serve_unavailable(stdin, stdout, &e.to_string()).await;
            crate::bridge_log::log("INFO", "disconnected: the client hung up (Astral was unavailable the whole time)");
            return Err(e);
        }
    };
    crate::bridge_log::log("INFO", "connected: Astral accepted the handshake");
    let (r, w) = tokio::io::split(conn);
    let mut link: Link = (BufReader::new(r), w);
    let mut client = BufReader::new(stdin);
    let (mut tap, mut rp, shared) = (Tap::default(), Replay::default(), Shared::default());
    loop {
        match session(&mut link, &mut client, &mut tap, &mut rp, &shared, &mut stdout).await {
            SessionEnd::ClientClosed => return Ok(()),
            SessionEnd::Client => return Err(BridgeError::Closed),
            SessionEnd::AppDropped { down_partial } => {
                crate::bridge_log::log("WARN", "lost the connection to Astral; reconnecting");
                tap.on_drop();
                // A half-written response line must not run into the next frame.
                if down_partial && stdout.write_all(b"\n").await.is_err() {
                    return Err(BridgeError::Closed);
                }
                let lost: Vec<String> = shared.pending().drain().collect();
                for key in lost {
                    let Ok(id) = serde_json::from_str::<Value>(&key) else { continue };
                    let msg = "The connection to Astral dropped while this request was in flight; astral-mcp is reconnecting. Retry the call.";
                    if write_error(&mut stdout, &id, msg).await.is_err() {
                        return Err(BridgeError::Closed);
                    }
                }
                match reconnect(paths, &token, &mut client, &mut tap, &mut rp, &mut stdout, backoff).await {
                    ReconnectEnd::Up(mut new_link, list_changed) => {
                        if let Some(head) = tap.on_reconnect() {
                            let _ = new_link.1.write_all(&head).await;
                        }
                        if list_changed {
                            let note = json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" });
                            if write_value(&mut stdout, &note).await.is_err() {
                                return Err(BridgeError::Closed);
                            }
                        }
                        link = new_link;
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
                        // Stop, a re-enabled Developer mode or a restarted Astral
                        // rotated the token: end as before, so the client restarts
                        // the MCP server and gets a fresh token, with the reason on stderr.
                        let e = BridgeError::Refused(m);
                        crate::bridge_log::log("ERROR", &format!("could not resume: {e}"));
                        return Err(e);
                    }
                }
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
}
