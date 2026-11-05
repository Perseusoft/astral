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
    let stream = match connect(paths).await {
        Ok(s) => s,
        Err(e) => {
            serve_unavailable(stdin, stdout, &e.to_string()).await;
            return Err(e);
        }
    };
    let (mut sock_r, mut sock_w) = tokio::io::split(stream);
    let up = async {
        let _ = tokio::io::copy(&mut stdin, &mut sock_w).await;
        let _ = sock_w.shutdown().await;
    };
    let down = async {
        let _ = tokio::io::copy(&mut sock_r, &mut stdout).await;
        let _ = stdout.flush().await;
    };
    tokio::select! {
        // The client hung up: that is a normal end.
        () = up => Ok(()),
        // Astral hung up first: say so.
        () = down => Err(BridgeError::Closed),
    }
}
