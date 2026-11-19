//! Who vouches for a test's `readOnly` claim.
//!
//! A protected env (production) runs only tests that are `readOnly` **and**
//! that a person approved. The header of `<project>/.astral/tests/<id>.astral.js`
//! cannot carry that approval: a coding agent with file access writes the
//! header itself, and editing the script after approval would keep it. So the
//! approval lives in an [`ApprovalStore`] outside the project (a file in
//! Astral's app data directory, mode 0600 on Unix), bound to the content that
//! was approved.
//!
//! ## What is hashed ([`content_hash`])
//!
//! SHA-256 (hex) of
//!
//! ```text
//! "astral-readonly-approval/1" LF <header> LF <source>
//! ```
//!
//! * `<header>`: the parsed [`crate::saved::Meta`] as JSON with the
//!   `readOnlyApproved` field removed, every object's keys sorted and no
//!   whitespace, so re-serialising the header (key order, spacing, an unknown
//!   key the parser drops) does not change the hash, and any real change
//!   (`name`, `env`, `readOnly`, `author`, `updatedAt`, …) does.
//! * `<source>`: the script after the header, without trailing whitespace.
//! * Only when the test has a `<id>.guide.json` whose `names` is not empty:
//!   LF `names:` and the canonical JSON of `names` (every language). `names`
//!   swaps the accessible name of a locator in a run in a language (`Cancel`
//!   → `Delete account`), so editing it must void the approval. A test with
//!   no sidecar, or an empty `names`, hashes exactly as before.
//!
//! The store maps `(canonical project root, test id)` to that hash. A test
//! runs on a protected env only when the entry exists and matches the file
//! as read now; any mismatch is "not approved".
//!
//! ## Trust ([`ReadOnlyTrust`])
//!
//! Each host chooses who it trusts, through `Host::read_only_trust`:
//!
//! * [`ReadOnlyTrust::Store`]: the desktop app. The header's
//!   `readOnlyApproved` and `author: "human"` unlock nothing by themselves.
//! * [`ReadOnlyTrust::Header`]: `astral-test`, the headless runner. In CI the
//!   repository's files are the source of truth and there is no app data
//!   directory, so it keeps trusting the header; that is why a change to
//!   `.astral/` needs code review.
//! * [`ReadOnlyTrust::Nobody`]: the default, fail closed. A host with no
//!   store approves nothing.
//!
//! ## Writes and their limits
//!
//! Every write is a read-modify-write under an in-process lock that re-reads
//! the file from disk (never a cached copy), and saves through a temp file
//! named with the pid and random bytes, then an atomic rename. Two Astral
//! instances therefore never share a temp file, and the last rename wins whole.
//! Two instances writing at the very same instant can still lose one entry (no
//! cross-process file lock, on purpose: no new dependency); the person sees the
//! test as not approved and approves it again, which fails closed.
//!
//! **Remaining limit**: the file is writable by any process of the user, so an
//! agent with file access outside the project could forge an entry for a hash it
//! computes itself. Binding entries with a key held in the keychain is tracked
//! separately; until then this store defends against a project's own files and
//! the MCP tools, not against code running as the user.
//!
//! Nothing here is reachable from an MCP tool or a saved-test host function:
//! they only ever ask [`ReadOnlyTrust::runs_on_protected`]. Only the app's own
//! UI (behind a native dialog) calls [`ApprovalStore::approve`] and
//! [`ApprovalStore::revoke`].

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::saved::SavedTest;

/// The store's file name, inside the app data directory.
pub const STORE_FILE: &str = "readonly-approvals.json";
const DOMAIN: &str = "astral-readonly-approval/1";
/// Key of a test that belongs to no project.
const NO_PROJECT: &str = "(no project)";

/// Serialises read-modify-write of every store in this process.
static WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Default, Serialize, Deserialize)]
struct StoreFile {
    #[serde(default)]
    version: u32,
    /// canonical project root → test id → content hash.
    #[serde(default)]
    approvals: BTreeMap<String, BTreeMap<String, String>>,
}

/// The approvals file. Construct it with the path the app chose; the crate
/// never guesses one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApprovalStore {
    path: PathBuf,
}

/// Which approvals a host honours. The default trusts nobody.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum ReadOnlyTrust {
    /// No store: nothing is approved.
    #[default]
    Nobody,
    /// The header's `readOnlyApproved` or `author: "human"` (the headless
    /// runner: the repository is the source of truth).
    Header,
    /// Only an entry of the store that matches the test's content.
    Store(ApprovalStore),
}

