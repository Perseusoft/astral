//! The filter lists: where they come from, how a download is accepted, and what
//! is kept on disk.
//!
//! Nothing here ships in the repository or the binary. A list is downloaded at
//! run time, over HTTPS, straight from its canonical address (never through
//! Astral's gateway), and replaces the copy on disk only if it passes
//! [`validate`]; otherwise the old copy stays.
//!
//! ```text
//! <data>/astral/adblock/lists/<id>.txt   the list text as downloaded
//! <data>/astral/adblock/meta.json        etag, times, rule count per list
//! ```

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::settings::write_atomic;

/// A list Astral offers.
#[derive(Clone, Copy, Debug)]
pub struct ListDef {
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
}

/// The lists, in the order they are combined. Peter Lowe's list is out (its
/// commercial use needs permission, #19).
pub const CATALOGUE: [ListDef; 2] = [
    ListDef { id: "easylist", name: "EasyList", url: "https://easylist.to/easylist/easylist.txt" },
    ListDef { id: "easyprivacy", name: "EasyPrivacy", url: "https://easylist.to/easylist/easyprivacy.txt" },
];

/// A download larger than this is refused.
pub const MAX_BYTES: usize = 10 * 1024 * 1024;
/// A download that parses to fewer rules is not a filter list (an error page, a
/// truncated file) and is refused.
pub const MIN_RULES: usize = 1000;
/// The shortest time between checks of a list, whatever its `! Expires` says; also the
/// interval of a list that gives none.
pub const REFRESH_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// The longest a list's own `! Expires` can stretch the check interval.
pub const REFRESH_MAX: Duration = Duration::from_secs(7 * 24 * 60 * 60);

/// What is remembered about one list between runs.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ListMeta {
    pub etag: Option<String>,
    /// When the text on disk was downloaded (unix seconds).
    pub updated_at: Option<u64>,
    /// When the server was last asked (unix seconds), whatever the answer.
    pub checked_at: Option<u64>,
    pub rule_count: usize,
    /// The list's own `! Expires`, in hours.
    pub expires_hours: Option<u64>,
    /// Why the last attempt was refused, if it was.
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Meta {
    pub lists: BTreeMap<String, ListMeta>,
}

impl Meta {
    #[must_use]
    pub fn load(dir: &Path) -> Self {
        std::fs::read_to_string(dir.join("meta.json")).ok().and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default()
    }

    pub fn save(&self, dir: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        write_atomic(&dir.join("meta.json"), json.as_bytes()).map_err(|e| format!("could not save the list metadata: {e}"))
    }
}

#[must_use]
pub fn list_path(dir: &Path, id: &str) -> PathBuf {
    dir.join("lists").join(format!("{id}.txt"))
}

/// Whether `def` is due for a check at `now` (unix seconds).
#[must_use]
pub fn is_due(meta: &ListMeta, has_copy: bool, now: u64) -> bool {
    let Some(checked) = meta.checked_at else { return true };
    if !has_copy {
        return true;
    }
    let every = meta.expires_hours.map_or(REFRESH_EVERY.as_secs(), |h| h.saturating_mul(3600).clamp(REFRESH_EVERY.as_secs(), REFRESH_MAX.as_secs()));
    now.saturating_sub(checked) >= every
}

/// What the server said.
#[derive(Debug, PartialEq)]
pub enum Fetched {
    NotModified,
    Body { text: String, etag: Option<String> },
}

/// The network, so a test can answer instead.
#[allow(async_fn_in_trait)]
pub trait Fetcher {
    async fn get(&self, url: &str, etag: Option<&str>) -> Result<Fetched, String>;
}

/// What a refresh of one list did.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// New text was accepted and written.
    Updated,
    /// The server said nothing changed; the copy on disk is still current.
    Unchanged,
    /// The answer was refused; the copy on disk (if any) was kept.
    Rejected(String),
}

