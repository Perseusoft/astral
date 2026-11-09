//! The local channel between the stdio bridge and the running app.
//!
//! ## Shape
//!
//! A Unix domain socket in the app's data directory — never a TCP port, so
//! nothing on the network and no other machine can reach it, and no browser
//! page can `fetch` it:
//!
//! ```text
//! ~/Library/Application Support/astral/dev/      0700, owned by the user
//!   mcp.sock                                     0600
//!   token                                        0600, 64 hex chars, rotated on every enable and every disconnect
//! ```
//!
//! ## Who may connect
//!
//! Three checks, each sufficient against a different attacker:
//!
//! 1. **Filesystem permissions.** The directory is 0700 and verified to be
//!    owned by us and not a symlink; another local user cannot traverse it.
//! 2. **Peer uid** (`getpeereid` via `UnixStream::peer_cred`). A connection
//!    from any uid other than ours is dropped before a byte is read.
//! 3. **Token.** The first line must carry the current token, compared in
//!    constant time, within [`AUTH_TIMEOUT`]. This is what makes "disconnect"
//!    final: rotating the token locks out a bridge that read the old one, and
//!    what separates "this user's agent that the user configured" from "a
//!    stale socket path guessed by a process that cannot read the token file".
//!
//! Same-uid processes can read the token file — that is the trust boundary of
//! every per-user local IPC on a desktop OS, and the reason Developer mode is
//! off by default and says so in its UI.
//!
//! ## Handshake
//!
//! ```text
//! bridge → app:  {"astral_dev_mcp":1,"token":"<hex>"}\n
//! app → bridge:  {"ok":true}\n            | {"ok":false,"error":"…"}\n  (then close)
//! ```
//!
//! After that, the stream is newline-delimited JSON-RPC, i.e. exactly MCP's
//! stdio transport, piped through unchanged.
//!
//! ## Windows: a named pipe (`transport/pipe.rs`)
//!
//! Same directory, same token file, same handshake; the socket is a named
//! pipe whose name is derived from the directory ([`pipe_name_for`]), so the
//! bridge finds it exactly the way it finds the socket (`--dir`,
//! `ASTRAL_DEV_DIR`, or the default data directory). The checks mirror the
//! Unix ones:
//!
//! 1. **ACLs.** The directory gets a protected DACL granting only our user
//!    SID (inherited by the token file), after checking it is ours and not a
//!    reparse point. The pipe is created with a protected DACL granting only
//!    our SID, `PIPE_REJECT_REMOTE_CLIENTS`, and `FILE_FLAG_FIRST_PIPE_INSTANCE`
//!    (if anyone already holds the name, we refuse instead of joining it).
//! 2. **Peer user.** The client's process (`GetNamedPipeClientProcessId`) must
//!    run as our user SID, or the connection is dropped before a byte is read.
//!    The bridge checks the server's process the same way **before** sending
//!    the token, since pipe names are machine-global and a pipe left by
//!    another user must never receive it.
//! 3. **Token**, as above.

use std::path::{Path, PathBuf};
use std::time::Duration;

use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

pub const AUTH_TIMEOUT: Duration = Duration::from_secs(5);
pub const MAX_AUTH_LINE: usize = 512;
pub const PROTOCOL_VERSION: u32 = 1;
/// `sun_path` is 104 bytes on macOS (108 on Linux), including the NUL.
pub const MAX_SOCKET_PATH: usize = 103;

#[derive(Debug, thiserror::Error)]
pub enum TransportError {
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("the socket path is too long for a Unix socket ({0} bytes): {1}")]
    PathTooLong(usize, String),
    #[error("{0}")]
    Insecure(String),
    #[error("authentication failed: {0}")]
    Auth(String),
    #[error("Developer mode MCP is not supported on this platform")]
    Unsupported,
}

/// Where the socket and the token live.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DevPaths {
    pub dir: PathBuf,
    /// The Unix socket (`<dir>/mcp.sock`); on Windows the named pipe's name
    /// (`\\.\pipe\astral-dev-mcp-<hash of dir>`, see [`pipe_name_for`]).
    pub socket: PathBuf,
    pub token: PathBuf,
}