fn canonical(v: &Value, out: &mut String) {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            out.push('{');
            for (i, k) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(k).unwrap_or_default());
                out.push(':');
                if let Some(x) = m.get(k) {
                    canonical(x, out);
                }
            }
            out.push('}');
        }
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical(x, out);
            }
            out.push(']');
        }
        other => out.push_str(&other.to_string()),
    }
}

/// The hash an approval is bound to; see the module docs for what it covers.
#[must_use]
pub fn content_hash(t: &SavedTest) -> String {
    let mut header = serde_json::to_value(&t.meta).unwrap_or(Value::Null);
    if let Value::Object(m) = &mut header {
        m.remove("readOnlyApproved");
    }
    let mut text = String::new();
    canonical(&header, &mut text);
    let mut input = String::with_capacity(DOMAIN.len() + text.len() + t.source.len() + 2);
    input.push_str(DOMAIN);
    input.push('\n');
    input.push_str(&text);
    input.push('\n');
    input.push_str(t.source.trim_end());
    if let Some(names) = crate::guide_i18n::names_fingerprint(&t.path) {
        input.push_str("\nnames:");
        input.push_str(&names);
    }
    let digest = ring::digest::digest(&ring::digest::SHA256, input.as_bytes());
    let mut hex = String::with_capacity(64);
    for b in digest.as_ref() {
        let _ = write!(hex, "{b:02x}");
    }
    hex
}

fn root_key(root: Option<&Path>) -> String {
    root.map_or_else(|| NO_PROJECT.to_owned(), |r| std::fs::canonicalize(r).unwrap_or_else(|_| r.to_path_buf()).display().to_string())
}

/// Create `path` (which must not exist), mode 0600 on Unix, and write `bytes`.
fn write_new_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path)?;
    f.write_all(bytes)?;
    f.flush()
}

impl ApprovalStore {
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// A missing, unreadable or malformed file is an empty store: fail closed.
    fn load(&self) -> StoreFile {
        std::fs::read_to_string(&self.path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
    }

    fn save(&self, f: &StoreFile) -> Result<(), String> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
        }
        let text = serde_json::to_string_pretty(f).map_err(|e| e.to_string())?;
        // A temp file no other writer shares (pid + random), so two Astral
        // instances saving at once never write into, or rename away, each
        // other's half-written file. The rename is atomic: a reader sees the
        // old or the new file, never a mix.
        let mut salt = [0u8; 8];
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut salt).map_err(|_| "could not get random bytes for a temp file name".to_owned())?;
        let mut tag = String::new();
        for b in salt {
            let _ = write!(tag, "{b:02x}");
        }
        let name = self.path.file_name().map_or_else(|| "approvals".into(), |n| n.to_string_lossy().into_owned());
        let tmp = self.path.with_file_name(format!("{name}.{}.{tag}.tmp", std::process::id()));
        let result = write_new_private(&tmp, text.as_bytes()).and_then(|()| std::fs::rename(&tmp, &self.path));
        if result.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        result.map_err(|e| format!("could not save the approvals: {e}"))
    }

    /// Does the store hold an approval of exactly this content?
    #[must_use]
    pub fn is_approved(&self, root: Option<&Path>, t: &SavedTest) -> bool {
        self.load().approvals.get(&root_key(root)).and_then(|m| m.get(&t.meta.id)).is_some_and(|h| *h == content_hash(t))
    }

    /// Record an approval of `hash` for `(root, id)`.
    ///
    /// # Errors
    ///
    /// The file could not be written.
    pub fn approve(&self, root: Option<&Path>, id: &str, hash: &str) -> Result<(), String> {
        let _g = WRITE_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut f = self.load();
        f.version = 1;
        f.approvals.entry(root_key(root)).or_default().insert(id.to_owned(), hash.to_owned());
        self.save(&f)
    }

    /// Record the approval a person gave while looking at the test whose
    /// [`content_hash`] was `seen`, if the test (re-read after the dialog)
    /// is still that content.
    ///
    /// # Errors
    ///
    /// The test changed while the person was deciding, or the file could not be written.
    pub fn approve_if_unchanged(&self, root: Option<&Path>, seen: &str, now: &SavedTest) -> Result<(), String> {
        if content_hash(now) != seen {
            return Err(format!("the test {} changed while you were deciding: nothing was approved. Review it again and approve the new version", now.meta.id));
        }
        self.approve(root, &now.meta.id, seen)
    }

    /// Refuse an approval of a test that is no longer what the person had open:
    /// `seen` is the [`content_hash`] the UI showed them.
    ///
    /// # Errors
    ///
    /// The test's content is not `seen`.
    pub fn check_seen(seen: &str, now: &SavedTest) -> Result<(), String> {
        if content_hash(now) == seen {
            Ok(())
        } else {
            Err(format!("the test {} changed since you opened it: review it again", now.meta.id))
        }
    }

    /// Remove the approval of `(root, id)` (none is fine).
    ///
    /// # Errors
    ///
    /// The file could not be written.
    pub fn revoke(&self, root: Option<&Path>, id: &str) -> Result<(), String> {
        let _g = WRITE_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut f = self.load();
        let key = root_key(root);
        let had = f.approvals.get_mut(&key).is_some_and(|m| m.remove(id).is_some());
        if !had {
            return Ok(());
        }
        if f.approvals.get(&key).is_some_and(BTreeMap::is_empty) {
            f.approvals.remove(&key);
        }
        self.save(&f)
    }
}

