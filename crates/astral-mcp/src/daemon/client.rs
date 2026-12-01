//! The bridge's side of one call to `astrald` (#160).
//!
//! One connection per call: connect, authenticate with the grant the bridge
//! holds (the same token as the app's), replay the client's `initialize` and
//! `notifications/initialized`, send the request, and pass back what the
//! service says until the answer arrives. The service's own requests to the
//! client (`roots/list`: which project the agent works in) are forwarded under
//! a bridge-owned id and their answers routed back ([`Waiters`]). Progress and
//! log notifications are forwarded; anything else the service says is not.
//!
//! The call runs in its own task: the bridge keeps answering the client while
//! a test runs. What it has to say goes through `out` (lines for the client's
//! stdout), which the bridge writes between its own lines.
//!
//! Client lines meant for a running call reach it through [`Registry::route`],
//! whether Astral is connected meanwhile or not: the client's answer to the
//! service's `roots/list` (a bridge-owned `astral-bg-…` id), and a
//! `notifications/cancelled` for the call's request id. A cancellation is
//! forwarded to the service, which stops the run; the call then ends without an
//! answer (the client gave the request up) and its connection is closed, so the
//! service closes the browser.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use crate::transport::{self, DevPaths, TransportError};

/// How long the service may take to accept the connection and the token.
/// With socket activation this includes the process starting.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
/// How long the replayed `initialize` may take.
const INIT_TIMEOUT: Duration = Duration::from_secs(15);
/// How long the client has to answer a request of the service's.
const CLIENT_ANSWER_TIMEOUT: Duration = Duration::from_secs(10);
/// The largest line read from the service.
const MAX_LINE: usize = 32 * 1024 * 1024;

/// The prefix of the ids the bridge gives the service's requests to the client.
pub const ID_PREFIX: &str = "astral-bg-";

/// What the bridge tells the agent when the service dies mid-call.
pub const DIED: &str = "The background service stopped while running this call (it crashed or was restarted). Retry the call; if it keeps failing, open Astral.";

/// Answers the client gave to the service's requests, by the bridge-owned id.
pub type Waiters = Arc<Mutex<HashMap<String, oneshot::Sender<Value>>>>;

/// How long a cancelled call waits for the service to acknowledge before its
/// connection is closed anyway.
const CANCEL_GRACE: Duration = Duration::from_secs(2);

/// The background calls in flight, shared by the bridge's reader (which routes
/// client lines here) and the call tasks.
#[derive(Clone, Default)]
pub struct Registry {
    waiters: Waiters,
    /// Lines for a running call's connection (its cancellation), by the client's request id.
    calls: Arc<Mutex<HashMap<String, mpsc::UnboundedSender<Vec<u8>>>>>,
}

impl Registry {
    /// A background call is running: client lines may be meant for it.
    #[must_use]
    pub fn busy(&self) -> bool {
        !self.calls.lock().unwrap_or_else(PoisonError::into_inner).is_empty()
    }

    /// A client line for a running call: its answer to the service's request,
    /// or the cancellation of the call. `true` when it was one (and must go
    /// nowhere else).
    #[must_use]
    pub fn route(&self, line: &[u8]) -> bool {
        if deliver(&self.waiters, line) {
            return true;
        }
        let Ok(v) = serde_json::from_slice::<Value>(line) else { return false };
        if v.get("method").and_then(Value::as_str) != Some("notifications/cancelled") || v.get("id").is_some() {
            return false;
        }
        let Some(key) = v.pointer("/params/requestId").map(Value::to_string) else { return false };
        let tx = self.calls.lock().unwrap_or_else(PoisonError::into_inner).get(&key).cloned();
        match tx {
            Some(tx) => {
                let mut l = line.to_vec();
                if !l.ends_with(b"\n") {
                    l.push(b'\n');
                }
                let _ = tx.send(l);
                true
            }
            None => false,
        }
    }

    /// Make the call `id` routable now, before its task runs, so a
    /// cancellation sent right after the request is not missed.
    #[must_use]
    pub fn register(&self, id: &Value) -> mpsc::UnboundedReceiver<Vec<u8>> {
        let (tx, rx) = mpsc::unbounded_channel();
        self.calls.lock().unwrap_or_else(PoisonError::into_inner).insert(id.to_string(), tx);
        rx
    }

    fn unregister(&self, id: &Value) {
        self.calls.lock().unwrap_or_else(PoisonError::into_inner).remove(&id.to_string());
    }
}

