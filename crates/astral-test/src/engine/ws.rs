//! One WebSocket to a browser's DevTools endpoint, shared by every tab, or the
//! same protocol over a pipe pair (`--remote-debugging-pipe`: JSON messages
//! separated by a NUL byte, [`Conn::over_pipe`]), which opens no port at all.
//!
//! Tabs are attached with `Target.attachToTarget { flatten: true }`, so
//! their commands go over this same socket carrying a `sessionId`. A reader
//! task matches replies to calls by `id` and hands events to the
//! [`SessionState`] of the session they belong to (a navigation drops the
//! cached isolated-world context, as on WebView2). When the socket closes,
//! every pending and later call fails with the reason: the runner reports it
//! as an engine error.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use astral_mcp::cdp::SessionState;
use futures_util::{SinkExt as _, StreamExt as _};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt as _, AsyncRead, AsyncWrite, AsyncWriteExt as _, BufReader};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;

/// Longest a single protocol call may take (a screenshot of a long page is
/// the slowest thing asked).
pub const CALL_TIMEOUT: Duration = Duration::from_secs(60);
/// Largest message accepted (full-page screenshots arrive as base64).
/// How long the WebSocket handshake with the browser may take: an endpoint
/// that accepts the TCP connection and never answers must not hang the run.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_MESSAGE: usize = 512 << 20;

type Pending = HashMap<u64, oneshot::Sender<Result<Value, String>>>;

