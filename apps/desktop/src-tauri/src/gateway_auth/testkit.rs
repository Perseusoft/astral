//! A scripted loopback gateway and an in-memory keychain, for the tests of the
//! signer and of the code that calls the gateway through it.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::CredStore;

// -- an in-memory keychain ----------------------------------------------------

#[derive(Default)]
pub(crate) struct MemStore {
    pub(crate) map: Mutex<HashMap<String, String>>,
    /// Every call fails, like a keychain that is locked or missing.
    pub(crate) broken: bool,
}

impl CredStore for MemStore {
    fn get(&self, key: &str) -> Result<Option<String>, String> {
        if self.broken {
            return Err("keychain unavailable".into());
        }
        Ok(self.map.lock().expect("lock").get(key).cloned())
    }
    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        if self.broken {
            return Err("keychain unavailable".into());
        }
        self.map.lock().expect("lock").insert(key.into(), value.into());
        Ok(())
    }
    fn delete(&self, key: &str) -> Result<(), String> {
        if self.broken {
            return Err("keychain unavailable".into());
        }
        self.map.lock().expect("lock").remove(key);
        Ok(())
    }
}

// -- a scripted gateway ---------------------------------------------------------

#[derive(Clone, Debug)]
pub(crate) struct Req {
    pub(crate) path: String,
    pub(crate) headers: HashMap<String, String>,
    pub(crate) body: String,
}

impl Req {
    pub(crate) fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(&name.to_ascii_lowercase()).map(String::as_str)
    }
}

type Handler = Arc<dyn Fn(&Req, usize) -> (u16, String) + Send + Sync>;

pub(crate) struct Mock {
    pub(crate) base: String,
    requests: Arc<Mutex<Vec<Req>>>,
    /// The `Date` header every answer carries (none by default).
    date: Arc<Mutex<Option<String>>>,
    /// Answers to these paths are held back this long (after being logged).
    delays: Arc<Mutex<HashMap<String, std::time::Duration>>>,
}

impl Mock {
    /// Hold every later answer to `path` back by `by`.
    pub(crate) fn delay(&self, path: &str, by: std::time::Duration) {
        self.delays.lock().expect("lock").insert(path.to_owned(), by);
    }

    /// Make every later answer carry `Date: <the HTTP date of that unix time>`.
    pub(crate) fn set_date_ms(&self, unix_ms: Option<u64>) {
        *self.date.lock().expect("lock") = unix_ms.map(|ms| httpdate::fmt_http_date(UNIX_EPOCH + std::time::Duration::from_millis(ms)));
    }

    /// `handler(request, how many requests to this path so far, counting it)`.
    pub(crate) async fn start(handler: impl Fn(&Req, usize) -> (u16, String) + Send + Sync + 'static) -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let base = format!("http://{}", listener.local_addr().expect("addr"));
        let requests: Arc<Mutex<Vec<Req>>> = Arc::default();
        let handler: Handler = Arc::new(handler);
        let log = requests.clone();
        let date: Arc<Mutex<Option<String>>> = Arc::default();
        let dates = date.clone();
        let delays: Arc<Mutex<HashMap<String, std::time::Duration>>> = Arc::default();
        let held = delays.clone();
        tokio::spawn(async move {
            loop {
                let Ok((socket, _)) = listener.accept().await else { return };
                let (handler, log, date, held) = (handler.clone(), log.clone(), dates.clone(), held.clone());
                tokio::spawn(async move { serve(socket, handler, log, date, held).await });
            }
        });
        Self { base, requests, date, delays }
    }

    pub(crate) fn seen(&self, path: &str) -> Vec<Req> {
        self.requests.lock().expect("lock").iter().filter(|r| r.path == path).cloned().collect()
    }
}

async fn serve(
    mut socket: tokio::net::TcpStream,
    handler: Handler,
    log: Arc<Mutex<Vec<Req>>>,
    date: Arc<Mutex<Option<String>>>,
    delays: Arc<Mutex<HashMap<String, std::time::Duration>>>,
) {
    let mut raw = Vec::new();
    let mut chunk = [0u8; 2048];
    let (head_end, declared) = loop {
        let Ok(n) = socket.read(&mut chunk).await else { return };
        if n == 0 {
            return;
        }
        raw.extend_from_slice(&chunk[..n]);
        if let Some(i) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&raw[..i]).to_ascii_lowercase();
            let len = head.lines().find_map(|l| l.strip_prefix("content-length:")).and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
            if raw.len() >= i + 4 + len {
                break (i, len);
            }
        }
    };
    let head = String::from_utf8_lossy(&raw[..head_end]).into_owned();
    let mut lines = head.lines();
    let path = lines.next().and_then(|l| l.split_whitespace().nth(1)).unwrap_or("").to_owned();
    let headers = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned())).collect();
    let body = String::from_utf8_lossy(&raw[head_end + 4..head_end + 4 + declared]).into_owned();
    let req = Req { path: path.clone(), headers, body };
    let nth = {
        let mut log = log.lock().expect("lock");
        log.push(req.clone());
        log.iter().filter(|r| r.path == path).count()
    };
    let (status, reply) = handler(&req, nth);
    let hold = delays.lock().expect("lock").get(&path).copied();
    if let Some(hold) = hold {
        tokio::time::sleep(hold).await;
    }
    let date = date.lock().expect("lock").clone().map(|d| format!("Date: {d}\r\n")).unwrap_or_default();
    let response = format!("HTTP/1.1 {status} X\r\n{date}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len());
    let _ = socket.write_all(response.as_bytes()).await;
    let _ = socket.shutdown().await;
}

pub(crate) fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).expect("clock").as_secs()
}

pub(crate) fn issued(n: usize, renew_after: u64) -> String {
    serde_json::json!({
        "install_id": format!("install-{n}"), "token": format!("token-{n}"),
        "issued_at": now_secs(), "expires_at": now_secs() + 86_400, "renew_after": renew_after,
        "header": "X-Astral-Install",
    })
    .to_string()
}

pub(crate) const FAR: u64 = 4_000_000_000;

/// A gateway that enrols, refreshes and serves `/v1/llm`.
pub(crate) fn well_behaved() -> impl Fn(&Req, usize) -> (u16, String) + Send + Sync + 'static {
    |req, nth| match req.path.as_str() {
        super::ENROL_PATH => (200, issued(nth, FAR)),
        super::REFRESH_PATH => (200, issued(100 + nth, FAR)),
        _ => (200, r#"{"content":"ok"}"#.into()),
    }
}