/// The connection to the service.
#[cfg(unix)]
pub type Conn = tokio::net::UnixStream;
/// The connection to the service.
#[cfg(windows)]
pub type Conn = tokio::net::windows::named_pipe::NamedPipeClient;
/// The connection to the service.
#[cfg(not(any(unix, windows)))]
pub type Conn = tokio::io::DuplexStream;

/// Connect to the service at `paths` (see `daemon_paths`) and authenticate
/// with `token`. `None`: not installed, not running, gave up, or refused.
///
/// Windows has no socket activation: a service that exited when idle is
/// started with `schtasks /Run` (a no-op when the task is not installed) and
/// connected to once its pipe appears, within [`CONNECT_TIMEOUT`]. Not
/// verified on Windows.
pub async fn connect(paths: &DevPaths, token: &str) -> Option<Conn> {
    #[cfg(windows)]
    let attempt = start_and_open(paths, token);
    #[cfg(not(windows))]
    let attempt = open(paths, token);
    match tokio::time::timeout(CONNECT_TIMEOUT, attempt).await {
        Ok(Ok(c)) => Some(c),
        Ok(Err(e)) => {
            crate::bridge_log::log("INFO", &format!("background service not available: {e}"));
            None
        }
        Err(_) => {
            crate::bridge_log::log("WARN", "background service did not answer in time");
            None
        }
    }
}

#[cfg(unix)]
async fn open(paths: &DevPaths, token: &str) -> Result<Conn, TransportError> {
    let mut s = tokio::net::UnixStream::connect(&paths.socket).await?;
    transport::client_handshake_as(&mut s, token, paths.bridge_id.as_deref()).await?;
    Ok(s)
}

/// Open; if the pipe is not there, run the scheduled task and retry until it is.
#[cfg(windows)]
async fn start_and_open(paths: &DevPaths, token: &str) -> Result<Conn, TransportError> {
    match open(paths, token).await {
        Ok(c) => return Ok(c),
        // Refused (a bad token) is final; only a missing pipe means "not running".
        Err(TransportError::Auth(m)) => return Err(TransportError::Auth(m)),
        Err(_) => {}
    }
    // CREATE_NO_WINDOW: no console flashes up.
    let started = tokio::process::Command::new("schtasks")
        .args(["/Run", "/TN", super::supervisor::TASK_NAME])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .creation_flags(0x0800_0000)
        .status()
        .await
        .is_ok_and(|s| s.success());
    if !started {
        return Err(TransportError::Insecure("the background service's task is not installed".into()));
    }
    crate::bridge_log::log("INFO", "background service started with schtasks /Run");
    loop {
        tokio::time::sleep(Duration::from_millis(200)).await;
        match open(paths, token).await {
            Ok(c) => return Ok(c),
            Err(TransportError::Auth(m)) => return Err(TransportError::Auth(m)),
            Err(_) => {}
        }
    }
}

#[cfg(windows)]
async fn open(paths: &DevPaths, token: &str) -> Result<Conn, TransportError> {
    // The server's user is checked inside `connect_pipe`, before the token goes anywhere.
    let mut s = transport::connect_pipe(paths).await?.map_err(|f| TransportError::Insecure(format!("{f:?}")))?;
    transport::client_handshake_as(&mut s, token, paths.bridge_id.as_deref()).await?;
    Ok(s)
}

#[cfg(not(any(unix, windows)))]
#[allow(clippy::unused_async)]
async fn open(_paths: &DevPaths, _token: &str) -> Result<Conn, TransportError> {
    Err(TransportError::Unsupported)
}

/// One call to make.
#[derive(Debug, Clone)]
pub struct Call {
    /// The client's request id.
    pub id: Value,
    /// The client's request line.
    pub line: Vec<u8>,
    /// The client's `initialize` (a minimal one is sent when there is none).
    pub init: Option<Vec<u8>>,
    pub initialized: Option<Vec<u8>>,
    /// Makes the bridge-owned ids of this call unique.
    pub seq: u64,
}

/// A JSON-RPC error line for the client.
#[must_use]
pub fn error_line(id: &Value, message: &str) -> Vec<u8> {
    let mut v = json!({ "jsonrpc": "2.0", "id": id, "error": { "code": crate::bridge::UNAVAILABLE_CODE, "message": message } }).to_string().into_bytes();
    v.push(b'\n');
    v
}

fn line_of(v: &Value) -> Vec<u8> {
    let mut l = v.to_string().into_bytes();
    l.push(b'\n');
    l
}

