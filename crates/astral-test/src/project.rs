//! The project a run is about: found from a path, its config, its saved
//! tests, which of them to run, against which env, and whether their
//! credentials can be resolved here.
//!
//! Everything is read through `astral_mcp::project` / `astral_mcp::saved`,
//! with the same rules as the app (a real `.astral/` folder, plain-text
//! secrets refused, `env` references only to `ASTRAL_TEST_*`).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use astral_mcp::project::{self, EnvConfig, ProjectConfig, SecretRef};
use astral_mcp::saved::{self, SavedTest};

use crate::contract::{self, Collection};
use crate::Fatal;

/// A project with saved tests.
#[derive(Debug, Clone)]
pub struct Project {
    pub root: PathBuf,
    /// `project` of the config, else the folder name.
    pub name: String,
    pub config: ProjectConfig,
    pub collections: BTreeMap<String, Collection>,
    /// Valid tests, sorted by id (the run order).
    pub tests: Vec<TestEntry>,
    /// Files in `.astral/tests` that are not valid saved tests, with why.
    pub invalid: Vec<(PathBuf, String)>,
}

/// One saved test.
#[derive(Debug, Clone)]
pub struct TestEntry {
    pub test: SavedTest,
    pub read_only: bool,
}

impl TestEntry {
    #[must_use]
    pub fn id(&self) -> &str {
        &self.test.meta.id
    }
}

/// The nearest folder at or above `path` that holds `.astral/`.
///
/// # Errors
///
/// `path` does not exist, or no folder above it has `.astral/`.
pub fn find_root(path: &Path) -> Result<PathBuf, Fatal> {
    let start = std::fs::canonicalize(path).map_err(|e| Fatal::usage(format!("{}: {e}", path.display())))?;
    let start = if start.is_file() { start.parent().map(Path::to_path_buf).unwrap_or(start) } else { start };
    for dir in start.ancestors() {
        match project::astral_dir(dir) {
            Ok(Some(_)) => return Ok(dir.to_path_buf()),
            Ok(None) => {}
            Err(e) => return Err(Fatal::usage(e)),
        }
    }
    Err(Fatal::usage(format!("no .astral/ folder in {} or any folder above it", start.display()))
        .with_hint("run astral-test inside a project with saved tests (<project>/.astral/tests/*.astral.js), or pass its path: astral-test run path/to/project"))
}

/// Load the project at `root`.
///
/// # Errors
///
/// An invalid `.astral/config.json` or `collections` (exit 2).
pub fn load(root: &Path) -> Result<Project, Fatal> {
    // Strict, as a CLI should be: collections must name existing tests.
    let config = project::load_config_checked(root).map_err(|e| Fatal::usage(e).with_hint("fix .astral/config.json (see docs/Astral_Tests.md)"))?.unwrap_or_default();
    let collections = config.collections.clone();
    let name = config.project.clone().unwrap_or_else(|| root.file_name().map_or_else(|| root.display().to_string(), |n| n.to_string_lossy().into_owned()));
    let (tests, invalid) = scan_tests(&saved::project_tests_dir(root));
    Ok(Project { root: root.to_path_buf(), name, config, collections, tests, invalid })
}

/// Every `*.astral.js` in `dir`: the valid ones sorted by id, and the rest
/// with the reason (never silently skipped: an agent must see a broken
/// header).
#[must_use]
pub fn scan_tests(dir: &Path) -> (Vec<TestEntry>, Vec<(PathBuf, String)>) {
    let mut ok = Vec::new();
    let mut bad = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return (ok, bad) };
    let mut names: Vec<String> = rd.filter_map(Result::ok).filter_map(|e| e.file_name().into_string().ok()).filter(|n| n.ends_with(saved::FILE_SUFFIX)).collect();
    names.sort();
    for n in names {
        let path = dir.join(&n);
        let id = n.trim_end_matches(saved::FILE_SUFFIX);
        if !saved::valid_id(id) {
            bad.push((path, format!("{n:?} is not a valid test file name: ids are lower-case letters, digits and -")));
            continue;
        }
        match saved::read(dir, id) {
            Ok(test) => {
                // The header is trusted here on purpose: in CI the repository's
                // files are the source of truth and there is no app data
                // directory for an approval store (the desktop app and its MCP
                // server bind the approval to the test's content outside the
                // project instead, see `astral_mcp::approvals`). So a change
                // to `.astral/` (a test's `readOnly`/`readOnlyApproved`/`author`,
                // or `config.json`) needs code review like any code that runs
                // against production.
                let read_only = test.meta.runs_on_protected();
                ok.push(TestEntry { test, read_only });
            }
            Err(e) => bad.push((path, e)),
        }
    }
    (ok, bad)
}