/// A DevTools connection.
pub struct Conn {
    out: mpsc::UnboundedSender<String>,
    pending: Mutex<Pending>,
    next: AtomicU64,
    sessions: Mutex<HashMap<String, Arc<SessionState>>>,
    /// Worker sessions auto-attached under a watched page: only their
    /// `Network.webSocket*` events are of interest, and they go to the page's
    /// own state (#161).
    workers: Mutex<HashMap<String, Arc<SessionState>>>,
    detached: Mutex<HashSet<String>>,
    closed: Mutex<Option<String>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Conn {
    /// Connect to `ws://…`.
    ///
    /// # Errors
    ///
    /// The endpoint refused or is not a WebSocket.
    pub async fn connect(url: &str) -> Result<Arc<Self>, String> {
        Self::connect_within(url, CONNECT_TIMEOUT).await
    }

    /// [`Self::connect`] with its own handshake time limit.
    ///
    /// # Errors
    ///
    /// As [`Self::connect`], or no answer within `limit`.
    pub async fn connect_within(url: &str, limit: Duration) -> Result<Arc<Self>, String> {
        let cfg = WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
        let (ws, _) = tokio::time::timeout(limit, tokio_tungstenite::connect_async_with_config(url, Some(cfg), true))
            .await
            .map_err(|_| format!("the DevTools endpoint {url} did not answer the WebSocket handshake within {} ms", limit.as_millis()))?
            .map_err(|e| format!("could not connect to the DevTools endpoint {url}: {e}"))?;
        let (mut sink, mut stream) = ws.split();
        let (conn, mut rx) = Self::shell();
        tokio::spawn(async move {
            while let Some(m) = rx.recv().await {
                if sink.send(Message::text(m)).await.is_err() {
                    break;
                }
            }
            let _ = sink.close().await;
        });
        let weak = Arc::downgrade(&conn);
        tokio::spawn(async move {
            let reason = loop {
                match stream.next().await {
                    Some(Ok(Message::Text(t))) => match weak.upgrade() {
                        Some(c) => c.dispatch(t.as_str()),
                        None => return,
                    },
                    Some(Ok(Message::Close(_))) | None => break "the browser closed the DevTools connection".to_owned(),
                    Some(Err(e)) => break format!("the DevTools connection failed: {e}"),
                    Some(Ok(_)) => {}
                }
            };
            if let Some(c) = weak.upgrade() {
                c.fail_all(&reason);
            }
        });
        Ok(conn)
    }

    /// A connection whose transport is still to be attached: the sender side
    /// of its outgoing queue is in it, the receiver is returned.
    fn shell() -> (Arc<Self>, mpsc::UnboundedReceiver<String>) {
        let (tx, rx) = mpsc::unbounded_channel::<String>();
        let conn = Arc::new(Self {
            out: tx,
            pending: Mutex::new(HashMap::new()),
            next: AtomicU64::new(1),
            sessions: Mutex::new(HashMap::new()),
            workers: Mutex::new(HashMap::new()),
            detached: Mutex::new(HashSet::new()),
            closed: Mutex::new(None),
        });
        (conn, rx)
    }

    /// The protocol over a pipe pair (`--remote-debugging-pipe`): `write` is the
    /// browser's fd 3, `read` its fd 4, each message ends with a NUL byte. No
    /// port is opened, so nothing else on the machine can reach the browser.
    pub fn over_pipe<R, W>(read: R, write: W) -> Arc<Self>
    where
        R: AsyncRead + Unpin + Send + 'static,
        W: AsyncWrite + Unpin + Send + 'static,
    {
        let (conn, mut rx) = Self::shell();
        tokio::spawn(async move {
            let mut w = write;
            while let Some(m) = rx.recv().await {
                if w.write_all(m.as_bytes()).await.is_err() || w.write_all(&[0]).await.is_err() || w.flush().await.is_err() {
                    break;
                }
            }
            let _ = w.shutdown().await;
        });
        let weak = Arc::downgrade(&conn);
        tokio::spawn(async move {
            let mut r = BufReader::new(read);
            let mut frame = Vec::new();
            let reason = loop {
                match read_frame(&mut r, &mut frame).await {
                    Ok(true) => match weak.upgrade() {
                        Some(c) => {
                            if let Ok(t) = std::str::from_utf8(&frame) {
                                c.dispatch(t);
                            }
                            frame.clear();
                        }
                        None => return,
                    },
                    Ok(false) => break "the browser closed the DevTools pipe".to_owned(),
                    Err(e) => break format!("the DevTools pipe failed: {e}"),
                }
            };
            if let Some(c) = weak.upgrade() {
                c.fail_all(&reason);
            }
        });
        conn
    }

    /// Why the connection is closed, if it is.
    #[must_use]
    pub fn closed(&self) -> Option<String> {
        lock(&self.closed).clone()
    }

    fn fail_all(&self, reason: &str) {
        lock(&self.closed).get_or_insert_with(|| reason.to_owned());
        for (_, tx) in lock(&self.pending).drain() {
            let _ = tx.send(Err(reason.to_owned()));
        }
    }

    /// Route events of `session` to `state`.
    pub fn register(&self, session: &str, state: Arc<SessionState>) {
        lock(&self.sessions).insert(session.to_owned(), state);
    }

    pub fn unregister(&self, session: &str) {
        lock(&self.sessions).remove(session);
    }

    /// Has the browser detached this session (the tab closed or crashed)?
    #[must_use]
    pub fn is_detached(&self, session: &str) -> bool {
        lock(&self.detached).contains(session)
    }

    /// One incoming message.
    pub(crate) fn dispatch(self: &Arc<Self>, text: &str) {
        let Ok(v) = serde_json::from_str::<Value>(text) else { return };
        if let Some(id) = v.get("id").and_then(Value::as_u64) {
            if let Some(tx) = lock(&self.pending).remove(&id) {
                let _ = tx.send(reply_of(&v));
            }
            return;
        }
        let Some(method) = v.get("method").and_then(Value::as_str) else { return };
        let params = v.get("params").cloned().unwrap_or(Value::Null);
        match method {
            "Target.detachedFromTarget" => {
                if let Some(s) = params.get("sessionId").and_then(Value::as_str) {
                    lock(&self.detached).insert(s.to_owned());
                    lock(&self.sessions).remove(s);
                    lock(&self.workers).remove(s);
                }
            }
            // A Worker (or a frame in another process) of a page whose sockets are watched
            // (`Session::watch_sockets`): it starts paused. Turn its Network domain on, so its
            // sockets are reported too, and let it run.
            "Target.attachedToTarget" => {
                let parent = v.get("sessionId").and_then(Value::as_str);
                let child = params.get("sessionId").and_then(Value::as_str);
                if let (Some(parent), Some(child)) = (parent, child) {
                    let state = lock(&self.sessions).get(parent).cloned();
                    if let Some(state) = state {
                        let kind = params.pointer("/targetInfo/type").and_then(Value::as_str).unwrap_or_default();
                        let waiting = params.get("waitingForDebugger").and_then(Value::as_bool) == Some(true);
                        if matches!(kind, "worker" | "shared_worker") {
                            lock(&self.workers).insert(child.to_owned(), state);
                        }
                        let (conn, child) = (Arc::clone(self), child.to_owned());
                        let watch = matches!(kind, "worker" | "shared_worker");
                        tokio::spawn(async move {
                            if watch {
                                let _ = conn.call("Network.enable", json!({ "maxTotalBufferSize": 1_000_000, "maxResourceBufferSize": 100_000, "maxPostDataSize": 0 }), Some(&child)).await;
                            }
                            if waiting {
                                let _ = conn.call("Runtime.runIfWaitingForDebugger", json!({}), Some(&child)).await;
                            }
                        });
                    }
                }
            }
            "Inspector.targetCrashed" => {
                if let Some(s) = v.get("sessionId").and_then(Value::as_str) {
                    lock(&self.detached).insert(s.to_owned());
                }
            }
            _ => {}
        }
        if let Some(s) = v.get("sessionId").and_then(Value::as_str) {
            let state = lock(&self.sessions).get(s).cloned();
            if let Some(state) = state {
                state.on_event(method, &params);
            } else if astral_mcp::streams::NativeSockets::wants(method) {
                let worker = lock(&self.workers).get(s).cloned();
                if let Some(state) = worker {
                    state.on_event(method, &params);
                }
            }
        }
    }

    /// Send a command (on a tab's `session`, or to the browser) and wait for
    /// its result.
    ///
    /// # Errors
    ///
    /// The protocol error's message, a closed connection, a detached tab or
    /// no answer within [`CALL_TIMEOUT`].
    pub async fn call(&self, method: &str, params: Value, session: Option<&str>) -> Result<Value, String> {
        if let Some(r) = self.closed() {
            return Err(r);
        }
        if let Some(s) = session.filter(|s| self.is_detached(s)) {
            return Err(format!("the tab is gone (session {s} was detached: closed or crashed)"));
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut msg = json!({ "id": id, "method": method, "params": params });
        if let Some(s) = session {
            msg["sessionId"] = json!(s);
        }
        let (tx, rx) = oneshot::channel();
        lock(&self.pending).insert(id, tx);
        if self.out.send(msg.to_string()).is_err() {
            lock(&self.pending).remove(&id);
            return Err(self.closed().unwrap_or_else(|| "the DevTools connection is closed".into()));
        }
        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(r)) => r,
            Ok(Err(_)) => Err(self.closed().unwrap_or_else(|| "the DevTools connection is closed".into())),
            Err(_) => {
                lock(&self.pending).remove(&id);
                Err(format!("the browser did not answer {method} within {} s", CALL_TIMEOUT.as_secs()))
            }
        }
    }
}