impl DevPaths {
    #[must_use]
    pub fn in_dir(dir: impl Into<PathBuf>) -> Self {
        let dir = dir.into();
        let socket = if cfg!(windows) { PathBuf::from(pipe_name_for(&dir)) } else { dir.join("mcp.sock") };
        Self { socket, token: dir.join("token"), dir }
    }

    /// `$ASTRAL_DEV_DIR`, else `<data dir>/astral/dev` — the same base
    /// `astral.log` and `uadp_registry.json` use.
    #[must_use]
    pub fn default_location() -> Option<Self> {
        if let Some(d) = std::env::var_os("ASTRAL_DEV_DIR").filter(|d| !d.is_empty()) {
            return Some(Self::in_dir(PathBuf::from(d)));
        }
        dirs::data_dir().map(|d| Self::in_dir(d.join("astral").join("dev")))
    }
}

/// A new random token: 32 bytes, hex.
///
/// # Errors
///
/// When the system RNG fails.
pub fn new_token() -> Result<String, TransportError> {
    let mut b = [0u8; 32];
    SystemRandom::new()
        .fill(&mut b)
        .map_err(|_| TransportError::Insecure("the system random number generator failed".into()))?;
    Ok(hex(&b))
}

/// Lowercase hex of `bytes`.
#[must_use]
pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::with_capacity(bytes.len() * 2), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

/// Constant-time equality for the token.
#[must_use]
pub fn tokens_match(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() || a.is_empty() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// May a peer with this uid talk to us?
#[must_use]
pub fn peer_uid_allowed(peer: u32, ours: u32) -> bool {
    peer == ours
}

/// The named pipe for a dev directory: `\\.\pipe\astral-dev-mcp-` and 24 hex
/// characters of SHA-256 over the directory, normalised the way Windows
/// compares paths (case-insensitive, `/` = `\`, no trailing separator). Pipe
/// names are machine-global; the directory (under the user's profile) is what
/// makes it per user, and the ACL and peer checks are what enforce that.
#[must_use]
pub fn pipe_name_for(dir: &Path) -> String {
    let norm = dir.to_string_lossy().replace('/', "\\");
    let norm = norm.trim_end_matches('\\').to_lowercase();
    let digest = ring::digest::digest(&ring::digest::SHA256, norm.as_bytes());
    format!(r"\\.\pipe\astral-dev-mcp-{}", hex(&digest.as_ref()[..12]))
}

/// SDDL for the pipe: protected DACL, generic-all for `sid` only.
#[must_use]
pub fn pipe_sddl(sid: &str) -> String {
    format!("D:P(A;;GA;;;{sid})")
}

/// SDDL for the dev directory: protected DACL, full control for `sid` only,
/// inherited by files and subfolders (the token file).
#[must_use]
pub fn dir_sddl(sid: &str) -> String {
    format!("D:P(A;OICI;FA;;;{sid})")
}

/// Why opening the pipe failed, from the Win32 error code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PipeOpenFailure {
    /// No such pipe (`ERROR_FILE_NOT_FOUND`): Astral is not listening.
    NotRunning,
    /// Every instance is busy (`ERROR_PIPE_BUSY`): retry shortly.
    Busy,
    Other,
}

/// Classify a pipe-open error code (`std::io::Error::raw_os_error`).
#[must_use]
pub fn classify_pipe_open(code: Option<i32>) -> PipeOpenFailure {
    const ERROR_FILE_NOT_FOUND: i32 = 2;
    const ERROR_PATH_NOT_FOUND: i32 = 3;
    const ERROR_PIPE_BUSY: i32 = 231;
    match code {
        Some(ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND) => PipeOpenFailure::NotRunning,
        Some(ERROR_PIPE_BUSY) => PipeOpenFailure::Busy,
        _ => PipeOpenFailure::Other,
    }
}

/// What [`accept`] hands back: an authenticated-by-OS peer, or why one was
/// dropped (wrong user) before a byte was read.
#[derive(Debug)]
pub enum Accepted<S> {
    Peer(S),
    Refused(String),
}