impl Project {
    /// The tests to run — `ids`, else a collection's (in its order), else
    /// all (sorted by id) — each with the env it runs on and, on a protected
    /// env, the refusal that keeps a non-`readOnly` test from running.
    ///
    /// # Errors
    ///
    /// An unknown test, collection or env, or a project without tests
    /// (exit 2).
    pub fn select(&self, ids: &[String], collection: Option<&str>, env: Option<&str>) -> Result<Vec<Selected<'_>>, Fatal> {
        if let Some(c) = collection.filter(|_| ids.is_empty()) {
            let plan = contract::collection_plan(&self.root, &self.config, c, env).map_err(|e| {
                let known = if self.collections.is_empty() { "none".to_owned() } else { self.collections.keys().cloned().collect::<Vec<_>>().join(", ") };
                Fatal::usage(format!("{e} (collections: {known})"))
            })?;
            let env_choice = plan.env.as_ref().map(|e| self.choice(e));
            let mut out = Vec::with_capacity(plan.tests.len());
            for (t, skip) in plan.tests {
                let entry = self.tests.iter().find(|x| x.id() == t.meta.id).ok_or_else(|| Fatal::usage(format!("collection {c}: test {} is not a valid saved test", t.meta.id)))?;
                out.push(Selected { entry, env: plan.env.as_ref().map(|e| e.name.clone()), env_choice: env_choice.clone(), skip, explicit: false });
            }
            return Ok(out);
        }
        let known = || self.tests.iter().map(TestEntry::id).collect::<Vec<_>>().join(", ");
        let picked: Vec<&TestEntry> = if ids.is_empty() {
            if self.tests.is_empty() {
                return Err(Fatal::usage(format!("no saved tests in {}", saved::project_tests_dir(&self.root).display())).with_hint("save one from Astral (test_save) first"));
            }
            self.tests.iter().collect()
        } else {
            let mut out: Vec<&TestEntry> = Vec::with_capacity(ids.len());
            for id in ids {
                let t = self.tests.iter().find(|t| t.id() == id).ok_or_else(|| {
                    let why = self.invalid.iter().find(|(p, _)| p.file_name().is_some_and(|n| n.to_string_lossy() == format!("{id}{}", saved::FILE_SUFFIX))).map(|(_, e)| e.clone());
                    match why {
                        Some(e) => Fatal::usage(format!("test {id} is not a valid saved test: {e}")),
                        None => Fatal::usage(format!("no saved test {id} (tests: {})", known())),
                    }
                })?;
                if !out.iter().any(|x| x.id() == id) {
                    out.push(t);
                }
            }
            out
        };
        Ok(picked
            .into_iter()
            .map(|entry| {
                let e = self.env_config_for(env, entry);
                let skip = contract::may_run(&self.config, e.as_ref(), entry.id(), entry.read_only, astral_mcp::approvals::ReadOnlyTrust::Header.claim(&entry.test)).err();
                Selected { entry, env: env.map(str::to_owned), env_choice: e.as_ref().map(|e| self.choice(e)), skip, explicit: !ids.is_empty() }
            })
            .collect())
    }

    fn choice(&self, e: &EnvConfig) -> EnvChoice {
        EnvChoice { name: e.name.clone(), base_url: e.base_url.to_string(), protected: contract::is_protected(&self.config, e) }
    }

    /// The env `--env` names (checked), for `run_start`.
    ///
    /// # Errors
    ///
    /// An env that is neither in the config nor an http(s) URL (exit 2).
    pub fn check_env(&self, env: Option<&str>) -> Result<Option<EnvChoice>, Fatal> {
        match env.and_then(env_from_url) {
            Some(u) => Ok(Some(self.choice(&u))),
            None => Ok(self.config.env(env).map_err(Fatal::usage)?.map(|p| self.choice(p))),
        }
    }

    /// The env a test runs against, as `savedexec` picks it: `--env`, else
    /// the test's own, else its base URL, else the config's default.
    #[must_use]
    pub fn env_config_for(&self, asked: Option<&str>, t: &TestEntry) -> Option<EnvConfig> {
        let m = &t.test.meta;
        if let Some(e) = asked.or(m.env.as_deref()) {
            return env_from_url(e).or_else(|| self.config.env(Some(e)).ok().flatten().cloned());
        }
        if let Some(u) = m.base_url.as_deref().and_then(env_from_url) {
            return Some(u);
        }
        self.config.env(None).ok().flatten().cloned()
    }

    /// [`Self::env_config_for`], as reported.
    #[must_use]
    pub fn env_for(&self, asked: Option<&str>, t: &TestEntry) -> Option<EnvChoice> {
        self.env_config_for(asked, t).map(|e| self.choice(&e))
    }

    /// Every secret value the project's credentials resolve to here (env
    /// and local references), to scrub from anything the runner writes
    /// itself — whichever test is running, since a page may show any of
    /// them. Never printed.
    #[must_use]
    pub fn known_secrets(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for c in self.config.credentials.values() {
            for (_, r) in c.secret_fields() {
                let v = match r {
                    SecretRef::Env(var) => std::env::var(var).ok(),
                    SecretRef::Local(k) => project::read_local_secrets(&self.root).ok().and_then(|mut m| m.remove(k)),
                    SecretRef::Keychain(_) => None,
                };
                if let Some(v) = v.filter(|v| v.chars().count() >= astral_mcp::testrun::MIN_SCRUB_CHARS && !out.contains(v)) {
                    out.push(v);
                }
            }
        }
        out
    }

    /// Why a test's credentials may not work here: secrets in the keychain
    /// (which the runner cannot read), unset env variables, missing local
    /// keys. Names only, never values.
    #[must_use]
    pub fn credential_warnings(&self, t: &TestEntry) -> Vec<String> {
        let mut out = Vec::new();
        for name in saved::credential_refs(&t.test.source) {
            let Some(c) = self.config.credentials.get(&name) else {
                out.push(format!("credential «{name}» is used by the test but not declared in .astral/config.json"));
                continue;
            };
            for (field, r) in c.secret_fields() {
                if let Some(w) = secret_warning(&self.root, &name, &field, r) {
                    out.push(w);
                }
            }
        }
        out
    }
}