/// Why a downloaded body is not acceptable, or `Ok(rule count)`.
pub fn validate(text: &str, count_rules: &dyn Fn(&str) -> usize) -> Result<usize, String> {
    if text.len() > MAX_BYTES {
        return Err(format!("the list is larger than {} MB", MAX_BYTES / (1024 * 1024)));
    }
    let rules = count_rules(text);
    if rules < MIN_RULES {
        return Err(format!("the list has {rules} rules, fewer than the {MIN_RULES} a filter list needs"));
    }
    Ok(rules)
}

/// Ask for `def` (with the stored ETag) and keep the answer if it is good.
/// `meta` is updated either way; the caller saves it.
pub async fn refresh_one<F: Fetcher>(
    fetcher: &F,
    dir: &Path,
    def: &ListDef,
    meta: &mut ListMeta,
    now: u64,
    count_rules: fn(&str) -> usize,
    expires_hours: fn(&str) -> Option<u64>,
) -> Outcome {
    let path = list_path(dir, def.id);
    // An ETag only means something while the copy it describes is still there.
    let etag = if path.exists() { meta.etag.as_deref() } else { None };
    meta.checked_at = Some(now);
    let fetched = match fetcher.get(def.url, etag).await {
        Ok(f) => f,
        Err(e) => {
            meta.error = Some(e.clone());
            return Outcome::Rejected(e);
        }
    };
    match fetched {
        Fetched::NotModified => {
            meta.error = None;
            Outcome::Unchanged
        }
        Fetched::Body { text, etag } => {
            // Parsing a multi-megabyte list takes a moment: not on the async runtime's thread.
            let judged = tokio::task::spawn_blocking(move || {
                let verdict = validate(&text, &count_rules);
                let expires = verdict.is_ok().then(|| expires_hours(&text)).flatten();
                (text, verdict, expires)
            })
            .await;
            let Ok((text, verdict, expires)) = judged else {
                let why = "the list check was interrupted".to_owned();
                meta.error = Some(why.clone());
                return Outcome::Rejected(why);
            };
            match verdict {
            Err(why) => {
                meta.error = Some(why.clone());
                Outcome::Rejected(why)
            }
            Ok(rules) => match write_atomic(&path, text.as_bytes()) {
                Err(e) => {
                    let why = format!("could not save {}: {e}", def.name);
                    meta.error = Some(why.clone());
                    Outcome::Rejected(why)
                }
                Ok(()) => {
                    meta.etag = etag;
                    meta.updated_at = Some(now);
                    meta.rule_count = rules;
                    meta.expires_hours = expires;
                    meta.error = None;
                    Outcome::Updated
                }
            },
            }
        }
    }
}

/// Short identifier of an exact set of list texts, used in the names of the
/// compiled WebKit lists so a changed set never reuses an old compile.
#[must_use]
pub fn set_hash(texts: &[(&str, &str)]) -> String {
    let mut ctx = ring::digest::Context::new(&ring::digest::SHA256);
    for (id, text) in texts {
        ctx.update(id.as_bytes());
        ctx.update(&[0]);
        ctx.update(&(text.len() as u64).to_le_bytes());
        ctx.update(text.as_bytes());
    }
    ctx.finish().as_ref().iter().take(8).fold(String::new(), |mut acc, b| {
        use std::fmt::Write as _;
        let _ = write!(acc, "{b:02x}");
        acc
    })
}

