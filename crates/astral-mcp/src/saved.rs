//! Saved tests (#32): a `run_script` source built on `astral.test` /
//! `astral.step`, plus metadata, kept as a file so it can be replayed — by
//! an agent (`test_run`) or by the user pressing ▶ in Astral's Tests panel.
//!
//! * Project tests: `<root>/.astral/tests/<id>.astral.js` (versioned with
//!   the project).
//! * Temporary tests: `<data_dir>/astral/tests/<id>.astral.js`, with an
//!   expiry (default [`DEFAULT_TTL_DAYS`] days), deleted on startup once
//!   expired.
//!
//! The file starts with the metadata as JSON in a comment, so it stays a
//! plain script anyone can read:
//!
//! ```js
//! /* astral-test {"version":1,"id":"login-demo","name":"Login demo","ticket":"Perseusoft/astral#31",…} */
//! await astral.test('Login demo', async () => { … });
//! ```
//!
//! The id is the file name: a slug of the name, `[a-z0-9-]`, unique across
//! the project's tests and the temporary ones.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::testrun::RecordMode;

pub const FILE_SUFFIX: &str = ".astral.js";
pub const HEADER_START: &str = "/* astral-test ";
pub const DEFAULT_TTL_DAYS: u64 = 7;
pub const MAX_TTL_DAYS: u64 = 90;
pub const MAX_SOURCE_CHARS: usize = crate::script::MAX_CODE_CHARS;
/// Tests looked at in one folder.
const MAX_LISTED: usize = 500;
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Author {
    #[default]
    Agent,
    Human,
}

/// What the header comment holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)] // the header's own flags: temporary, readOnly, readOnlyApproved, layoutCheck
pub struct Meta {
    pub version: u32,
    pub id: String,
    pub name: String,
    /// `owner/repo#123`, a URL, or any reference the team uses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    /// The env of `.astral/config.json` it runs against by default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    /// A base URL, for tests outside any project config.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    /// Credential names the source references (never values).
    #[serde(default)]
    pub credentials: Vec<String>,
    #[serde(default)]
    pub record: RecordMode,
    #[serde(default)]
    pub author: Author,
    /// The MCP client that saved it, when an agent did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub temporary: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    /// For a temporary test: the project it belongs to (its envs and
    /// credentials).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_root: Option<String>,
    /// The test changes nothing on the server, so it may run on a
    /// protected env (#36). Default false.
    #[serde(default)]
    pub read_only: bool,
    /// A person confirmed that `read_only` is true. `test_save` (the agent's
    /// path) never sets it, and replacing a test clears it: an agent cannot
    /// vouch for its own test. See [`Meta::runs_on_protected`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub read_only_approved: bool,
    /// Viewports to run at (#39): preset names or `{width, height, dpr?,
    /// touch?, userAgent?, name?}`, checked by `layout::parse_viewports`
    /// when the test runs. Empty: the engine's own size.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub viewports: Vec<serde_json::Value>,
    /// Check the layout after the test, at each viewport (#39).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub layout_check: bool,
}