/// Read one NUL-terminated message into `frame` (without the NUL): `true`
/// when one is complete, `false` at the end of the stream.
async fn read_frame<R: AsyncRead + Unpin>(r: &mut BufReader<R>, frame: &mut Vec<u8>) -> std::io::Result<bool> {
    loop {
        let chunk = r.fill_buf().await?;
        if chunk.is_empty() {
            return Ok(false);
        }
        let (take, done) = match chunk.iter().position(|b| *b == 0) {
            Some(i) => (i + 1, true),
            None => (chunk.len(), false),
        };
        frame.extend_from_slice(&chunk[..take - usize::from(done)]);
        r.consume(take);
        if done {
            return Ok(true);
        }
        if frame.len() > MAX_MESSAGE {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "a DevTools message is too large"));
        }
    }
}

/// A reply's `result`.
///
/// # Errors
///
/// The reply's error as text (`message`, `data`, `code`).
pub fn reply_of(v: &Value) -> Result<Value, String> {
    if let Some(e) = v.get("error") {
        let msg = e.get("message").and_then(Value::as_str).unwrap_or("the DevTools call failed");
        let data = e.get("data").and_then(Value::as_str).map(|d| format!(": {d}")).unwrap_or_default();
        let code = e.get("code").and_then(Value::as_i64).map(|c| format!(" ({c})")).unwrap_or_default();
        return Err(format!("{msg}{data}{code}").chars().take(500).collect());
    }
    Ok(v.get("result").cloned().unwrap_or_else(|| json!({})))
}