/// Cut `rules` into lists of at most `cap` rules.
///
/// WebKit applies `ignore-previous-rules` only within one list, so every
/// exception (`is_exception`) is repeated at the end of every chunk, after the
/// blocking rules it must override. If the exceptions alone would take more than
/// half a chunk the surplus is dropped (a missed exception only blocks more) and
/// logged. The blocking rules are moved into their chunks, not copied; only the
/// exceptions are cloned.
#[must_use]
pub fn chunk_rules<T: Clone>(rules: Vec<T>, is_exception: impl Fn(&T) -> bool, cap: usize) -> Vec<Vec<T>> {
    let (mut exceptions, blocking): (Vec<T>, Vec<T>) = rules.into_iter().partition(|r| is_exception(r));
    if exceptions.len() > cap / 2 {
        tracing::warn!("adblock: {} exception rule(s) dropped: more than half a chunk of {cap}", exceptions.len() - cap / 2);
        exceptions.truncate(cap / 2);
    }
    let room = cap - exceptions.len();
    if blocking.is_empty() {
        return if exceptions.is_empty() { Vec::new() } else { vec![exceptions] };
    }
    let mut chunks = Vec::with_capacity(blocking.len().div_ceil(room));
    let mut rest = blocking.into_iter();
    loop {
        let mut chunk: Vec<T> = rest.by_ref().take(room).collect();
        if chunk.is_empty() {
            break;
        }
        chunk.extend(exceptions.iter().cloned());
        chunks.push(chunk);
    }
    chunks
}

/// The network. HTTPS only, redirects included.
pub struct HttpFetcher {
    client: reqwest::Client,
}

impl HttpFetcher {
    pub fn new() -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .user_agent("Astral")
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.url().scheme() == "https" && attempt.previous().len() < 5 {
                    attempt.follow()
                } else {
                    attempt.stop()
                }
            }))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self { client })
    }
}

impl Fetcher for HttpFetcher {
    async fn get(&self, url: &str, etag: Option<&str>) -> Result<Fetched, String> {
        if !url.starts_with("https://") {
            return Err("filter lists are only downloaded over HTTPS".into());
        }
        let mut req = self.client.get(url);
        if let Some(tag) = etag {
            req = req.header(reqwest::header::IF_NONE_MATCH, tag);
        }
        let mut resp = req.send().await.map_err(|e| format!("could not reach the list server: {e}"))?;
        if resp.status() == reqwest::StatusCode::NOT_MODIFIED {
            return Ok(Fetched::NotModified);
        }
        if !resp.status().is_success() {
            return Err(format!("the list server answered {}", resp.status()));
        }
        if resp.url().scheme() != "https" {
            return Err("the list server redirected away from HTTPS".into());
        }
        if resp.content_length().is_some_and(|n| n > MAX_BYTES as u64) {
            return Err(format!("the list is larger than {} MB", MAX_BYTES / (1024 * 1024)));
        }
        let etag = resp.headers().get(reqwest::header::ETAG).and_then(|v| v.to_str().ok()).map(str::to_owned);
        let mut body: Vec<u8> = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(|e| format!("the list download was interrupted: {e}"))? {
            if body.len() + chunk.len() > MAX_BYTES {
                return Err(format!("the list is larger than {} MB", MAX_BYTES / (1024 * 1024)));
            }
            body.extend_from_slice(&chunk);
        }
        let text = String::from_utf8(body).map_err(|_| "the list is not UTF-8 text".to_owned())?;
        Ok(Fetched::Body { text, etag })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct Scripted {
        answers: RefCell<Vec<Result<Fetched, String>>>,
        seen_etags: RefCell<Vec<Option<String>>>,
    }

    impl Scripted {
        fn new(mut answers: Vec<Result<Fetched, String>>) -> Self {
            answers.reverse();
            Self { answers: RefCell::new(answers), seen_etags: RefCell::new(Vec::new()) }
        }
    }

    impl Fetcher for Scripted {
        async fn get(&self, _url: &str, etag: Option<&str>) -> Result<Fetched, String> {
            self.seen_etags.borrow_mut().push(etag.map(str::to_owned));
            self.answers.borrow_mut().pop().expect("an unscripted request")
        }
    }

    const DEF: ListDef = ListDef { id: "t", name: "Test list", url: "https://example.invalid/t.txt" };

    fn count(text: &str) -> usize {
        text.lines().filter(|l| !l.is_empty() && !l.starts_with('!')).count()
    }

    fn big_list(rules: usize) -> String {
        let mut s = String::from("! Title: Test\n");
        for i in 0..rules {
            s.push_str(&format!("||ads{i}.example^\n"));
        }
        s
    }

    fn run<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(f)
    }