#[cfg(unix)]
#[must_use]
pub fn our_uid() -> u32 {
    // SAFETY: geteuid has no preconditions and cannot fail.
    unsafe { libc::geteuid() }
}

/// Create (or tighten) the directory: 0700, ours, not a symlink.
///
/// # Errors
///
/// When the directory cannot be created, or exists in a state we will not
/// trust (a symlink, or owned by someone else).
#[cfg(unix)]
pub fn prepare_dir(paths: &DevPaths) -> Result<(), TransportError> {
    use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
    if let Some(parent) = paths.dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    match std::fs::DirBuilder::new().mode(0o700).create(&paths.dir) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    let meta = std::fs::symlink_metadata(&paths.dir)?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(TransportError::Insecure(format!("{} is not a plain directory", paths.dir.display())));
    }
    if meta.uid() != our_uid() {
        return Err(TransportError::Insecure(format!("{} is owned by another user", paths.dir.display())));
    }
    std::fs::set_permissions(&paths.dir, std::fs::Permissions::from_mode(0o700))?;
    let len = paths.socket.as_os_str().len();
    if len > MAX_SOCKET_PATH {
        return Err(TransportError::PathTooLong(len, paths.socket.display().to_string()));
    }
    Ok(())
}

/// Write the token atomically with mode 0600 (temp file + rename).
///
/// # Errors
///
/// I/O errors.
#[cfg(unix)]
pub fn write_token(paths: &DevPaths, token: &str) -> Result<(), TransportError> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = paths.dir.join(".token.tmp");
    let _ = std::fs::remove_file(&tmp);
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
    f.write_all(token.as_bytes())?;
    f.sync_all()?;
    std::fs::rename(&tmp, &paths.token)?;
    Ok(())
}

/// Read the token the app wrote.
///
/// # Errors
///
/// I/O errors (the file is missing when Developer mode is off).
pub fn read_token(paths: &DevPaths) -> Result<String, TransportError> {
    Ok(std::fs::read_to_string(&paths.token)?.trim().to_owned())
}

/// Remove the socket and the token (Developer mode turned off / app quit).
/// A named pipe has no file: it goes away with its last handle.
pub fn cleanup(paths: &DevPaths) {
    #[cfg(not(windows))]
    let _ = std::fs::remove_file(&paths.socket);
    let _ = std::fs::remove_file(&paths.token);
}

/// Bind the listening socket (replacing a stale one) and chmod it 0600.
///
/// # Errors
///
/// I/O errors.
#[cfg(unix)]
pub fn bind(paths: &DevPaths) -> Result<tokio::net::UnixListener, TransportError> {
    use std::os::unix::fs::PermissionsExt;
    match std::fs::symlink_metadata(&paths.socket) {
        Ok(m) if m.file_type().is_symlink() || m.is_dir() => {
            return Err(TransportError::Insecure(format!("{} is not a socket", paths.socket.display())));
        }
        Ok(_) => std::fs::remove_file(&paths.socket)?,
        Err(_) => {}
    }
    let listener = tokio::net::UnixListener::bind(&paths.socket)?;
    std::fs::set_permissions(&paths.socket, std::fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

/// The listening end: a Unix socket, or (Windows) the named pipe.
#[cfg(unix)]
pub type Listener = tokio::net::UnixListener;
#[cfg(windows)]
pub use pipe::PipeListener as Listener;

/// A connected peer's stream.
#[cfg(unix)]
pub type Stream = tokio::net::UnixStream;
#[cfg(windows)]
pub type Stream = tokio::net::windows::named_pipe::NamedPipeServer;

/// Wait for the next connection and check the peer runs as our user.
///
/// # Errors
///
/// I/O errors of the listener (the caller backs off and retries).
#[cfg(unix)]
pub async fn accept(listener: &mut Listener) -> std::io::Result<Accepted<Stream>> {
    let (stream, _) = listener.accept().await?;
    Ok(match stream.peer_cred().map(|c| c.uid()) {
        Ok(uid) if peer_uid_allowed(uid, our_uid()) => Accepted::Peer(stream),
        other => Accepted::Refused(format!("peer uid {:?}", other.ok())),
    })
}

/// Wait for the next connection and check the peer runs as our user.
///
/// # Errors
///
/// I/O errors of the pipe (the caller backs off and retries).
#[cfg(windows)]
pub async fn accept(listener: &mut Listener) -> std::io::Result<Accepted<Stream>> {
    listener.accept().await
}

#[cfg(windows)]
mod pipe;
#[cfg(windows)]
pub use pipe::{connect_pipe, prepare_dir, write_token, bind};

#[derive(Debug, Serialize, Deserialize)]
struct Hello {
    astral_dev_mcp: u32,
    token: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct HelloReply {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

/// Read one `\n`-terminated line of at most `max` bytes.
async fn read_line_capped<R: AsyncRead + Unpin>(r: &mut BufReader<R>, max: usize) -> std::io::Result<String> {
    let mut buf = Vec::new();
    loop {
        let chunk = r.fill_buf().await?;
        if chunk.is_empty() {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "closed before the handshake"));
        }
        if let Some(i) = chunk.iter().position(|&b| b == b'\n') {
            buf.extend_from_slice(&chunk[..i]);
            r.consume(i + 1);
            break;
        }
        let n = chunk.len();
        buf.extend_from_slice(chunk);
        r.consume(n);
        if buf.len() > max {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "handshake line too long"));
        }
    }
    if buf.len() > max {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "handshake line too long"));
    }
    String::from_utf8(buf).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "handshake is not UTF-8"))
}