impl ReadOnlyTrust {
    /// A person stands behind this test's `readOnly` claim, as this host
    /// counts it (the test as read now, `root` the project it runs in).
    #[must_use]
    pub fn approved(&self, root: Option<&Path>, t: &SavedTest) -> bool {
        match self {
            Self::Nobody => false,
            Self::Header => t.meta.read_only_approved,
            Self::Store(s) => t.meta.read_only && s.is_approved(root, t),
        }
    }

    /// May this test run on a protected env?
    #[must_use]
    pub fn runs_on_protected(&self, root: Option<&Path>, t: &SavedTest) -> bool {
        match self {
            Self::Nobody => false,
            Self::Header => t.meta.runs_on_protected(),
            Self::Store(s) => t.meta.read_only && s.is_approved(root, t),
        }
    }

    /// How to word the refusal of a test this trust does not let run on a
    /// protected env.
    #[must_use]
    pub fn claim(&self, t: &SavedTest) -> crate::project::ReadOnlyClaim {
        use crate::project::ReadOnlyClaim;
        match self {
            _ if !t.meta.read_only => ReadOnlyClaim::Undeclared,
            Self::Header => ReadOnlyClaim::NeedsHeaderApproval,
            _ => ReadOnlyClaim::NeedsAppApproval,
        }
    }

