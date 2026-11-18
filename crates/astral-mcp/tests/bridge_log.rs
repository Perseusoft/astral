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
    assert_eq!(status.code(), Some(1), "Astral is not running, so the bridge exits 1");

    // Stdout: only MCP frames, one per request.
    let frames: Vec<serde_json::Value> = stdout.lines().map(|l| serde_json::from_str(l).expect("every stdout line is a JSON-RPC frame")).collect();
    assert_eq!(frames.len(), 2, "{stdout}");
    assert!(frames.iter().all(|f| f["jsonrpc"] == "2.0" && f["error"]["code"] == -32000));

    // The log: there, private, and saying why the bridge ended, with no payloads.
    let log = dir.path().join("astral-mcp.log");
    let text = std::fs::read_to_string(&log).expect("astral-mcp.log exists");
    assert!(text.contains("start: astral-mcp"), "{text}");
    assert!(text.contains("could not reach Astral"), "{text}");
    assert!(text.contains("exit:") && text.contains("code 1"), "{text}");
    assert!(!text.contains("TYPED-SECRET") && !text.contains("tools/call"), "payloads must never be logged: {text}");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&log).unwrap().permissions().mode() & 0o777, 0o600);
    }
}