/// Server side of the handshake. On success the reader is returned with any
/// bytes already buffered past the handshake line (a client may pipeline its
/// `initialize` right behind it).
///
/// # Errors
///
/// [`TransportError::Auth`] after replying `{"ok":false}` (best effort).
pub async fn accept_handshake<R, W>(read: R, write: &mut W, expected: &str) -> Result<BufReader<R>, TransportError>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut reader = BufReader::new(read);
    let line = match tokio::time::timeout(AUTH_TIMEOUT, read_line_capped(&mut reader, MAX_AUTH_LINE)).await {
        Ok(Ok(l)) => Ok(l),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("no handshake within 5 s".to_owned()),
    };
    let verdict = line.and_then(|line| match serde_json::from_str::<Hello>(&line) {
        Ok(h) if h.astral_dev_mcp != PROTOCOL_VERSION => Err(format!("unsupported bridge protocol {}", h.astral_dev_mcp)),
        Ok(h) if tokens_match(&h.token, expected) => Ok(()),
        Ok(_) => Err("bad token: Developer mode was re-enabled or the client was disconnected; restart the MCP server in your agent".to_owned()),
        Err(_) => Err("malformed handshake".to_owned()),
    });
    let reply = HelloReply { ok: verdict.is_ok(), error: verdict.clone().err() };
    let mut out = serde_json::to_vec(&reply).unwrap_or_default();
    out.push(b'\n');
    let _ = write.write_all(&out).await;
    let _ = write.flush().await;
    verdict.map(|()| reader).map_err(TransportError::Auth)
}

/// Client (bridge) side of the handshake.
///
/// # Errors
///
/// [`TransportError::Auth`] with the server's reason.
pub async fn client_handshake<S>(stream: &mut S, token: &str) -> Result<(), TransportError>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let mut hello = serde_json::to_vec(&Hello { astral_dev_mcp: PROTOCOL_VERSION, token: token.to_owned() })
        .map_err(|e| TransportError::Auth(e.to_string()))?;
    hello.push(b'\n');
    stream.write_all(&hello).await?;
    stream.flush().await?;
    // Read the reply byte by byte so nothing past it is consumed from the
    // stream the caller is about to pipe.
    let mut line = Vec::new();
    let read = async {
        let mut byte = [0u8; 1];
        loop {
            let n = tokio::io::AsyncReadExt::read(stream, &mut byte).await?;
            if n == 0 {
                return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "Astral closed the connection during the handshake"));
            }
            if byte[0] == b'\n' {
                return Ok(());
            }
            line.push(byte[0]);
            if line.len() > MAX_AUTH_LINE {
                return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "handshake reply too long"));
            }
        }
    };
    tokio::time::timeout(AUTH_TIMEOUT, read)
        .await
        .map_err(|_| TransportError::Auth("Astral did not answer the handshake".into()))??;
    let reply: HelloReply = serde_json::from_slice(&line).map_err(|_| TransportError::Auth("malformed handshake reply".into()))?;
    if reply.ok {
        Ok(())
    } else {
        Err(TransportError::Auth(reply.error.unwrap_or_else(|| "refused".into())))
    }
}