async fn read_line<R: AsyncRead + Unpin>(r: &mut BufReader<R>) -> std::io::Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    Ok(read_line_into(r, &mut line).await?.then_some(line))
}

/// Read into `line` until it holds a whole line (`true`) or the stream ends
/// (`false`). Cancel-safe: what was read so far stays in `line`.
async fn read_line_into<R: AsyncRead + Unpin>(r: &mut BufReader<R>, line: &mut Vec<u8>) -> std::io::Result<bool> {
    loop {
        let chunk = r.fill_buf().await?;
        if chunk.is_empty() {
            return Ok(false);
        }
        let (take, done) = match chunk.iter().position(|b| *b == b'\n') {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        line.extend_from_slice(&chunk[..take]);
        r.consume(take);
        if done {
            return Ok(true);
        }
        if line.len() > MAX_LINE {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "the background service sent an overlong line"));
        }
    }
}

/// Run `call` on an authenticated connection and send everything the client
/// must see to `out`. Ends with exactly one answer to `call.id`, unless the
/// client cancelled the call (then with none, as MCP asks).
pub async fn run_call<S>(stream: S, call: Call, out: mpsc::UnboundedSender<Vec<u8>>, reg: Registry)
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let ctl = reg.register(&call.id);
    run_registered(stream, call, out, reg, ctl).await;
}

/// [`run_call`] for a call already [`Registry::register`]ed (with its receiver).
pub async fn run_registered<S>(stream: S, call: Call, out: mpsc::UnboundedSender<Vec<u8>>, reg: Registry, ctl: mpsc::UnboundedReceiver<Vec<u8>>)
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let id = call.id.clone();
    let res = exchange(stream, &call, &out, &reg.waiters, ctl).await;
    reg.unregister(&id);
    let answer = match res {
        Ok(Some(line)) => line,
        Ok(None) => {
            crate::bridge_log::log("INFO", "background call cancelled by the client");
            return;
        }
        Err(e) => {
            crate::bridge_log::log("WARN", &format!("background call failed: {e}"));
            error_line(&id, &e)
        }
    };
    let _ = out.send(answer);
}

/// `Ok(None)`: the client cancelled the call.
async fn exchange<S>(stream: S, call: &Call, out: &mpsc::UnboundedSender<Vec<u8>>, waiters: &Waiters, mut ctl: mpsc::UnboundedReceiver<Vec<u8>>) -> Result<Option<Vec<u8>>, String>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let (rd, mut wr) = tokio::io::split(stream);
    let mut rd = BufReader::new(rd);
    let io = |e: std::io::Error| format!("{DIED} ({e})");

    // The client's handshake, under a bridge-owned id.
    let mut init: Value = call
        .init
        .as_deref()
        .and_then(|l| serde_json::from_slice(l).ok())
        .unwrap_or_else(|| json!({ "jsonrpc": "2.0", "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "astral-mcp", "version": env!("CARGO_PKG_VERSION") } } }));
    let init_id = format!("{ID_PREFIX}init-{}", call.seq);
    init["id"] = json!(init_id);
    wr.write_all(&line_of(&init)).await.map_err(io)?;
    let wait_init = async {
        loop {
            let Some(line) = read_line(&mut rd).await? else { return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "closed")) };
            if serde_json::from_slice::<Value>(&line).is_ok_and(|v| v.get("id") == Some(&json!(init_id))) {
                return Ok(());
            }
        }
    };
    tokio::time::timeout(INIT_TIMEOUT, wait_init).await.map_err(|_| "The background service did not answer. Retry, or open Astral.".to_owned())?.map_err(io)?;
    let note = call.initialized.clone().unwrap_or_else(|| line_of(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })));
    wr.write_all(&note).await.map_err(io)?;
    let mut req = call.line.clone();
    if !req.ends_with(b"\n") {
        req.push(b'\n');
    }
    wr.write_all(&req).await.map_err(io)?;
    wr.flush().await.map_err(io)?;

    let mut asked = 0u64;
    let mut buf = Vec::new();
    // Set once the client cancelled: the call ends at the service's answer or then.
    let mut cancelled: Option<tokio::time::Instant> = None;
    loop {
        let more = tokio::select! {
            r = read_line_into(&mut rd, &mut buf) => r,
            Some(note) = ctl.recv(), if cancelled.is_none() => {
                // The client gave the request up: tell the service, which stops the run.
                wr.write_all(&note).await.map_err(io)?;
                wr.flush().await.map_err(io)?;
                cancelled = Some(tokio::time::Instant::now() + CANCEL_GRACE);
                continue;
            }
            () = until(cancelled) => {
                let _ = wr.shutdown().await;
                return Ok(None);
            }
        };
        let line = std::mem::take(&mut buf);
        if !more.map_err(io)? {
            return if cancelled.is_some() { Ok(None) } else { Err(DIED.to_owned()) };
        }
        let Ok(msg) = serde_json::from_slice::<Value>(&line) else { continue };
        match (msg.get("method").and_then(Value::as_str), msg.get("id")) {
            // The service asks the client something (roots/list).
            (Some(_), Some(their_id)) => {
                asked += 1;
                let ours = format!("{ID_PREFIX}{}-{asked}", call.seq);
                let (tx, rx) = oneshot::channel();
                waiters.lock().unwrap_or_else(PoisonError::into_inner).insert(json!(ours).to_string(), tx);
                let mut fwd = msg.clone();
                fwd["id"] = json!(ours);
                let _ = out.send(line_of(&fwd));
                let reply = if let Ok(Ok(mut answer)) = tokio::time::timeout(CLIENT_ANSWER_TIMEOUT, rx).await {
                    answer["id"] = their_id.clone();
                    answer
                } else {
                    waiters.lock().unwrap_or_else(PoisonError::into_inner).remove(&json!(ours).to_string());
                    json!({ "jsonrpc": "2.0", "id": their_id, "error": { "code": -32603, "message": "the client did not answer" } })
                };
                wr.write_all(&line_of(&reply)).await.map_err(io)?;
                wr.flush().await.map_err(io)?;
            }
            (Some(method), None) => {
                if matches!(method, "notifications/progress" | "notifications/message") {
                    let _ = out.send(if line.ends_with(b"\n") { line } else { line_of(&msg) });
                }
            }
            (None, Some(rid)) if *rid == call.id => {
                let _ = wr.shutdown().await;
                if cancelled.is_some() {
                    return Ok(None);
                }
                return Ok(Some(if line.ends_with(b"\n") { line } else { line_of(&msg) }));
            }
            _ => {}
        }
    }
}

