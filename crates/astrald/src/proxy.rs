//! One authenticated connection: the MCP session, behind a filter.
//!
//! The session itself is astral-mcp's (`headless::serve_session`, the same
//! handler the app runs) on an in-memory pipe. Between it and the bridge sits
//! this filter:
//!
//! * from the bridge: `initialize`, `ping`, `tools/list`, `tools/call` of a
//!   `daemon::HEADLESS_TOOLS` tool, the client's answers to the session's own
//!   requests (`roots/list`) and the lifecycle notifications pass. Any other
//!   tool call is answered here with an error that says it needs the app; any
//!   other request with JSON-RPC "method not found".
//! * to the bridge: `tools/list` is cut down to the headless tools, and each
//!   `tools/call` answer says `ranBy: "background service"` (a text block and
//!   `_meta.ranBy`).
//!
//! A revoked grant (Stop, Developer mode off; see `host`) ends the connection
//! at once: the calls in flight are answered with `host::REVOKED`, the session
//! is aborted and the browser closed. While a connection is open its grant is
//! also re-checked every `host::GRANT_RECHECK`; an idle service arms nothing.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use astral_mcp::daemon::{is_headless_tool, RAN_BY};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

use crate::host::{DaemonHost, GRANT_RECHECK, REVOKED};

/// What the service tells an agent that asked for a tool it does not run.
pub const NEEDS_APP: &str = "Astral is closed and the background service only runs saved tests and collections (test_list, test_get, test_run, collections_list, collection_run, test_runs_list, test_run_get, test_history). Open Astral to use this tool.";

/// The answers the filter is waiting for, by request id.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pending {
    List,
    Call,
}

/// What to do with a line from the bridge.
#[derive(Debug, Clone, PartialEq)]
pub enum Up {
    /// Pass it on (and, for these, remember the id).
    Forward(Option<(String, Pending)>),
    /// Answer it here.
    Reply(Value),
    /// Ignore it (a notification the session has no use for).
    Drop,
}