/// What is wrong with one secret reference here, if anything.
#[must_use]
pub fn secret_warning(root: &Path, credential: &str, field: &str, r: &SecretRef) -> Option<String> {
    match r {
        SecretRef::Keychain(id) => Some(format!(
            "credential «{credential}».{field} is in the OS keychain ({{\"keychain\": \"{id}\"}}), which astral-test cannot read: for CI use {{\"env\": \"{}\"}} (set it as a CI secret) or {{\"local\": \"{id}\"}} in .astral/secrets.local.json",
            suggested_env(credential, field)
        )),
        SecretRef::Env(var) => std::env::var(var).ok().is_none_or(|v| v.is_empty()).then(|| format!("credential «{credential}».{field} needs the environment variable {var}, which is not set")),
        SecretRef::Local(key) => match project::read_local_secrets(root) {
            Ok(m) if m.contains_key(key) => None,
            Ok(_) => Some(format!("credential «{credential}».{field}: {} has no key {key:?}", project::SECRETS_LOCAL_REL)),
            Err(e) => Some(format!("credential «{credential}».{field}: {e}")),
        },
    }
}

/// `ASTRAL_TEST_<CREDENTIAL>_<FIELD>`, upper-cased, non-alphanumerics as `_`.
#[must_use]
pub fn suggested_env(credential: &str, field: &str) -> String {
    let up: String = format!("{credential}_{field}").chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect();
    format!("{}{up}", project::ENV_PREFIX)
}