impl Meta {
    /// What the header says about a person standing behind `readOnly`: saved
    /// by a human (`author: "human"`) or `readOnlyApproved`. **A file in the
    /// project can say anything**, so only `ReadOnlyTrust::Header` (the
    /// headless `astral-test`, where the repository is the source of truth)
    /// uses this; the app and the MCP server use the approval store
    /// ([`crate::approvals`]), bound to the test's content.
    #[must_use]
    pub fn runs_on_protected(&self) -> bool {
        self.read_only && (self.author == Author::Human || self.read_only_approved)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SavedTest {
    pub meta: Meta,
    /// The script, without the header.
    pub source: String,
    pub path: PathBuf,
}

/// A test in a list (`test_list`, `tests_list`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)] // the header's own flags, as the panel reads them
pub struct TestBrief {
    pub id: String,
    /// The same as `id` (the file name without `.astral.js`).
    pub slug: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    pub temporary: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    /// The project it belongs to (for a project test, the folder it is in).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_root: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    pub credentials: Vec<String>,
    pub record: RecordMode,
    pub author: Author,
    /// May run on a protected env: declared `readOnly` and approved by a person
    /// ([`crate::approvals::ReadOnlyTrust::runs_on_protected`]).
    pub read_only: bool,
    /// The header says `readOnly` (the author's claim), approved or not.
    pub read_only_declared: bool,
    /// A person approved the `readOnly` claim, as the host counts it (the
    /// approval store for the app: false when the test changed since).
    pub read_only_approved: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_run: Option<LastRun>,
    /// The header's viewport names (#39), as `layout::parse_viewports` reads them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub viewports: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub layout_check: bool,
    /// [`crate::approvals::content_hash`] of the test as read now: what an
    /// approval is bound to. The UI sends it back so a person approves only
    /// the version they looked at.
    pub content_hash: String,
}

/// The newest run of a saved test.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRun {
    /// The run folder id (`test_run_get`, `tests_open_report`).
    pub run_id: String,
    /// `passed` | `failed` | `running` | `stopped`.
    pub status: &'static str,
    /// When it started, epoch ms.
    pub at: i64,
    pub duration_ms: u64,
}

impl SavedTest {
    /// `read_only` and `approved` are the host's verdicts
    /// ([`crate::approvals::ReadOnlyTrust`]), not the header's.
    #[must_use]
    pub fn brief(&self, read_only: bool, approved: bool) -> TestBrief {
        let m = &self.meta;
        TestBrief {
            id: m.id.clone(),
            slug: m.id.clone(),
            name: m.name.clone(),
            ticket: m.ticket.clone(),
            temporary: m.temporary,
            expires_at: m.expires_at,
            project_root: m.project_root.clone(),
            env: m.env.clone(),
            credentials: m.credentials.clone(),
            record: m.record,
            author: m.author,
            read_only,
            read_only_declared: m.read_only,
            read_only_approved: approved,
            created_at: m.created_at,
            updated_at: m.updated_at,
            path: self.path.display().to_string(),
            last_run: None,
            viewports: m.viewports.iter().enumerate().map(|(i, v)| crate::layout::parse_viewport(v, "v").map_or_else(|_| format!("(invalid viewport {})", i + 1), |v| v.name)).collect(),
            layout_check: m.layout_check,
            content_hash: crate::approvals::content_hash(self),
        }
    }
}

impl TestBrief {
    /// `id [tmp] name · ticket · env` — one line of `test_list`.
    #[must_use]
    pub fn line(&self) -> String {
        let mut s = format!("{}{}{} {}", self.id, if self.temporary { " [temporary]" } else { "" }, if self.read_only { " [readOnly]" } else { "" }, self.name);
        if let Some(t) = &self.ticket {
            s.push_str(" · ");
            s.push_str(t);
        }
        if let Some(e) = &self.env {
            s.push_str(" · env ");
            s.push_str(e);
        }
        if !self.credentials.is_empty() {
            s.push_str(" · credentials ");
            s.push_str(&self.credentials.join(", "));
        }
        s
    }
}

/// Is this a saved test id (and so a safe file name)?
#[must_use]
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 48 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !id.starts_with('-')
}

/// `<root>/.astral/tests`.
#[must_use]
pub fn project_tests_dir(root: &Path) -> PathBuf {
    root.join(crate::project::ASTRAL_DIR).join("tests")
}

/// The file text: header + source.
#[must_use]
pub fn render(meta: &Meta, source: &str) -> String {
    // `*/` cannot appear in the JSON, or it would end the comment early;
    // `\/` is the same character to a JSON parser.
    let json = serde_json::to_string(meta).unwrap_or_else(|_| "{}".into()).replace("*/", "*\\/");
    format!("{HEADER_START}{json} */\n{}\n", source.trim_end())
}

/// Split a file into metadata and source.
///
/// # Errors
///
/// No header, or a header that is not valid metadata.
pub fn parse_file(text: &str) -> Result<(Meta, String), String> {
    let t = text.trim_start_matches('\u{feff}').trim_start();
    let rest = t.strip_prefix(HEADER_START).ok_or("not a saved Astral test: it must start with /* astral-test {…} */")?;
    let end = rest.find("*/").ok_or("the /* astral-test … */ header is not closed")?;
    let meta: Meta = serde_json::from_str(rest[..end].trim()).map_err(|e| format!("the astral-test header is not valid: {e}"))?;
    let source = rest[end + 2..].trim_start_matches(['\r', '\n']).to_owned();
    Ok((meta, source))
}

fn path_of(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}{FILE_SUFFIX}"))
}