    fn refresh(f: &Scripted, dir: &Path, meta: &mut ListMeta, now: u64) -> Outcome {
        run(refresh_one(f, dir, &DEF, meta, now, count, |_| Some(48)))
    }

    #[test]
    fn a_good_download_is_written_with_its_etag() {
        let dir = tempfile::tempdir().unwrap();
        let text = big_list(1500);
        let f = Scripted::new(vec![Ok(Fetched::Body { text: text.clone(), etag: Some("\"v1\"".into()) })]);
        let mut meta = ListMeta::default();
        assert_eq!(refresh(&f, dir.path(), &mut meta, 100), Outcome::Updated);
        assert_eq!(std::fs::read_to_string(list_path(dir.path(), "t")).unwrap(), text);
        assert_eq!((meta.etag.as_deref(), meta.updated_at, meta.checked_at, meta.rule_count, meta.expires_hours), (Some("\"v1\""), Some(100), Some(100), 1500, Some(48)));
    }

    #[test]
    fn the_stored_etag_is_sent_and_a_304_keeps_the_copy() {
        let dir = tempfile::tempdir().unwrap();
        let text = big_list(1200);
        let f = Scripted::new(vec![Ok(Fetched::Body { text: text.clone(), etag: Some("\"v1\"".into()) }), Ok(Fetched::NotModified)]);
        let mut meta = ListMeta::default();
        refresh(&f, dir.path(), &mut meta, 100);
        assert_eq!(refresh(&f, dir.path(), &mut meta, 200), Outcome::Unchanged);
        assert_eq!(*f.seen_etags.borrow(), vec![None, Some("\"v1\"".to_owned())]);
        assert_eq!(std::fs::read_to_string(list_path(dir.path(), "t")).unwrap(), text);
        assert_eq!((meta.updated_at, meta.checked_at), (Some(100), Some(200)));
    }