/// An env made of a bare http(s) URL (as `savedexec` makes one).
fn env_from_url(s: &str) -> Option<EnvConfig> {
    let u = url::Url::parse(s).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some() && u.username().is_empty() && u.password().is_none())?;
    Some(EnvConfig { name: "url".into(), base_url: u, protected: false })
}

/// A test picked to run.
#[derive(Debug, Clone)]
pub struct Selected<'a> {
    pub entry: &'a TestEntry,
    /// The env name (or URL) to replay it on; `None`: the test's own.
    pub env: Option<String>,
    pub env_choice: Option<EnvChoice>,
    /// Why it may not run here (protected env, not `readOnly`).
    pub skip: Option<String>,
    /// Named with `--test` (a refusal is then an error, not a skip).
    pub explicit: bool,
}

/// The env a test (or the run) uses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvChoice {
    pub name: String,
    pub base_url: String,
    pub protected: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(id: &str, extra: &str) -> String {
        format!("/* astral-test {{\"version\":1,\"id\":\"{id}\",\"name\":\"{id} test\",\"createdAt\":1{extra}}} */\nreturn await astral.test('{id}', async () => {{}});\n")
    }

    fn project_dir() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join(".astral");
        std::fs::create_dir_all(a.join("tests")).unwrap();
        std::fs::write(
            a.join("config.json"),
            r#"{"project":"Lab","envs":{"local":{"baseUrl":"http://127.0.0.1:4555"},"prod":{"baseUrl":"https://lab.test","protected":true}},"defaultEnv":"local",
               "credentials":{"demo":{"username":"u@x.test","password":{"keychain":"demo.pw"}},"ci":{"password":{"env":"ASTRAL_TEST_UNSET_FOR_TESTS_XYZ"}}},
               "collections":{"smoke":{"name":"Smoke","tests":["b-home","a-login"]}}}"#,
        )
        .unwrap();
        std::fs::write(a.join("tests/a-login.astral.js"), header("a-login", "") + "// astral.fill({credential: 'demo'})").unwrap();
        std::fs::write(a.join("tests/b-home.astral.js"), header("b-home", ",\"readOnly\":true,\"readOnlyApproved\":true")).unwrap();
        std::fs::write(a.join("tests/c-bad.astral.js"), "no header").unwrap();
        d
    }

    #[test]
    fn root_is_found_from_inside_and_reported_when_missing() {
        let d = project_dir();
        std::fs::create_dir_all(d.path().join("src/deep")).unwrap();
        assert_eq!(find_root(&d.path().join("src/deep")).unwrap(), std::fs::canonicalize(d.path()).unwrap());
        let e = tempfile::tempdir().unwrap();
        let f = find_root(e.path()).unwrap_err();
        assert_eq!(f.exit, crate::Exit::Usage);
        assert!(f.hint.is_some());
    }

    #[test]
    fn tests_are_sorted_invalid_ones_are_reported_and_read_only_is_read() {
        let d = project_dir();
        let p = load(d.path()).unwrap();
        assert_eq!(p.name, "Lab");
        assert_eq!(p.tests.iter().map(TestEntry::id).collect::<Vec<_>>(), ["a-login", "b-home"]);
        assert_eq!(p.invalid.len(), 1);
        assert!(p.tests[1].read_only && !p.tests[0].read_only);
    }

    #[test]
    fn selection_by_id_collection_or_all() {
        let d = project_dir();
        let p = load(d.path()).unwrap();
        let ids = |v: Vec<Selected<'_>>| v.iter().map(|s| s.entry.id().to_owned()).collect::<Vec<_>>();
        assert_eq!(ids(p.select(&[], None, None).unwrap()), ["a-login", "b-home"]);
        assert_eq!(ids(p.select(&["b-home".into()], None, None).unwrap()), ["b-home"]);
        assert_eq!(ids(p.select(&[], Some("smoke"), None).unwrap()), ["b-home", "a-login"], "a collection keeps its own order");
        assert!(p.select(&["nope".into()], None, None).unwrap_err().message.contains("a-login, b-home"));
        assert!(p.select(&["c-bad".into()], None, None).unwrap_err().message.contains("not a valid saved test"));
        assert!(p.select(&[], Some("smok"), None).unwrap_err().message.contains("smoke"));
    }

    #[test]
    fn a_read_only_flag_nobody_approved_does_not_unlock_a_protected_env() {
        let d = project_dir();
        let tests = d.path().join(".astral/tests");
        std::fs::write(tests.join("d-claim.astral.js"), header("d-claim", ",\"readOnly\":true")).unwrap();
        std::fs::write(tests.join("e-human.astral.js"), header("e-human", ",\"readOnly\":true,\"author\":\"human\"")).unwrap();
        let p = load(d.path()).unwrap();
        let sel = p.select(&["d-claim".into(), "e-human".into()], None, Some("prod")).unwrap();
        assert!(sel[0].skip.as_deref().unwrap().contains("readOnly"), "an agent's own readOnly claim is refused");
        let why = sel[0].skip.as_deref().unwrap();
        assert!(why.contains("marked readOnly") && why.contains("readOnlyApproved") && !why.contains("Tests panel"), "{why}");
        assert!(sel[1].skip.is_none(), "a human-authored readOnly test runs");
    }

    #[test]
    fn protected_envs_skip_tests_that_are_not_read_only() {
        let d = project_dir();
        let p = load(d.path()).unwrap();
        let col = p.select(&[], Some("smoke"), Some("prod")).unwrap();
        assert!(col[0].skip.is_none() && !col[0].explicit, "b-home is readOnly");
        assert!(col[1].skip.as_deref().unwrap().contains("not marked readOnly"), "the app's refusal");
        assert_eq!(col[1].env.as_deref(), Some("prod"));
        let named = p.select(&["a-login".into()], None, Some("prod")).unwrap();
        assert!(named[0].skip.is_some() && named[0].explicit);
        let url = p.select(&["a-login".into()], None, Some("https://lab.test/")).unwrap();
        assert!(url[0].skip.is_some(), "a bare URL on a protected origin is protected");
        assert!(p.select(&[], None, Some("local")).unwrap().iter().all(|s| s.skip.is_none()));
    }

    #[test]
    fn a_collection_naming_a_missing_test_is_a_config_error() {
        let d = project_dir();
        std::fs::write(d.path().join(".astral/config.json"), r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555"}},"collections":{"broken":{"name":"Broken","tests":["missing"]}}}"#).unwrap();
        assert_eq!(load(d.path()).unwrap_err().exit, crate::Exit::Usage);
    }

    #[test]
    fn envs_protection_and_credentials() {
        let d = project_dir();
        let p = load(d.path()).unwrap();
        assert_eq!(p.check_env(None).unwrap().unwrap().name, "local");
        assert!(p.check_env(Some("prod")).unwrap().unwrap().protected);
        assert_eq!(p.check_env(Some("stage")).unwrap_err().exit, crate::Exit::Usage);
        assert_eq!(p.check_env(Some("http://localhost:3000")).unwrap().unwrap().name, "url");
        let login = &p.tests[0];
        assert!(p.env_for(Some("prod"), login).unwrap().protected);
        assert_eq!(p.env_for(None, login).unwrap().name, "local");
        let w = p.credential_warnings(login);
        assert_eq!(w.len(), 1);
        assert!(w[0].contains("keychain") && w[0].contains("ASTRAL_TEST_DEMO_PASSWORD"), "{w:?}");
        assert!(secret_warning(d.path(), "ci", "password", &SecretRef::Env("ASTRAL_TEST_UNSET_FOR_TESTS_XYZ".into())).unwrap().contains("not set"));
        assert_eq!(suggested_env("devlab.demo", "password"), "ASTRAL_TEST_DEVLAB_DEMO_PASSWORD");
    }
}