/// Read one test from a folder.
///
/// # Errors
///
/// A bad id, no such test, an unreadable file.
pub fn read(dir: &Path, id: &str) -> Result<SavedTest, String> {
    if !valid_id(id) {
        return Err("not a saved test id: ids are lowercase letters, digits and dashes (test_list lists them)".into());
    }
    let path = path_of(dir, id);
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_file() && !m.file_type().is_symlink() => {}
        _ => return Err(format!("no saved test {id}")),
    }
    let text = std::fs::read_to_string(&path).map_err(|e| format!("could not read {}: {e}", path.display()))?;
    let (mut meta, source) = parse_file(&text)?;
    // The file name is the id, whatever the header says.
    id.clone_into(&mut meta.id);
    Ok(SavedTest { meta, source, path })
}

/// Every test in a folder, newest first (by `updatedAt`). Unreadable files
/// are skipped.
#[must_use]
pub fn list(dir: &Path) -> Vec<SavedTest> {
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<SavedTest> = rd
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(FILE_SUFFIX).map(str::to_owned))
        .filter(|id| valid_id(id))
        .take(MAX_LISTED)
        .filter_map(|id| read(dir, &id).ok())
        .collect();
    v.sort_by(|a, b| b.meta.updated_at.cmp(&a.meta.updated_at).then_with(|| a.meta.id.cmp(&b.meta.id)));
    v
}

/// Does `dir` hold a test with this id?
#[must_use]
pub fn exists(dir: &Path, id: &str) -> bool {
    valid_id(id) && path_of(dir, id).exists()
}