/// Does a protocol error say the browser does not implement the method?
#[must_use]
pub fn is_unsupported(err: &str) -> bool {
    let e = err.to_ascii_lowercase();
    e.contains("(-32601)") || e.contains("wasn't found") || (e.contains("not found") && e.contains("method")) || e.contains("not implemented") || e.contains("unknown method") || e.contains("unknownmethod")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replies_and_errors() {
        assert_eq!(reply_of(&json!({ "id": 1, "result": { "a": 1 } })).unwrap()["a"], 1);
        assert_eq!(reply_of(&json!({ "id": 1 })).unwrap(), json!({}));
        let e = reply_of(&json!({ "id": 1, "error": { "code": -32601, "message": "'Page.createIsolatedWorld' wasn't found" } })).unwrap_err();
        assert!(e.contains("(-32601)") && is_unsupported(&e));
        assert!(!is_unsupported("Cannot find context with specified id (-32000)"));
        assert!(is_unsupported("UnknownMethod"));
    }

    #[tokio::test]
    async fn an_endpoint_that_accepts_and_never_answers_times_out() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        // Accept, then say nothing.
        let hold = tokio::spawn(async move {
            let (s, _) = l.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(30)).await;
            drop(s);
        });
        let t0 = std::time::Instant::now();
        let e = Conn::connect_within(&format!("ws://127.0.0.1:{port}/devtools/browser/x"), Duration::from_millis(200)).await.err().unwrap();
        assert!(e.contains("did not answer") && t0.elapsed() < Duration::from_secs(5), "{e}");
        hold.abort();
    }

    /// A local WebSocket server that answers every call with its method and
    /// sends an event first.
    async fn echo_server() -> (String, tokio::task::JoinHandle<()>) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let h = tokio::spawn(async move {
            let (s, _) = l.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(s).await.unwrap();
            while let Some(Ok(Message::Text(t))) = ws.next().await {
                let v: Value = serde_json::from_str(t.as_str()).unwrap();
                let m = v["method"].as_str().unwrap().to_owned();
                if m == "Close.now" {
                    let _ = ws.close(None).await;
                    return;
                }
                if let Some(s) = v.get("sessionId") {
                    let ev = json!({ "method": "Page.frameNavigated", "sessionId": s, "params": { "frame": { "id": "F" } } });
                    ws.send(Message::text(ev.to_string())).await.unwrap();
                }
                let reply = if m == "Bad.method" {
                    json!({ "id": v["id"], "error": { "code": -32601, "message": "'Bad.method' wasn't found" } })
                } else {
                    json!({ "id": v["id"], "result": { "method": m, "session": v.get("sessionId") } })
                };
                ws.send(Message::text(reply.to_string())).await.unwrap();
            }
        });
        (format!("ws://{addr}"), h)
    }

    /// The pipe transport: NUL-separated JSON both ways; the end of the pipe fails every call.
    #[tokio::test]
    async fn calls_go_over_a_nul_separated_pipe() {
        let (ours, theirs) = tokio::io::duplex(1 << 16);
        let (r, w) = tokio::io::split(ours);
        let c = Conn::over_pipe(r, w);
        let browser = tokio::spawn(async move {
            let (br, mut bw) = tokio::io::split(theirs);
            let mut br = BufReader::new(br);
            let mut frame = Vec::new();
            // Two calls, answered in reverse order, with an event in between.
            let mut asked = Vec::new();
            for _ in 0..2 {
                assert!(read_frame(&mut br, &mut frame).await.unwrap());
                asked.push(serde_json::from_slice::<Value>(&frame).unwrap());
                frame.clear();
            }
            for v in asked.iter().rev() {
                bw.write_all(json!({ "method": "Page.loadEventFired", "params": {} }).to_string().as_bytes()).await.unwrap();
                bw.write_all(&[0]).await.unwrap();
                bw.write_all(json!({ "id": v["id"], "result": { "method": v["method"] } }).to_string().as_bytes()).await.unwrap();
                bw.write_all(&[0]).await.unwrap();
            }
            // Then the browser exits.
        });
        let (a, b) = tokio::join!(c.call("Browser.getVersion", json!({}), None), c.call("Target.getTargets", json!({}), None));
        assert_eq!(a.unwrap()["method"], "Browser.getVersion");
        assert_eq!(b.unwrap()["method"], "Target.getTargets");
        browser.await.unwrap();
        let e = c.call("Browser.getVersion", json!({}), None).await.unwrap_err();
        assert!(e.contains("closed the DevTools pipe"), "{e}");
    }

    #[tokio::test]
    async fn calls_are_matched_events_routed_and_a_close_fails_everything() {
        let (url, _h) = echo_server().await;
        let c = Conn::connect(&url).await.unwrap();
        assert_eq!(c.call("Browser.getVersion", json!({}), None).await.unwrap()["method"], "Browser.getVersion");
        let state = Arc::new(SessionState::default());
        c.register("S1", Arc::clone(&state));
        let r = c.call("Runtime.evaluate", json!({}), Some("S1")).await.unwrap();
        assert_eq!(r["session"], "S1");
        assert!(is_unsupported(&c.call("Bad.method", json!({}), None).await.unwrap_err()));
        c.dispatch(r#"{"method":"Target.detachedFromTarget","params":{"sessionId":"S1"}}"#);
        assert!(c.call("Runtime.evaluate", json!({}), Some("S1")).await.unwrap_err().contains("detached"));
        let _ = c.call("Close.now", json!({}), None).await;
        let e = c.call("Browser.getVersion", json!({}), None).await.unwrap_err();
        assert!(e.contains("closed"), "{e}");
        assert!(c.closed().is_some());
    }

    #[tokio::test]
    async fn a_workers_sockets_reach_the_pages_state_and_nothing_else_of_the_worker_does() {
        let (url, _h) = echo_server().await;
        let c = Conn::connect(&url).await.unwrap();
        let state = Arc::new(SessionState::default());
        c.register("PAGE", Arc::clone(&state));
        // A Worker attaches under the page, and a frame in another process too.
        c.dispatch(r#"{"method":"Target.attachedToTarget","sessionId":"PAGE","params":{"sessionId":"W1","waitingForDebugger":true,"targetInfo":{"type":"worker"}}}"#);
        c.dispatch(r#"{"method":"Target.attachedToTarget","sessionId":"PAGE","params":{"sessionId":"F1","waitingForDebugger":true,"targetInfo":{"type":"iframe"}}}"#);
        c.dispatch(r#"{"method":"Network.webSocketCreated","sessionId":"W1","params":{"requestId":"r1","url":"ws://127.0.0.1/ws"}}"#);
        c.dispatch(r#"{"method":"Network.webSocketCreated","sessionId":"F1","params":{"requestId":"r2","url":"ws://127.0.0.1/frame"}}"#);
        // A navigation event from the Worker's session must not drop the page's context.
        c.dispatch(r#"{"method":"Page.frameNavigated","sessionId":"W1","params":{"frame":{"id":"F"}}}"#);
        let listed: Value = serde_json::from_str(&state.sockets().merge_list(r#"{"streams":[]}"#).unwrap()).unwrap();
        let urls: Vec<&str> = listed["streams"].as_array().unwrap().iter().filter_map(|s| s["url"].as_str()).collect();
        assert_eq!(urls, ["ws://127.0.0.1/ws"], "the Worker's socket is the page's, the iframe's session is not watched");
        // Gone with its session.
        c.dispatch(r#"{"method":"Target.detachedFromTarget","params":{"sessionId":"W1"}}"#);
        c.dispatch(r#"{"method":"Network.webSocketClosed","sessionId":"W1","params":{"requestId":"r1"}}"#);
        let listed: Value = serde_json::from_str(&state.sockets().merge_list(r#"{"streams":[]}"#).unwrap()).unwrap();
        assert_eq!(listed["streams"][0]["state"], "connecting", "events of a detached Worker are ignored");
    }
}