/// Is this path's socket file present? (For a precise "not running" message.)
#[must_use]
pub fn socket_present(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok()
}

#[cfg(test)]
mod portable_tests {
    use super::*;

    #[test]
    fn pipe_names_follow_the_directory_the_way_windows_compares_paths() {
        let a = pipe_name_for(Path::new(r"C:\Users\Ana\AppData\Roaming\astral\dev"));
        assert!(a.starts_with(r"\\.\pipe\astral-dev-mcp-"), "{a}");
        assert_eq!(a.len(), r"\\.\pipe\astral-dev-mcp-".len() + 24);
        assert_eq!(a, pipe_name_for(Path::new(r"c:\users\ana\appdata\roaming\astral\dev\")));
        assert_eq!(a, pipe_name_for(Path::new("C:/Users/Ana/AppData/Roaming/astral/dev")));
        assert_ne!(a, pipe_name_for(Path::new(r"C:\Users\Bob\AppData\Roaming\astral\dev")));
        assert!(!a[9..].contains('\\'), "a single name after the pipe prefix");
    }

    #[test]
    fn dev_paths_name_a_pipe_on_windows_and_a_socket_elsewhere() {
        let p = DevPaths::in_dir("/x/dev");
        if cfg!(windows) {
            assert_eq!(p.socket, PathBuf::from(pipe_name_for(Path::new("/x/dev"))));
        } else {
            assert_eq!(p.socket, PathBuf::from("/x/dev/mcp.sock"));
        }
        assert_eq!(p.token, PathBuf::from("/x/dev").join("token"));
    }

    #[test]
    fn acls_grant_only_the_owner_and_are_protected() {
        let sid = "S-1-5-21-1-2-3-1001";
        assert_eq!(pipe_sddl(sid), "D:P(A;;GA;;;S-1-5-21-1-2-3-1001)");
        assert_eq!(dir_sddl(sid), "D:P(A;OICI;FA;;;S-1-5-21-1-2-3-1001)");
        for s in [pipe_sddl(sid), dir_sddl(sid)] {
            assert!(s.starts_with("D:P("), "protected: no inherited ACEs");
            assert_eq!(s.matches("(A;").count(), 1, "exactly one allow ACE");
            assert!(!s.contains(";WD)") && !s.contains(";AU)") && !s.contains(";BU)"));
        }
    }

    #[test]
    fn pipe_open_errors() {
        assert_eq!(classify_pipe_open(Some(2)), PipeOpenFailure::NotRunning);
        assert_eq!(classify_pipe_open(Some(3)), PipeOpenFailure::NotRunning);
        assert_eq!(classify_pipe_open(Some(231)), PipeOpenFailure::Busy);
        assert_eq!(classify_pipe_open(Some(5)), PipeOpenFailure::Other);
        assert_eq!(classify_pipe_open(None), PipeOpenFailure::Other);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn token_comparison() {
        let t = new_token().unwrap();
        assert_eq!(t.len(), 64);
        assert!(tokens_match(&t, &t.clone()));
        assert!(!tokens_match(&t, &new_token().unwrap()));
        assert!(!tokens_match("", ""));
        assert!(!tokens_match(&t, &t[..63]));
    }

    #[test]
    fn uid_check() {
        assert!(peer_uid_allowed(501, 501));
        assert!(!peer_uid_allowed(0, 501));
        assert!(!peer_uid_allowed(502, 501));
    }

    #[test]
    fn dir_socket_and_token_permissions() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(tmp.path().join("dev"));
        prepare_dir(&paths).unwrap();
        assert_eq!(std::fs::metadata(&paths.dir).unwrap().permissions().mode() & 0o777, 0o700);
        write_token(&paths, "abc").unwrap();
        assert_eq!(std::fs::metadata(&paths.token).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(read_token(&paths).unwrap(), "abc");
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let _l = bind(&paths).unwrap();
            assert_eq!(std::fs::metadata(&paths.socket).unwrap().permissions().mode() & 0o777, 0o600);
        });
        cleanup(&paths);
        assert!(!paths.socket.exists() && !paths.token.exists());
    }

    #[test]
    fn a_loose_directory_is_tightened_and_a_symlink_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(tmp.path().join("dev"));
        std::fs::create_dir(&paths.dir).unwrap();
        std::fs::set_permissions(&paths.dir, std::fs::Permissions::from_mode(0o777)).unwrap();
        prepare_dir(&paths).unwrap();
        assert_eq!(std::fs::metadata(&paths.dir).unwrap().permissions().mode() & 0o777, 0o700);

        let target = tmp.path().join("elsewhere");
        std::fs::create_dir(&target).unwrap();
        let link = DevPaths::in_dir(tmp.path().join("link"));
        std::os::unix::fs::symlink(&target, &link.dir).unwrap();
        assert!(matches!(prepare_dir(&link), Err(TransportError::Insecure(_))));
    }

    #[test]
    fn an_overlong_socket_path_is_refused_clearly() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(tmp.path().join("d".repeat(120)));
        assert!(matches!(prepare_dir(&paths), Err(TransportError::PathTooLong(..))));
    }