    /// The store, when this trust has one.
    #[must_use]
    pub fn store(&self) -> Option<&ApprovalStore> {
        match self {
            Self::Store(s) => Some(s),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::saved::{self, Author, Meta};
    use crate::testrun::RecordMode;

    fn meta(id: &str) -> Meta {
        Meta {
            version: 1,
            id: id.into(),
            name: "Home".into(),
            ticket: None,
            env: None,
            base_url: None,
            credentials: vec![],
            record: RecordMode::Steps,
            author: Author::Agent,
            client: None,
            created_at: 1,
            updated_at: 1,
            temporary: false,
            expires_at: None,
            project_root: None,
            read_only: true,
            read_only_approved: false,
            viewports: vec![],
            layout_check: false,
        }
    }

    struct Fx {
        _dir: tempfile::TempDir,
        root: PathBuf,
        tests: PathBuf,
        store: ApprovalStore,
    }

    fn fx() -> Fx {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("proj");
        let tests = saved::project_tests_dir(&root);
        std::fs::create_dir_all(&tests).unwrap();
        let store = ApprovalStore::new(dir.path().join("data").join(STORE_FILE));
        Fx { _dir: dir, root, tests, store }
    }

    fn approve_now(f: &Fx, id: &str) {
        let t = saved::read(&f.tests, id).unwrap();
        f.store.approve(Some(&f.root), id, &content_hash(&t)).unwrap();
    }

    #[test]
    fn the_hash_ignores_the_approval_flag_and_how_the_header_is_written() {
        let mut m = meta("home");
        let a = SavedTest { meta: m.clone(), source: "return 1".into(), path: PathBuf::new() };
        m.read_only_approved = true;
        let b = SavedTest { meta: m, source: "return 1\n\n".into(), path: PathBuf::new() };
        assert_eq!(content_hash(&a), content_hash(&b), "flag and trailing whitespace are not content");
        assert_eq!(content_hash(&a).len(), 64);
        // A header re-serialised with other key order and spacing parses to the same Meta.
        let text = saved::render(&a.meta, "return 1");
        let (m2, s2) = saved::parse_file(&text.replace(",\"name\":\"Home\"", ", \"name\": \"Home\"")).unwrap();
        assert_eq!(content_hash(&SavedTest { meta: m2, source: s2, path: PathBuf::new() }), content_hash(&a));
    }

    #[test]
    fn locator_names_in_the_guide_sidecar_are_part_of_the_approval() {
        let f = fx();
        let trust = ReadOnlyTrust::Store(f.store.clone());
        saved::write(&f.tests, &meta("home"), "return 1", false).unwrap();
        let before = content_hash(&saved::read(&f.tests, "home").unwrap());
        approve_now(&f, "home");
        let side = f.tests.join("home.guide.json");
        let doc = |names: &str| format!(r#"{{"version":1,"langs":["en","pl"],"title":{{"en":"A","pl":"B"}},"names":{names}}}"#);
        // A sidecar with no names (or none at all) hashes as before: the approval stands.
        std::fs::write(&side, doc("{}")).unwrap();
        assert_eq!(content_hash(&saved::read(&f.tests, "home").unwrap()), before);
        assert!(trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        // New names: not approved any more (Cancel -> Delete account).
        std::fs::write(&side, doc(r#"{"Cancel":{"pl":"Usuń konto"}}"#)).unwrap();
        let t = saved::read(&f.tests, "home").unwrap();
        assert_ne!(content_hash(&t), before);
        assert!(!trust.runs_on_protected(Some(&f.root), &t) && !trust.approved(Some(&f.root), &t));
        // Approving that version works, and editing the names voids it again.
        approve_now(&f, "home");
        assert!(trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        std::fs::write(&side, doc(r#"{"Cancel":{"pl":"Usuń wszystko"}}"#)).unwrap();
        assert!(!trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        // Key order and spacing are not content.
        std::fs::write(&side, doc(r#"{ "Cancel" : { "pl" : "Usuń konto" } }"#)).unwrap();
        approve_now(&f, "home");
        std::fs::write(&side, doc(r#"{"Cancel":{"pl":"Usuń konto"}}"#)).unwrap();
        assert!(trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        // Removing the sidecar returns to the original hash.
        std::fs::remove_file(&side).unwrap();
        assert_eq!(content_hash(&saved::read(&f.tests, "home").unwrap()), before);
    }

    #[test]
    fn editing_the_script_or_the_header_after_approval_is_not_approved() {
        let f = fx();
        let trust = ReadOnlyTrust::Store(f.store.clone());
        saved::write(&f.tests, &meta("home"), "return 1", false).unwrap();
        assert!(!trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()), "no entry yet");
        approve_now(&f, "home");
        assert!(trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        // Writing the flag into the header (as set_read_only_approval does) keeps it.
        saved::set_read_only_approval(&f.tests, "home", true).unwrap();
        let t = saved::read(&f.tests, "home").unwrap();
        assert!(t.meta.read_only_approved && trust.runs_on_protected(Some(&f.root), &t));
        // The script changes.
        saved::write(&f.tests, &t.meta, "await astral.click({})", true).unwrap();
        let t = saved::read(&f.tests, "home").unwrap();
        assert!(t.meta.read_only_approved, "the flag is still there");
        assert!(!trust.runs_on_protected(Some(&f.root), &t) && !trust.approved(Some(&f.root), &t));
        // Back to the approved script, then only the header changes.
        saved::write(&f.tests, &t.meta, "return 1", true).unwrap();
        assert!(trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        let mut m = saved::read(&f.tests, "home").unwrap().meta;
        m.name = "Other".into();
        saved::write(&f.tests, &m, "return 1", true).unwrap();
        assert!(!trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
    }

    #[test]
    fn the_header_alone_unlocks_nothing_on_the_store_path() {
        let f = fx();
        let trust = ReadOnlyTrust::Store(f.store.clone());
        let mut forged = meta("forged");
        forged.read_only_approved = true;
        saved::write(&f.tests, &forged, "return 1", false).unwrap();
        let mut human = meta("human");
        human.author = Author::Human;
        saved::write(&f.tests, &human, "return 1", false).unwrap();
        for id in ["forged", "human"] {
            let t = saved::read(&f.tests, id).unwrap();
            assert!(!trust.runs_on_protected(Some(&f.root), &t), "{id}");
            assert!(!trust.approved(Some(&f.root), &t), "{id}");
            assert!(ReadOnlyTrust::Header.runs_on_protected(Some(&f.root), &t), "{id}: the headless runner still trusts the header");
        }
    }

    #[test]
    fn no_store_means_nothing_is_approved_and_the_header_trust_is_unchanged() {
        let f = fx();
        let mut m = meta("a");
        m.read_only_approved = true;
        let t = SavedTest { meta: m.clone(), source: "1".into(), path: PathBuf::new() };
        assert!(!ReadOnlyTrust::Nobody.runs_on_protected(Some(&f.root), &t));
        assert!(!ReadOnlyTrust::default().approved(Some(&f.root), &t));
        assert!(ReadOnlyTrust::Header.runs_on_protected(Some(&f.root), &t));
        m.read_only_approved = false;
        m.author = Author::Human;
        assert!(ReadOnlyTrust::Header.runs_on_protected(Some(&f.root), &SavedTest { meta: m.clone(), source: "1".into(), path: PathBuf::new() }));
        m.read_only = false;
        assert!(!ReadOnlyTrust::Header.runs_on_protected(Some(&f.root), &SavedTest { meta: m, source: "1".into(), path: PathBuf::new() }));
    }

    #[test]
    fn revoke_removes_the_entry_and_a_bad_file_is_an_empty_store() {
        let f = fx();
        let trust = ReadOnlyTrust::Store(f.store.clone());
        saved::write(&f.tests, &meta("home"), "return 1", false).unwrap();
        approve_now(&f, "home");
        assert!(trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        f.store.revoke(Some(&f.root), "home").unwrap();
        assert!(!trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
        f.store.revoke(Some(&f.root), "home").unwrap();
        // The approval is per project: the same id elsewhere is not approved.
        approve_now(&f, "home");
        let other = f.root.parent().unwrap().join("other");
        assert!(!f.store.is_approved(Some(&other), &saved::read(&f.tests, "home").unwrap()));
        std::fs::write(f.store.path(), "{ not json").unwrap();
        assert!(!trust.runs_on_protected(Some(&f.root), &saved::read(&f.tests, "home").unwrap()));
    }

    #[test]
    fn approving_a_test_that_was_swapped_during_the_dialog_is_refused() {
        let f = fx();
        let trust = ReadOnlyTrust::Store(f.store.clone());
        saved::write(&f.tests, &meta("home"), "return 1", false).unwrap();
        let seen = content_hash(&saved::read(&f.tests, "home").unwrap());
        // `test_save` (replace) lands while the dialog is open.
        saved::write(&f.tests, &meta("home"), "await astral.click({ref: 'pay'})", true).unwrap();
        let now = saved::read(&f.tests, "home").unwrap();
        let err = f.store.approve_if_unchanged(Some(&f.root), &seen, &now).unwrap_err();
        assert!(err.contains("changed while you were deciding"), "{err}");
        assert!(!trust.runs_on_protected(Some(&f.root), &now) && !f.store.path().exists(), "nothing was recorded");
        // Unchanged: recorded.
        let seen = content_hash(&now);
        f.store.approve_if_unchanged(Some(&f.root), &seen, &now).unwrap();
        assert!(trust.runs_on_protected(Some(&f.root), &now));
    }

    #[test]
    fn a_read_only_test_without_an_approval_is_refused_with_the_true_reason() {
        let f = fx();
        saved::write(&f.tests, &meta("login"), "return 1", false).unwrap();
        let mut writes = meta("pay");
        writes.read_only = false;
        saved::write(&f.tests, &writes, "return 1", false).unwrap();
        let cfg = crate::project::parse_config(r#"{"envs":{"prod":{"baseUrl":"https://devlab.test","protected":true}},"collections":{"smoke":{"name":"Smoke","tests":["login","pay"]}}}"#).unwrap();
        let plan = crate::collections::plan(&ReadOnlyTrust::Store(f.store.clone()), &f.root, &cfg, "smoke", Some("prod")).unwrap();
        let login = plan.tests[0].1.as_deref().unwrap();
        assert!(login.contains("login is marked readOnly but has no current approval") && login.contains("approve it in Astral → Tests"), "{login}");
        assert!(plan.tests[1].1.as_deref().unwrap().contains("pay is not marked readOnly"));
        approve_now(&f, "login");
        let plan = crate::collections::plan(&ReadOnlyTrust::Store(f.store.clone()), &f.root, &cfg, "smoke", Some("prod")).unwrap();
        assert!(plan.tests[0].1.is_none());
    }

    #[test]
    fn a_stale_seen_hash_is_refused_before_anything_is_asked() {
        let f = fx();
        saved::write(&f.tests, &meta("home"), "return 1", false).unwrap();
        let seen = content_hash(&saved::read(&f.tests, "home").unwrap());
        assert!(ApprovalStore::check_seen(&seen, &saved::read(&f.tests, "home").unwrap()).is_ok());
        saved::write(&f.tests, &meta("home"), "await astral.click({ref: 'pay'})", true).unwrap();
        let err = ApprovalStore::check_seen(&seen, &saved::read(&f.tests, "home").unwrap()).unwrap_err();
        assert!(err.contains("changed since you opened it: review it again"), "{err}");
        assert_eq!(saved::read(&f.tests, "home").unwrap().brief(false, false).content_hash.len(), 64);
    }

    #[test]
    fn the_header_is_not_stamped_on_a_test_swapped_after_the_approval() {
        let f = fx();
        saved::write(&f.tests, &meta("home"), "return 1", false).unwrap();
        let approved = content_hash(&saved::read(&f.tests, "home").unwrap());
        // Swapped between approve_if_unchanged and the header write.
        saved::write(&f.tests, &meta("home"), "await astral.click({ref: 'pay'})", true).unwrap();
        let err = saved::set_read_only_approval_if(&f.tests, "home", true, Some(&approved)).unwrap_err();
        assert!(err.contains("changed after it was approved"), "{err}");
        assert!(!saved::read(&f.tests, "home").unwrap().meta.read_only_approved, "not stamped");
        // Unchanged: stamped.
        let now = content_hash(&saved::read(&f.tests, "home").unwrap());
        assert!(saved::set_read_only_approval_if(&f.tests, "home", true, Some(&now)).unwrap().meta.read_only_approved);
        assert!(saved::read(&f.tests, "home").unwrap().meta.read_only_approved);
    }

    #[test]
    fn concurrent_writers_never_lose_an_entry_or_leave_a_temp_file() {
        let f = fx();
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let (store, root) = (f.store.clone(), f.root.clone());
                std::thread::spawn(move || store.approve(Some(&root), &format!("t{i}"), "00").unwrap())
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let n = f.store.load().approvals.values().map(BTreeMap::len).sum::<usize>();
        assert_eq!(n, 8, "each write re-reads the file before changing it");
        let leftovers: Vec<_> = std::fs::read_dir(f.store.path().parent().unwrap()).unwrap().filter_map(Result::ok).filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }

    #[test]
    fn a_write_by_another_instance_is_not_overwritten_by_a_stale_copy() {
        let f = fx();
        let other = ApprovalStore::new(f.store.path().to_path_buf());
        f.store.approve(Some(&f.root), "a", "00").unwrap();
        other.approve(Some(&f.root), "b", "11").unwrap();
        f.store.approve(Some(&f.root), "c", "22").unwrap();
        let ids: Vec<String> = f.store.load().approvals.values().flat_map(|m| m.keys().cloned()).collect();
        assert_eq!(ids, ["a", "b", "c"]);
    }

    #[cfg(unix)]
    #[test]
    fn the_store_file_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let f = fx();
        f.store.approve(Some(&f.root), "home", "00").unwrap();
        assert_eq!(std::fs::metadata(f.store.path()).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn the_mcp_side_cannot_reach_the_store() {
        // Tools, script host functions, saved-test execution and the server only ask
        // `ReadOnlyTrust::runs_on_protected`: they never write the store nor know its file.
        for (file, src) in [
            ("tools.rs", include_str!("tools.rs")),
            ("script.rs", include_str!("script.rs")),
            ("sandbox.rs", include_str!("sandbox.rs")),
            ("savedexec.rs", include_str!("savedexec.rs")),
            ("testexec.rs", include_str!("testexec.rs")),
            ("server.rs", include_str!("server.rs")),
            ("policy.rs", include_str!("policy.rs")),
            ("inprocess.rs", include_str!("inprocess.rs")),
            ("collections.rs", include_str!("collections.rs")),
            ("headless.rs", include_str!("headless.rs")),
        ] {
            for needle in ["STORE_FILE", "readonly-approvals", ".approve(", ".approve_if_unchanged(", ".revoke(", "ApprovalStore::new", ".store()", "content_hash"] {
                assert!(!src.contains(needle), "{file} reaches the approval store through {needle}");
            }
        }
    }
}