/// Write a test (creating the folder). With `replace` false an existing id
/// is an error.
///
/// # Errors
///
/// A bad id, an existing test, I/O.
pub fn write(dir: &Path, meta: &Meta, source: &str, replace: bool) -> Result<PathBuf, String> {
    if !valid_id(&meta.id) {
        return Err("not a saved test id".into());
    }
    if let Ok(m) = std::fs::symlink_metadata(dir) {
        if m.file_type().is_symlink() {
            return Err(format!("{} is a symlink: Astral does not write there", dir.display()));
        }
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let path = path_of(dir, &meta.id);
    if !replace && path.exists() {
        return Err(format!("a saved test {} already exists: pass replace: true to overwrite it, or choose another name", meta.id));
    }
    crate::testrun::write_private(&path, render(meta, source).as_bytes()).map_err(|e| format!("could not save {}: {e}", path.display()))?;
    Ok(path)
}

/// Record (or withdraw) a person's approval of a test's `readOnly` claim, the
/// only way `readOnlyApproved` gets set. It is host code for the app's own
/// UI behind a native dialog: no MCP tool or script function reaches it
/// (`test_save` always writes `false`). Approving needs `readOnly: true`.
///
/// # Errors
///
/// A bad id, no such test, approving a test that does not claim `readOnly`, I/O.
pub fn set_read_only_approval(dir: &Path, id: &str, approved: bool) -> Result<SavedTest, String> {
    set_read_only_approval_if(dir, id, approved, None)
}

/// [`set_read_only_approval`] that, given `only_if_hash`, stamps the header only
/// when the file as read now still has that [`crate::approvals::content_hash`]
/// (the content a person approved), so a test swapped in between is not stamped.
///
/// # Errors
///
/// As [`set_read_only_approval`]; the file no longer has the hash.
pub fn set_read_only_approval_if(dir: &Path, id: &str, approved: bool, only_if_hash: Option<&str>) -> Result<SavedTest, String> {
    let mut t = read(dir, id)?;
    if let Some(h) = only_if_hash {
        if crate::approvals::content_hash(&t) != h {
            return Err(format!("the test {id} changed after it was approved: the header was not stamped. Review it again and approve the new version"));
        }
    }
    if approved && !t.meta.read_only {
        return Err(format!("{id} does not declare readOnly: only a test that changes nothing on the server can be approved"));
    }
    if t.meta.read_only_approved == approved {
        return Ok(t);
    }
    t.meta.read_only_approved = approved;
    write(dir, &t.meta, &t.source, true)?;
    Ok(t)
}

/// Delete a test.
///
/// # Errors
///
/// A bad id, no such test, I/O.
pub fn delete(dir: &Path, id: &str) -> Result<(), String> {
    let t = read(dir, id)?;
    std::fs::remove_file(&t.path).map_err(|e| format!("could not delete {}: {e}", t.path.display()))
}

/// Delete the expired temporary tests of `dir`. Returns their ids.
#[allow(clippy::must_use_candidate)] // pruning is the point
pub fn prune_expired(dir: &Path, now: i64) -> Vec<String> {
    let mut gone = Vec::new();
    for t in list(dir) {
        if t.meta.expires_at.is_some_and(|e| e <= now) && std::fs::remove_file(&t.path).is_ok() {
            gone.push(t.meta.id);
        }
    }
    gone
}

/// `now + days` (clamped to 1..=[`MAX_TTL_DAYS`]), in ms.
#[must_use]
pub fn expiry(now: i64, days: Option<u64>) -> i64 {
    let d = days.unwrap_or(DEFAULT_TTL_DAYS).clamp(1, MAX_TTL_DAYS);
    now + i64::try_from(d).unwrap_or(7) * DAY_MS
}

/// A free id for `name` in every folder of `dirs`: the slug, then `-2`, `-3`…
#[must_use]
pub fn free_id(name: &str, dirs: &[&Path]) -> String {
    let base = crate::testrun::slug(name);
    for n in 1..1000 {
        let id = if n == 1 { base.clone() } else { format!("{base}-{n}") };
        if !dirs.iter().any(|d| exists(d, &id)) {
            return id;
        }
    }
    base
}

/// Credential names the source references as string literals
/// (`credential: 'x'`, `astral.credential("x")`), in order, deduplicated.
#[must_use]
pub fn credential_refs(source: &str) -> Vec<String> {
    static RE: std::sync::OnceLock<Option<regex::Regex>> = std::sync::OnceLock::new();
    let Some(re) = RE.get_or_init(|| regex::Regex::new(r#"credential\s*(?::|\()\s*(?:'([^'\n]{1,80})'|"([^"\n]{1,80})"|`([^`\n$]{1,80})`)"#).ok()).as_ref() else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    for c in re.captures_iter(source) {
        if let Some(m) = c.get(1).or_else(|| c.get(2)).or_else(|| c.get(3)) {
            let s = m.as_str().to_owned();
            if !out.contains(&s) {
                out.push(s);
            }
        }
    }
    out
}

/// Does the source record its own test run (`astral.test(…)`)? If not, a
/// run wraps the whole source in one.
#[must_use]
pub fn uses_test(source: &str) -> bool {
    source.contains("astral.test(")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(id: &str) -> Meta {
        Meta {
            version: 1,
            id: id.into(),
            name: "Login */ demo".into(),
            ticket: Some("Perseusoft/astral#31".into()),
            env: Some("local".into()),
            base_url: None,
            credentials: vec!["devlab.demo".into()],
            record: RecordMode::Actions,
            author: Author::Agent,
            client: Some("claude-code".into()),
            created_at: 1000,
            updated_at: 1000,
            temporary: false,
            expires_at: None,
            project_root: None,
            read_only: false,
            read_only_approved: false,
            viewports: vec![],
            layout_check: false,
        }
    }

    #[test]
    fn read_only_counts_only_when_a_person_stands_behind_it() {
        let mut m = meta("a");
        assert!(!m.runs_on_protected(), "not readOnly");
        m.read_only = true;
        assert!(!m.runs_on_protected(), "an agent's self-attested readOnly does not count");
        m.read_only_approved = true;
        assert!(m.runs_on_protected(), "approved by a person");
        m.read_only_approved = false;
        m.author = Author::Human;
        assert!(m.runs_on_protected(), "a human-authored save");
        m.read_only = false;
        assert!(!m.runs_on_protected(), "approval without the flag is nothing");
        // The approval survives the header round trip and is absent when false.
        let mut a = meta("b");
        a.read_only = true;
        a.read_only_approved = true;
        let text = render(&a, "1");
        assert!(text.contains("\"readOnlyApproved\":true"), "{text}");
        assert_eq!(parse_file(&text).unwrap().0, a);
        assert!(!render(&meta("c"), "1").contains("readOnlyApproved"));
    }

    #[test]
    fn the_approval_round_trips_through_the_file_and_needs_a_read_only_claim() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().join("tests");
        write(&d, &meta("plain"), "1", false).unwrap();
        let mut m = meta("claim");
        m.read_only = true;
        write(&d, &m, "return 1", false).unwrap();
        assert!(set_read_only_approval(&d, "plain", true).unwrap_err().contains("does not declare readOnly"));
        assert!(!read(&d, "plain").unwrap().meta.read_only_approved);

        let t = set_read_only_approval(&d, "claim", true).unwrap();
        let b = t.brief(t.meta.runs_on_protected(), t.meta.read_only_approved);
        assert!(t.meta.read_only_approved && b.read_only && b.read_only_declared && b.read_only_approved);
        let on_disk = read(&d, "claim").unwrap();
        assert!(on_disk.meta.runs_on_protected() && on_disk.source.trim() == "return 1");
        assert_eq!(on_disk.meta.updated_at, 1000, "approving is not an edit");

        let t = set_read_only_approval(&d, "claim", false).unwrap();
        let b = t.brief(t.meta.runs_on_protected(), t.meta.read_only_approved);
        assert!(!b.read_only && b.read_only_declared);
        assert!(!read(&d, "claim").unwrap().meta.runs_on_protected());
        // Saving again (an agent's replace) clears it.
        set_read_only_approval(&d, "claim", true).unwrap();
        write(&d, &m, "return 2", true).unwrap();
        assert!(!read(&d, "claim").unwrap().meta.read_only_approved);
        assert!(set_read_only_approval(&d, "../x", true).is_err());
    }

    #[test]
    fn no_mcp_or_script_code_can_set_the_approval() {
        // The MCP side (tools, the script host functions, saved-test execution) never
        // names the approval function and only ever writes `read_only_approved: false`.
        for (file, src) in [
            ("tools.rs", include_str!("tools.rs")),
            ("script.rs", include_str!("script.rs")),
            ("sandbox.rs", include_str!("sandbox.rs")),
            ("savedexec.rs", include_str!("savedexec.rs")),
            ("testexec.rs", include_str!("testexec.rs")),
            ("server.rs", include_str!("server.rs")),
            ("policy.rs", include_str!("policy.rs")),
            ("inprocess.rs", include_str!("inprocess.rs")),
        ] {
            assert!(!src.contains("set_read_only_approval"), "{file} reaches the approval");
            assert!(!src.contains("read_only_approved: true"), "{file} writes an approval");
            assert!(!src.contains("read_only_approved = "), "{file} assigns an approval");
        }
    }

    #[test]
    fn header_round_trips_even_with_a_comment_end_in_the_name() {
        let src = "await astral.test('x', async () => {});";
        let text = render(&meta("login-demo"), src);
        assert!(text.starts_with("/* astral-test {") && text.matches("*/").count() == 1, "{text}");
        let (m, s) = parse_file(&text).unwrap();
        assert_eq!(m, meta("login-demo"));
        assert_eq!(s.trim(), src);
        assert!(parse_file("await x").unwrap_err().contains("must start with"));
        assert!(parse_file("/* astral-test {nope} */").is_err());
    }

    #[test]
    fn store_list_read_replace_delete_and_expiry() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().join("tests");
        let p = write(&d, &meta("login-demo"), "1", false).unwrap();
        assert!(p.ends_with("login-demo.astral.js"));
        assert!(write(&d, &meta("login-demo"), "2", false).unwrap_err().contains("already exists"));
        write(&d, &meta("login-demo"), "2", true).unwrap();
        assert_eq!(read(&d, "login-demo").unwrap().source.trim(), "2");
        assert!(read(&d, "../etc").is_err() && read(&d, "nope").is_err());
        assert_eq!(free_id("Login demo", &[&d]), "login-demo-2");
        let mut tmp = meta("old");
        tmp.temporary = true;
        tmp.expires_at = Some(5000);
        write(&d, &tmp, "3", false).unwrap();
        let mut fresh = meta("fresh");
        fresh.expires_at = Some(expiry(4000, None));
        write(&d, &fresh, "4", false).unwrap();
        assert_eq!(list(&d).len(), 3);
        assert_eq!(prune_expired(&d, 6000), ["old"]);
        assert_eq!(list(&d).iter().map(|t| t.meta.id.as_str()).collect::<Vec<_>>(), ["fresh", "login-demo"]);
        delete(&d, "fresh").unwrap();
        assert_eq!(list(&d).len(), 1);
        assert_eq!(expiry(0, Some(1000)), 90 * DAY_MS);
        assert!(list(&d)[0].brief(false, false).line().contains("Perseusoft/astral#31"));
    }

    #[test]
    fn credential_references_are_found() {
        let src = r#"await astral.fill({locator: {name: 'Correo'}, credential: 'devlab.demo', field: 'username'});
            await astral.type({ref: 'e2', credential : "devlab.demo", field: 'password'});
            const c = astral.credential(`admin`);"#;
        assert_eq!(credential_refs(src), ["devlab.demo", "admin"]);
        assert!(uses_test("return await astral.test('a', async () => {})") && !uses_test("await astral.click({})"));
        assert!(valid_id("login-2") && !valid_id("Login") && !valid_id("-x") && !valid_id("a/b"));
    }
}
