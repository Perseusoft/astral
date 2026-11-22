//! The stdio bridge: what `claude mcp add astral -- astral-mcp` launches.
//!
//! It makes no MCP decisions. It reads the token Astral wrote, connects to
//! Astral's socket, authenticates, and from then on copies bytes: MCP's stdio
//! transport is newline-delimited JSON-RPC, and so is the socket after the
//! handshake. Every tool, permission and notification lives in the app.
//!
//! When Astral cannot be reached it still behaves as an MCP server for just
//! long enough to say why: every request is answered with a JSON-RPC error
//! naming the cause (not running, Developer mode off, token rotated), because
//! a bridge that simply exits shows up in the agent as an unexplained failure.

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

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
    #[error("Astral closed the MCP session (Developer mode turned off, the client was disconnected, or Astral quit)")]
    Closed,
}

#[cfg(unix)]
async fn connect(paths: &DevPaths) -> Result<tokio::net::UnixStream, BridgeError> {
    let Ok(token) = transport::read_token(paths) else {
        return Err(BridgeError::NotRunning);
    };
    let mut stream = match tokio::net::UnixStream::connect(&paths.socket).await {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(BridgeError::NotRunning),
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => return Err(BridgeError::Stale),
        Err(e) => return Err(BridgeError::Transport(e.into())),
    };
    transport::client_handshake(&mut stream, &token).await.map_err(|e| match e {
        TransportError::Auth(m) => BridgeError::Refused(m),
        other => BridgeError::Transport(other),
    })?;
    Ok(stream)
}

#[cfg(windows)]
async fn connect(paths: &DevPaths) -> Result<tokio::net::windows::named_pipe::NamedPipeClient, BridgeError> {
    let Ok(token) = transport::read_token(paths) else {
        return Err(BridgeError::NotRunning);
    };
    // The server's user is checked inside `connect_pipe`, before the token
    // goes anywhere.
    let mut stream = match transport::connect_pipe(paths).await? {
        Ok(s) => s,
        Err(transport::PipeOpenFailure::Busy) => return Err(BridgeError::Stale),
        Err(_) => return Err(BridgeError::NotRunning),
    };
    transport::client_handshake(&mut stream, &token).await.map_err(|e| match e {
        TransportError::Auth(m) => BridgeError::Refused(m),
        other => BridgeError::Transport(other),
    })?;
    Ok(stream)
}

#[cfg(not(any(unix, windows)))]
#[allow(clippy::unused_async)]
async fn connect(_paths: &DevPaths) -> Result<tokio::io::DuplexStream, BridgeError> {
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
        let reply = json!({ "jsonrpc": "2.0", "id": id, "error": { "code": UNAVAILABLE_CODE, "message": err } });
        let mut out = reply.to_string();
        out.push('\n');
        if stdout.write_all(out.as_bytes()).await.is_err() || stdout.flush().await.is_err() {
            break;
        }
    }
}

/// Run the bridge until either side closes.
///
/// # Errors
///
/// [`BridgeError`] saying why Astral could not be reached or why the session
/// ended; the caller prints it to stderr and exits non-zero.
pub async fn run<I, O>(paths: &DevPaths, mut stdin: I, mut stdout: O) -> Result<(), BridgeError>
where
    I: AsyncRead + Unpin,
    O: AsyncWrite + Unpin,
{
    crate::bridge_log::log("INFO", &format!("connecting to {}", paths.socket.display()));
    let stream = match connect(paths).await {
        Ok(s) => s,
        Err(e) => {
            crate::bridge_log::log("ERROR", &format!("could not reach Astral: {e}; answering every request with that error until the client hangs up"));
            serve_unavailable(stdin, stdout, &e.to_string()).await;
            crate::bridge_log::log("INFO", "disconnected: the client hung up (Astral was unavailable the whole time)");
            return Err(e);
        }
    };
    crate::bridge_log::log("INFO", "connected: Astral accepted the handshake");
    let (mut sock_r, mut sock_w) = tokio::io::split(stream);
    // Client → Astral. The bytes are forwarded as they arrive, in order, in
    // chunks of at most the read buffer: a line of any length (a screenshot
    // result is megabytes) is never held whole. Only the first line that fits in
    // `PEEK_BYTES` and is an `initialize` request is looked at, for the client's name.
    let up = async {
        let mut reader = BufReader::new(&mut stdin);
        let mut peek: Vec<u8> = Vec::new();
        let mut peek_overflow = false;
        let mut named = false;
        loop {
            let chunk = match reader.fill_buf().await {
                Ok([]) => return Ok(()),
                Ok(c) => c,
                Err(e) => return Err(format!("reading the client's stdin failed: {e}")),
            };
            let (take, line_done) = match chunk.iter().position(|b| *b == b'\n') {
                Some(i) => (i + 1, true),
                None => (chunk.len(), false),
            };
            if !named && !peek_overflow {
                if peek.len() + take > PEEK_BYTES {
                    peek_overflow = true;
                    peek.clear();
                } else {
                    peek.extend_from_slice(&chunk[..take]);
                }
            }
            if let Err(e) = sock_w.write_all(&chunk[..take]).await {
                return Err(format!("writing to Astral failed: {e}"));
            }
            reader.consume(take);
            if line_done {
                if !named && !peek_overflow {
                    if let Some(who) = client_of_initialize(&peek) {
                        named = true;
                        crate::bridge_log::log("INFO", &format!("client: {who}"));
                    }
                }
                peek.clear();
                peek_overflow = false;
            }
        }
    };
    let down = async { tokio::io::copy(&mut sock_r, &mut stdout).await };
    tokio::select! {
        r = up => {
            let _ = sock_w.shutdown().await;
            match r {
                // The client hung up: that is a normal end.
                Ok(()) => {
                    crate::bridge_log::log("INFO", "disconnected: the client closed stdin");
                    Ok(())
                }
                Err(why) => {
                    crate::bridge_log::log("ERROR", &format!("disconnected: {why}"));
                    Err(BridgeError::Closed)
                }
            }
        }
        // Astral hung up first (or the copy failed): say which.
        r = down => {
            let _ = stdout.flush().await;
            match r {
                Ok(bytes) => crate::bridge_log::log("ERROR", &format!("disconnected: Astral closed the socket first after {bytes} bytes (Developer mode off, client disconnected, Astral quit or crashed)")),
                Err(e) => crate::bridge_log::log("ERROR", &format!("disconnected: copying from Astral to the client failed: {e}")),
            }
            Err(BridgeError::Closed)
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