    #[test]
    fn an_etag_is_not_sent_when_the_copy_it_describes_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        let f = Scripted::new(vec![Ok(Fetched::Body { text: big_list(1200), etag: None })]);
        let mut meta = ListMeta { etag: Some("\"old\"".into()), ..ListMeta::default() };
        refresh(&f, dir.path(), &mut meta, 1);
        assert_eq!(*f.seen_etags.borrow(), vec![None]);
    }

    #[test]
    fn a_list_with_too_few_rules_keeps_the_old_copy() {
        let dir = tempfile::tempdir().unwrap();
        let good = big_list(1500);
        let f = Scripted::new(vec![
            Ok(Fetched::Body { text: good.clone(), etag: Some("\"v1\"".into()) }),
            Ok(Fetched::Body { text: "<html>captive portal</html>".into(), etag: Some("\"v2\"".into()) }),
        ]);
        let mut meta = ListMeta::default();
        refresh(&f, dir.path(), &mut meta, 1);
        let out = refresh(&f, dir.path(), &mut meta, 2);
        assert!(matches!(out, Outcome::Rejected(ref why) if why.contains("fewer than")), "{out:?}");
        assert_eq!(std::fs::read_to_string(list_path(dir.path(), "t")).unwrap(), good);
        assert_eq!((meta.etag.as_deref(), meta.rule_count, meta.updated_at), (Some("\"v1\""), 1500, Some(1)));
        assert!(meta.error.is_some());
    }

    #[test]
    fn a_list_over_the_size_cap_is_refused() {
        let text = format!("{}{}", big_list(2000), "! ".to_owned() + &"x".repeat(MAX_BYTES));
        assert!(validate(&text, &count).unwrap_err().contains("larger than 10 MB"));
        assert_eq!(validate(&big_list(1000), &count), Ok(1000));
        assert!(validate(&big_list(999), &count).is_err());
    }

    #[test]
    fn a_network_error_is_reported_and_keeps_everything() {
        let dir = tempfile::tempdir().unwrap();
        let f = Scripted::new(vec![Err("offline".into())]);
        let mut meta = ListMeta::default();
        assert_eq!(refresh(&f, dir.path(), &mut meta, 5), Outcome::Rejected("offline".into()));
        assert!(!list_path(dir.path(), "t").exists());
        assert_eq!(meta.error.as_deref(), Some("offline"));
    }

    #[test]
    fn a_list_is_due_by_its_own_expiry_within_a_day_and_a_week() {
        let day = REFRESH_EVERY.as_secs();
        let m = ListMeta { checked_at: Some(1000), ..ListMeta::default() };
        assert!(!is_due(&m, true, 1000 + day - 1));
        assert!(is_due(&m, true, 1000 + day));
        assert!(is_due(&m, false, 1001), "a missing copy is always due");
        assert!(is_due(&ListMeta::default(), true, 0), "never checked");
        let short = ListMeta { checked_at: Some(1000), expires_hours: Some(2), ..ListMeta::default() };
        assert!(!is_due(&short, true, 1000 + day - 1), "never checks more than once a day");
        assert!(is_due(&short, true, 1000 + day));
        let four_days = ListMeta { checked_at: Some(1000), expires_hours: Some(96), ..ListMeta::default() };
        assert!(!is_due(&four_days, true, 1000 + day), "EasyList's own four days are respected");
        assert!(is_due(&four_days, true, 1000 + 4 * day));
        let huge = ListMeta { checked_at: Some(1000), expires_hours: Some(24 * 365), ..ListMeta::default() };
        assert!(!is_due(&huge, true, 1000 + 7 * day - 1));
        assert!(is_due(&huge, true, 1000 + 7 * day), "never waits longer than a week");
    }

    #[test]
    fn the_set_hash_changes_with_any_list_text() {
        let a = set_hash(&[("easylist", "x"), ("easyprivacy", "y")]);
        assert_eq!(a.len(), 16);
        assert_eq!(a, set_hash(&[("easylist", "x"), ("easyprivacy", "y")]));
        assert_ne!(a, set_hash(&[("easylist", "x"), ("easyprivacy", "z")]));
        assert_ne!(a, set_hash(&[("easylist", "xy"), ("easyprivacy", "")]), "the boundary between lists counts");
    }

    #[test]
    fn rules_are_cut_into_chunks_with_the_exceptions_repeated_in_each() {
        // 10 blocking rules (b0..b9) and 2 exceptions (e0, e1); chunks of 5 hold at most 3 blocking.
        let rules: Vec<String> = (0..10).map(|i| format!("b{i}")).chain(["e0".to_owned(), "e1".to_owned()]).collect();
        let chunks = chunk_rules(rules, |r| r.starts_with('e'), 5);
        assert_eq!(chunks.len(), 4);
        assert!(chunks.iter().all(|c| c.len() <= 5));
        for c in &chunks {
            assert_eq!(&c[c.len() - 2..], ["e0", "e1"], "exceptions come last in every chunk");
        }
        let blocking: Vec<&String> = chunks.iter().flatten().filter(|r| r.starts_with('b')).collect();
        assert_eq!(blocking.len(), 10, "no blocking rule is lost or repeated");
    }

    #[test]
    fn a_real_sized_set_fits_in_chunks_of_fifty_thousand() {
        let rules: Vec<u32> = (0..120_000).collect();
        let chunks = chunk_rules(rules, |r| *r >= 119_000, 50_000);
        assert!(chunks.iter().all(|c| c.len() <= 50_000));
        assert_eq!(chunks.len(), 3);
    }

    #[test]
    fn too_many_exceptions_are_capped_and_no_chunk_overflows() {
        let rules: Vec<u32> = (0..100).chain(1000..1100).collect();
        let chunks = chunk_rules(rules, |r| *r >= 1000, 10);
        assert!(chunks.iter().all(|c| c.len() <= 10), "{:?}", chunks.iter().map(Vec::len).collect::<Vec<_>>());
        assert_eq!(chunk_rules(Vec::<u32>::new(), |_| false, 10).len(), 0);
        assert_eq!(chunk_rules(vec![1u32, 2], |_| true, 10), vec![vec![1, 2]]);
    }
}