    async fn handshake(sent: &str, expected: &str) -> (Result<(), String>, String) {
        let (mut client, server) = tokio::io::duplex(4096);
        let (sr, mut sw) = tokio::io::split(server);
        let sent = sent.to_owned();
        let c = tokio::spawn(async move {
            client.write_all(sent.as_bytes()).await.unwrap();
            let mut reply = String::new();
            let mut r = BufReader::new(&mut client);
            let _ = r.read_line(&mut reply).await;
            reply
        });
        let res = accept_handshake(sr, &mut sw, expected).await.map(|_| ()).map_err(|e| e.to_string());
        (res, c.await.unwrap())
    }

    #[tokio::test]
    async fn the_handshake_accepts_only_the_current_token() {
        let (ok, reply) = handshake("{\"astral_dev_mcp\":1,\"token\":\"good\"}\n", "good").await;
        assert!(ok.is_ok());
        assert_eq!(reply.trim(), "{\"ok\":true}");

        let (bad, reply) = handshake("{\"astral_dev_mcp\":1,\"token\":\"stale\"}\n", "good").await;
        assert!(bad.unwrap_err().contains("bad token"));
        assert!(reply.contains("\"ok\":false"));

        let (garbage, _) = handshake("GET / HTTP/1.1\n", "good").await;
        assert!(garbage.is_err());

        let (version, _) = handshake("{\"astral_dev_mcp\":9,\"token\":\"good\"}\n", "good").await;
        assert!(version.unwrap_err().contains("unsupported"));

        let long = format!("{}\n", "x".repeat(MAX_AUTH_LINE * 4));
        let (too_long, _) = handshake(&long, "good").await;
        assert!(too_long.is_err());
    }

    #[tokio::test]
    async fn bytes_pipelined_after_the_handshake_are_kept() {
        let (mut client, server) = tokio::io::duplex(4096);
        let (sr, mut sw) = tokio::io::split(server);
        client.write_all(b"{\"astral_dev_mcp\":1,\"token\":\"t\"}\n{\"jsonrpc\":\"2.0\"}\n").await.unwrap();
        let mut reader = accept_handshake(sr, &mut sw, "t").await.unwrap();
        let mut next = String::new();
        reader.read_line(&mut next).await.unwrap();
        assert_eq!(next.trim(), "{\"jsonrpc\":\"2.0\"}");
    }
}