/// Decide about one line from the bridge.
#[must_use]
pub fn filter_up(v: &Value) -> Up {
    let id = v.get("id");
    let Some(method) = v.get("method").and_then(Value::as_str) else {
        // An answer to the session's own request (roots/list).
        return if id.is_some() { Up::Forward(None) } else { Up::Drop };
    };
    let key = id.map(Value::to_string);
    match (method, id) {
        ("tools/list", Some(_)) => Up::Forward(key.map(|k| (k, Pending::List))),
        ("tools/call", Some(id)) => {
            let name = v.pointer("/params/name").and_then(Value::as_str).unwrap_or_default();
            if is_headless_tool(name) {
                Up::Forward(key.map(|k| (k, Pending::Call)))
            } else {
                Up::Reply(json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": NEEDS_APP }], "isError": true } }))
            }
        }
        ("initialize" | "ping", Some(_)) | ("notifications/initialized" | "notifications/cancelled" | "notifications/roots/list_changed", None) => Up::Forward(None),
        (_, Some(id)) => Up::Reply(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": NEEDS_APP } })),
        (_, None) => Up::Drop,
    }
}

/// Rewrite one answer of the session for the bridge.
pub fn filter_down(v: &mut Value, pending: Option<Pending>) {
    match pending {
        Some(Pending::List) => {
            if let Some(tools) = v.pointer_mut("/result/tools").and_then(Value::as_array_mut) {
                tools.retain(|t| t.get("name").and_then(Value::as_str).is_some_and(is_headless_tool));
            }
        }
        Some(Pending::Call) => {
            if let Some(result) = v.get_mut("result").and_then(Value::as_object_mut) {
                if let Some(content) = result.get_mut("content").and_then(Value::as_array_mut) {
                    content.push(json!({ "type": "text", "text": format!("ranBy: \"{RAN_BY}\" (Astral was closed; the background service ran this headless)") }));
                }
                let meta = result.entry("_meta").or_insert_with(|| json!({}));
                if let Some(m) = meta.as_object_mut() {
                    m.insert("ranBy".into(), json!(RAN_BY));
                }
            }
        }
        None => {}
    }
}

fn line_of(v: &Value) -> Vec<u8> {
    let mut l = v.to_string().into_bytes();
    l.push(b'\n');
    l
}

/// Serve one authenticated connection until the bridge hangs up, then close
/// the browser if one was started.
pub async fn serve<R, W>(read: BufReader<R>, write: W, host: Arc<DaemonHost>, audit: Option<astral_mcp::audit::AuditLog>)
where
    R: AsyncRead + Unpin + Send + 'static,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let (ours, theirs) = tokio::io::duplex(1 << 20);
    let (sr, sw) = tokio::io::split(theirs);
    let session_host = Arc::clone(&host);
    let session = tokio::spawn(async move { astral_mcp::headless::serve_session(session_host, audit, "background service", sr, sw).await });
    let (our_r, mut our_w) = tokio::io::split(ours);
    let pending: Arc<Mutex<HashMap<String, Pending>>> = Arc::default();
    let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let last_tx = tx.clone();
    let last_pending = Arc::clone(&pending);

    // To the bridge: one writer, which drains what is queued before it closes.
    let writer = tokio::spawn(async move {
        let mut write = write;
        while let Some(line) = rx.recv().await {
            if write.write_all(&line).await.is_err() || write.flush().await.is_err() {
                break;
            }
        }
        let _ = write.shutdown().await;
    });

    let up_tx = tx.clone();
    let up_pending = Arc::clone(&pending);
    let up = async move {
        let mut lines = read.lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            match filter_up(&v) {
                Up::Forward(note) => {
                    if let Some((k, p)) = note {
                        up_pending.lock().unwrap_or_else(PoisonError::into_inner).insert(k, p);
                    }
                    let mut l = line.into_bytes();
                    l.push(b'\n');
                    if our_w.write_all(&l).await.is_err() {
                        break;
                    }
                }
                Up::Reply(r) => {
                    let _ = up_tx.send(line_of(&r));
                }
                Up::Drop => {}
            }
        }
        // The bridge hung up: end the session.
        let _ = our_w.shutdown().await;
    };

    let down = async move {
        let mut lines = BufReader::new(our_r).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(mut v) = serde_json::from_str::<Value>(&line) else { continue };
            let p = if v.get("method").is_none() { v.get("id").map(Value::to_string).and_then(|k| pending.lock().unwrap_or_else(PoisonError::into_inner).remove(&k)) } else { None };
            filter_down(&mut v, p);
            if tx.send(line_of(&v)).is_err() {
                break;
            }
        }
    };

    let work = async move {
        tokio::join!(up, down);
    };
    // While the connection is open: a timer for a step that waits without
    // calling the host. Nothing is armed once it ends.
    let recheck = async {
        loop {
            tokio::time::sleep(GRANT_RECHECK).await;
            if host.check_grant().is_err() {
                return;
            }
        }
    };
    let revoked = tokio::select! {
        () = work => false,
        () = host.revoked() => true,
        () = recheck => true,
    };
    if revoked {
        // Stop or Developer mode off: end the run now, answering what was asked.
        session.abort();
        let calls: Vec<String> = last_pending.lock().unwrap_or_else(PoisonError::into_inner).iter().filter(|(_, p)| **p == Pending::Call).map(|(k, _)| k.clone()).collect();
        for k in calls {
            if let Ok(id) = serde_json::from_str::<Value>(&k) {
                let _ = last_tx.send(line_of(&json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": REVOKED } })));
            }
        }
    }
    drop(last_tx);
    let _ = session.await;
    host.shutdown().await;
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), writer).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Security L2: Stop while a connection is open ends it (the timer re-check:
    /// no page call happens here).
    #[tokio::test]
    async fn a_revoked_grant_ends_an_open_connection() {
        use astral_mcp::transport::{self, DevPaths};
        let tmp = tempfile::tempdir().unwrap();
        let dev = DevPaths::in_dir(tmp.path().join("dev"));
        transport::prepare_dir(&dev).unwrap();
        let token = transport::load_credentials(&dev).unwrap();
        let settings = astral_mcp::policy::Settings { enabled: true, ..astral_mcp::policy::Settings::default() };
        let host = Arc::new(DaemonHost::with_data_dir(settings, Some(tmp.path().to_path_buf())).with_grant(crate::host::Grant::new(dev.clone(), token)));
        let (bridge, svc) = tokio::io::duplex(1 << 16);
        let (sr, sw) = tokio::io::split(svc);
        let task = tokio::spawn(serve(BufReader::new(sr), sw, host, None));
        let (br, mut bw) = tokio::io::split(bridge);
        let mut lines = BufReader::new(br).lines();
        bw.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"clientInfo\":{\"name\":\"t\",\"version\":\"1\"}}}\n").await.unwrap();
        let init: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(init["id"], 1);
        transport::write_credentials(&dev, &transport::new_token().unwrap()).unwrap();
        let ended = tokio::time::timeout(GRANT_RECHECK * 3, async {
            while let Ok(Some(_)) = lines.next_line().await {}
        })
        .await;
        assert!(ended.is_ok(), "the connection was closed after Stop");
        tokio::time::timeout(std::time::Duration::from_secs(5), task).await.expect("serve returned").unwrap();
    }

    #[test]
    fn only_the_headless_tools_pass() {
        let call = |name: &str| json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":name,"arguments":{}}});
        assert_eq!(filter_up(&call("test_run")), Up::Forward(Some(("3".into(), Pending::Call))));
        assert_eq!(filter_up(&call("collection_run")), Up::Forward(Some(("3".into(), Pending::Call))));
        let Up::Reply(r) = filter_up(&call("click")) else { panic!("refused") };
        assert_eq!(r["result"]["isError"], true);
        assert!(r["result"]["content"][0]["text"].as_str().unwrap().contains("Open Astral"));
        let Up::Reply(r) = filter_up(&call("run_script")) else { panic!("refused") };
        assert_eq!(r["id"], 3);

        assert_eq!(filter_up(&json!({"jsonrpc":"2.0","id":1,"method":"initialize"})), Up::Forward(None));
        assert_eq!(filter_up(&json!({"jsonrpc":"2.0","id":"a","method":"tools/list"})), Up::Forward(Some(("\"a\"".into(), Pending::List))));
        let Up::Reply(r) = filter_up(&json!({"jsonrpc":"2.0","id":2,"method":"resources/read"})) else { panic!("refused") };
        assert_eq!(r["error"]["code"], -32601);
        assert_eq!(filter_up(&json!({"jsonrpc":"2.0","method":"notifications/initialized"})), Up::Forward(None));
        assert_eq!(filter_up(&json!({"jsonrpc":"2.0","method":"notifications/whatever"})), Up::Drop);
        assert_eq!(filter_up(&json!({"jsonrpc":"2.0","id":0,"result":{"roots":[]}})), Up::Forward(None), "the client's answer to roots/list");
    }

    #[test]
    fn the_list_is_cut_down_and_results_say_who_ran_them() {
        let mut list = json!({"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"click"},{"name":"test_run"},{"name":"snapshot"},{"name":"test_list"}]}});
        filter_down(&mut list, Some(Pending::List));
        let names: Vec<&str> = list["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["test_run", "test_list"]);

        let mut res = json!({"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"passed"}]}});
        filter_down(&mut res, Some(Pending::Call));
        assert_eq!(res["result"]["_meta"]["ranBy"], RAN_BY);
        assert!(res["result"]["content"][1]["text"].as_str().unwrap().contains("ranBy: \"background service\""));

        let mut err = json!({"jsonrpc":"2.0","id":2,"error":{"code":1,"message":"x"}});
        filter_down(&mut err, Some(Pending::Call));
        assert!(err.get("result").is_none(), "an error stays an error");
    }
}