async fn until(at: Option<tokio::time::Instant>) {
    match at {
        Some(at) => tokio::time::sleep_until(at).await,
        None => std::future::pending().await,
    }
}

/// A client line that answers one of the service's requests: hand it to the
/// waiting call. `true` when it was one (and must not go anywhere else).
#[must_use]
pub fn deliver(waiters: &Waiters, line: &[u8]) -> bool {
    let Ok(v) = serde_json::from_slice::<Value>(line) else { return false };
    if v.get("method").is_some() {
        return false;
    }
    let Some(key) = v.get("id").filter(|i| i.as_str().is_some_and(|s| s.starts_with(ID_PREFIX))).map(Value::to_string) else { return false };
    let tx = waiters.lock().unwrap_or_else(PoisonError::into_inner).remove(&key);
    if let Some(tx) = tx {
        let _ = tx.send(v);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fake service on the other end of a duplex: answers initialize, asks
    /// for roots, sends progress and a stray notification, then the result.
    #[tokio::test]
    async fn a_call_replays_the_handshake_forwards_roots_and_returns_the_answer() {
        let (bridge_side, svc_side) = tokio::io::duplex(1 << 16);
        let (out_tx, mut out_rx) = mpsc::unbounded_channel();
        let reg = Registry::default();
        let waiters = reg.waiters.clone();
        let call = Call {
            id: json!(7),
            line: br#"{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"test_list","arguments":{}}}"#.to_vec(),
            init: Some(br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{"roots":{}},"clientInfo":{"name":"c","version":"1"}}}"#.to_vec()),
            initialized: None,
            seq: 3,
        };
        let task = tokio::spawn(run_call(bridge_side, call, out_tx, reg.clone()));

        let (sr, mut sw) = tokio::io::split(svc_side);
        let mut sr = BufReader::new(sr).lines();
        let init: Value = serde_json::from_str(&sr.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(init["id"], "astral-bg-init-3");
        assert_eq!(init["params"]["clientInfo"]["name"], "c");
        sw.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":\"astral-bg-init-3\",\"result\":{}}\n").await.unwrap();
        let initialized: Value = serde_json::from_str(&sr.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(initialized["method"], "notifications/initialized");
        let req: Value = serde_json::from_str(&sr.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(req["id"], 7);

        // The service asks for roots: the bridge forwards it under its own id.
        sw.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":0,\"method\":\"roots/list\"}\n").await.unwrap();
        let asked: Value = serde_json::from_slice(&out_rx.recv().await.unwrap()).unwrap();
        assert_eq!(asked["method"], "roots/list");
        assert_eq!(asked["id"], "astral-bg-3-1");
        assert!(deliver(&waiters, br#"{"jsonrpc":"2.0","id":"astral-bg-3-1","result":{"roots":[{"uri":"file:///p"}]}}"#));
        assert!(!deliver(&waiters, br#"{"jsonrpc":"2.0","id":5,"result":{}}"#), "not ours");
        let reply: Value = serde_json::from_str(&sr.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(reply["id"], 0, "answered under the service's id");
        assert_eq!(reply["result"]["roots"][0]["uri"], "file:///p");

        sw.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/tools/list_changed\"}\n").await.unwrap();
        sw.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progress\":1}}\n").await.unwrap();
        sw.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":7,\"result\":{\"content\":[]}}\n").await.unwrap();
        let progress: Value = serde_json::from_slice(&out_rx.recv().await.unwrap()).unwrap();
        assert_eq!(progress["method"], "notifications/progress", "list_changed was not forwarded");
        let answer: Value = serde_json::from_slice(&out_rx.recv().await.unwrap()).unwrap();
        assert_eq!(answer["id"], 7);
        assert!(answer.get("result").is_some());
        task.await.unwrap();
    }

    #[tokio::test]
    async fn a_service_that_dies_mid_call_gives_one_error() {
        let (bridge_side, svc_side) = tokio::io::duplex(1 << 16);
        let (out_tx, mut out_rx) = mpsc::unbounded_channel();
        let call = Call { id: json!("q"), line: br#"{"jsonrpc":"2.0","id":"q","method":"tools/call","params":{"name":"test_run"}}"#.to_vec(), init: None, initialized: None, seq: 1 };
        let task = tokio::spawn(run_call(bridge_side, call, out_tx, Registry::default()));
        let (sr, mut sw) = tokio::io::split(svc_side);
        let mut sr = BufReader::new(sr).lines();
        let _init = sr.next_line().await.unwrap().unwrap();
        sw.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":\"astral-bg-init-1\",\"result\":{}}\n").await.unwrap();
        let _ = sr.next_line().await;
        let _ = sr.next_line().await;
        drop(sw);
        drop(sr);
        task.await.unwrap();
        let err: Value = serde_json::from_slice(&out_rx.recv().await.unwrap()).unwrap();
        assert_eq!(err["id"], "q");
        assert!(err["error"]["message"].as_str().unwrap().contains("background service stopped"));
        assert!(out_rx.try_recv().is_err(), "exactly one answer");
    }

    /// A cancellation reaches the service; the call ends without an answer and
    /// its connection closes (the service then closes the browser).
    #[tokio::test]
    async fn a_cancelled_call_is_forwarded_and_ends_without_an_answer() {
        let (bridge_side, svc_side) = tokio::io::duplex(1 << 16);
        let (out_tx, mut out_rx) = mpsc::unbounded_channel();
        let reg = Registry::default();
        let call = Call { id: json!(9), line: br#"{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"test_run"}}"#.to_vec(), init: None, initialized: None, seq: 2 };
        assert!(!reg.busy());
        let task = tokio::spawn(run_call(bridge_side, call, out_tx, reg.clone()));
        let (sr, mut sw) = tokio::io::split(svc_side);
        let mut sr = BufReader::new(sr).lines();
        let _init = sr.next_line().await.unwrap().unwrap();
        sw.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":\"astral-bg-init-2\",\"result\":{}}\n").await.unwrap();
        let _initialized = sr.next_line().await.unwrap().unwrap();
        let _req = sr.next_line().await.unwrap().unwrap();
        assert!(reg.busy());
        // Not this call's: left alone.
        assert!(!reg.route(br#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":8}}"#));
        assert!(reg.route(br#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":9,"reason":"user"}}"#));
        let fwd: Value = serde_json::from_str(&sr.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(fwd["method"], "notifications/cancelled");
        assert_eq!(fwd["params"]["requestId"], 9);
        // The service never answers: after the grace the connection is closed.
        let eof = tokio::time::timeout(CANCEL_GRACE + Duration::from_secs(3), sr.next_line()).await.expect("closed in time");
        assert!(matches!(eof, Ok(None)), "{eof:?}");
        task.await.unwrap();
        assert!(out_rx.try_recv().is_err(), "no answer to a cancelled request");
        assert!(!reg.busy());
    }
}
