//! Runs the real `astral-mcp` binary with no Astral behind it: the bridge must
//! leave a private log file saying what happened, and its stdout must carry
//! only MCP frames (one JSON-RPC message per line).

use std::io::{Read, Write};
use std::process::{Command, Stdio};

#[test]
fn the_bridge_logs_to_a_private_file_and_keeps_stdout_for_mcp_frames() {
    let dir = tempfile::tempdir().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_astral-mcp"))
        .arg("--dir")
        .arg(dir.path())
        .env_remove("ASTRAL_DEV_DIR")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    {
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"test-client\",\"version\":\"1\"}}}\n").unwrap();
        stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"click\",\"arguments\":{\"text\":\"TYPED-SECRET\"}}}\n").unwrap();
        // Dropping stdin hangs up: the client is gone.
    }
    let mut stdout = String::new();
    child.stdout.take().unwrap().read_to_string(&mut stdout).unwrap();
    let status = child.wait().unwrap();
    assert_eq!(status.code(), Some(0), "Astral is not running, but the bridge never fails at startup: the client hanging up ends it cleanly");

    // Stdout: only MCP frames, one per request. `initialize` is answered by the
    // bridge itself; the tool call needs Astral, and Developer mode is off (no
    // token in the directory), so nothing is opened and the answer says how to enable it.
    let frames: Vec<serde_json::Value> = stdout.lines().map(|l| serde_json::from_str(l).expect("every stdout line is a JSON-RPC frame")).collect();
    assert_eq!(frames.len(), 2, "{stdout}");
    assert!(frames.iter().all(|f| f["jsonrpc"] == "2.0"));
    assert_eq!(frames[0]["result"]["serverInfo"]["name"], "astral", "{stdout}");
    assert_eq!(frames[1]["error"]["code"], -32000, "{stdout}");
    assert!(frames[1]["error"]["message"].as_str().unwrap().contains("Developer mode"), "{stdout}");

    // The log: there, private, and saying why the bridge ended, with no payloads.
    let log = dir.path().join("astral-mcp.log");
    let text = std::fs::read_to_string(&log).expect("astral-mcp.log exists");
    assert!(text.contains("start: astral-mcp"), "{text}");
    assert!(text.contains("not reachable at start"), "{text}");
    assert!(text.contains("exit: clean"), "{text}");
    assert!(!text.contains("TYPED-SECRET") && !text.contains("tools/call"), "payloads must never be logged: {text}");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&log).unwrap().permissions().mode() & 0o777, 0o600);
    }
}

/// A line far bigger than any buffer goes through whole and in order, followed
/// by the next line, without the bridge holding it (it forwards in chunks).
#[cfg(unix)]
#[tokio::test]
async fn a_multi_megabyte_line_is_forwarded_in_order() {
    use astral_mcp::transport::{self, DevPaths};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path());
    transport::prepare_dir(&paths).unwrap();
    let token = transport::new_token().unwrap();
    transport::write_token(&paths, &token).unwrap();
    let mut listener = transport::bind(&paths).unwrap();

    let expected_len = 3 * 1024 * 1024 + 2; // a 3 MiB line, then "x\n"
    let server = tokio::spawn(async move {
        let transport::Accepted::Peer(stream) = transport::accept(&mut listener).await.unwrap() else { panic!("refused") };
        let (read, mut write) = stream.into_split();
        let mut reader = transport::accept_handshake(read, &mut write, &token).await.unwrap();
        let mut got = Vec::new();
        reader.read_to_end(&mut got).await.unwrap();
        got
    });

    let (mut client_in, bridge_in) = tokio::io::duplex(64 * 1024);
    let (bridge_out, _client_out) = tokio::io::duplex(64 * 1024);
    let bridge = tokio::spawn(async move { astral_mcp::bridge::run(&paths, bridge_in, bridge_out).await });
    let mut big = vec![b'a'; 3 * 1024 * 1024];
    big.extend_from_slice(b"\nx\n");
    big[0] = b'{';
    client_in.write_all(&big[..big.len() - 2]).await.unwrap();
    client_in.write_all(b"x\n").await.unwrap();
    drop(client_in);

    let got = server.await.unwrap();
    assert_eq!(got.len(), expected_len + 1, "the whole line and the next one arrive");
    assert_eq!(&got[..], &big[..got.len()]);
    assert!(bridge.await.unwrap().is_ok(), "a client hang-up is a normal end");
}
