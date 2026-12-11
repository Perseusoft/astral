//! Projects for saved tests (#32): which folders Astral may read, their
//! `.astral/config.json`, and how a credential's secrets are found.
//!
//! A *project* is a folder the user trusts for this purpose: one the user
//! added in Astral (persisted in `<data_dir>/astral/projects.json`), or an
//! MCP root the connected client advertised (`roots/list`) that contains a
//! `.astral/` folder or a git repository. Nothing outside a project's
//! `.astral/` folder (and its `.gitignore` files, for the check below) is
//! ever read, and `.astral` must be a real folder, never a symlink.
//!
//! ## `.astral/config.json`
//!
//! ```json
//! { "project": "devlab",
//!   "envs": { "local": { "baseUrl": "http://127.0.0.1:4555" },
//!             "prod":  { "baseUrl": "https://devlab.test", "protected": true } },
//!   "defaultEnv": "local",
//!   "collections": { "smoke": { "name": "Smoke", "tests": ["login-demo", "home-loads"] } },
//!   "credentials": {
//!     "devlab.demo": { "username": "demo@devlab.test",
//!                      "password": { "local": "devlab.demo.password" },
//!                      "otpSecret": { "keychain": "devlab.demo.otp" },
//!                      "fields": { "company": "ACME", "pin": { "env": "ASTRAL_TEST_DEVLAB_PIN" } } } } }
//! ```
//!
//! A secret is a [`SecretRef`], never a string: a plain-text password,
//! `otpSecret` or secret-named field is rejected with an error that says
//! where to put it instead. Where each kind of reference is read:
//!
//! * `{ "keychain": "<id>" }` — the OS keychain, scope [`KEYCHAIN_SCOPE`],
//!   key [`keychain_key`] (the id, namespaced by the project folder). Only
//!   the Astral UI writes it, together with the origins of the project's
//!   envs at that moment ([`KeychainEntry`]): the value is never typed on any
//!   other origin, even if `config.json` is edited later.
//! * `{ "env": "ASTRAL_TEST_…" }` — an environment variable of the Astral
//!   process. Only names starting with [`ENV_PREFIX`]: a config cannot point
//!   at the user's cloud keys.
//! * `{ "local": "<key>" }` — `.astral/secrets.local.json` (`{"<key>": "<value>"}`),
//!   for development only. Astral refuses to create it unless git ignores it
//!   ([`secrets_local_ignored`]) and warns when an existing one is not.
//!
//! ## Collections and protected envs (#36)
//!
//! `collections` groups saved tests (ids of `.astral/tests/`) to run in
//! order; an id that names no saved test is an error ([`check_collections`]).
//!
//! ## Viewports and layout (#39)
//!
//! A collection may list `viewports` (presets `mobile`, `tablet`, `desktop`
//! or `{width, height, dpr?, touch?, userAgent?, name?}`) and `layoutCheck:
//! true`; so may a test, in its header or in `tests.<id>` here. `layout`
//! holds the project's `ignore` selectors and `thresholds`
//! (`crate::layout`).
//! An env with `"protected": true` (e.g. production) only runs tests whose
//! header says `"readOnly": true` **and** a person stands behind it. In the
//! app and its MCP server that is an entry in the approval store outside the
//! project, bound to the test's content (`crate::approvals`): the header's
//! `readOnlyApproved` and `author: "human"` unlock nothing there. The headless
//! `astral-test` trusts the header instead (the repository is the source of
//! truth in CI, so changes to `.astral/` need code review). The UI asks for
//! confirmation and blocks the others ([`check_protected`]).
//!
//! Secret values are resolved here, in Rust, typed natively into the page
//! (`testexec.rs`) and never handed to the script, the agent, the audit log,
//! progress messages or reports.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use url::Url;

/// The folder inside a project that holds everything Astral reads there.
pub const ASTRAL_DIR: &str = ".astral";
pub const CONFIG_FILE: &str = "config.json";
pub const SECRETS_LOCAL_FILE: &str = "secrets.local.json";
/// `.astral/secrets.local.json`, relative to the project root.
pub const SECRETS_LOCAL_REL: &str = ".astral/secrets.local.json";
/// The `identity-broker::SecretStore` scope of keychain secrets.
pub const KEYCHAIN_SCOPE: &str = "astral-test";
/// Environment variables a `{ "env": … }` reference may name start with this.
pub const ENV_PREFIX: &str = "ASTRAL_TEST_";
/// Largest `config.json` / `secrets.local.json` read.
const MAX_FILE_BYTES: u64 = 256 * 1024;

const PLAIN_TEXT_HELP: &str = "secrets never go in config.json as text. Use {\"keychain\": \"<id>\"} (set the value in Astral → Tests → Credentials), {\"env\": \"ASTRAL_TEST_<NAME>\"} or {\"local\": \"<key>\"} (.astral/secrets.local.json, which must be gitignored)";

// ── Secret references ───────────────────────────────────────────────────────

/// Where a secret lives. On the wire exactly one of
/// `{"keychain": id}` | `{"env": "ASTRAL_TEST_…"}` | `{"local": key}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretRef {
    Keychain(String),
    Env(String),
    Local(String),
}

impl SecretRef {
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Keychain(_) => "keychain",
            Self::Env(_) => "env",
            Self::Local(_) => "local",
        }
    }

    #[must_use]
    pub fn reference(&self) -> &str {
        match self {
            Self::Keychain(s) | Self::Env(s) | Self::Local(s) => s,
        }
    }

    fn parse(v: &Value, at: &str) -> Result<Self, String> {
        let Value::Object(o) = v else {
            return Err(format!("{at} must be {{\"keychain\": …}}, {{\"env\": …}} or {{\"local\": …}}"));
        };
        if o.len() != 1 {
            return Err(format!("{at} must have exactly one of keychain, env, local"));
        }
        let (k, val) = o.iter().next().ok_or_else(|| format!("{at} is empty"))?;
        if !matches!(k.as_str(), "keychain" | "env" | "local") {
            return Err(format!("{at}: unknown secret source {k:?} (use keychain, env or local)"));
        }
        let s = val.as_str().ok_or_else(|| format!("{at}.{k} must be a string"))?;
        if !valid_ref(s) {
            return Err(format!("{at}.{k} must be 1-128 characters of letters, digits, . _ : -"));
        }
        match k.as_str() {
            "keychain" => Ok(Self::Keychain(s.to_owned())),
            "env" => {
                if !s.starts_with(ENV_PREFIX) || s.len() == ENV_PREFIX.len() || !s.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_') {
                    return Err(format!("{at}.env must be an upper-case variable name starting with {ENV_PREFIX} (e.g. {ENV_PREFIX}DEVLAB_PASSWORD), so a config cannot read other variables"));
                }
                Ok(Self::Env(s.to_owned()))
            }
            "local" => Ok(Self::Local(s.to_owned())),
            other => Err(format!("{at}: unknown secret source {other:?} (use keychain, env or local)")),
        }
    }
}

fn valid_ref(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// A credential name or env name: 1-64 of letters, digits, `.`, `_`, `-`.
#[must_use]
pub fn valid_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// A variable name the run itself provides (`{{baseUrl}}`, `{{env}}`, `{{$uuid}}`…):
/// a config or a run cannot define it, so a variable can never replace the
/// base URL a request is sent to.
#[must_use]
pub fn reserved_var_name(s: &str) -> bool {
    matches!(s, "baseUrl" | "env") || s.starts_with('$')
}

// ── config.json ─────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EnvConfig {
    pub name: String,
    pub base_url: Url,
    /// `envs.<name>.protected`: only `readOnly` tests may run here.
    pub protected: bool,
}

impl EnvConfig {
    /// `scheme://host[:port]` of the base URL.
    #[must_use]
    pub fn origin(&self) -> String {
        origin_of(&self.base_url)
    }

    /// `baseUrl` + `path` (one slash between them). An absolute http(s) URL
    /// is returned as is.
    #[must_use]
    pub fn url(&self, path: &str) -> String {
        if path.starts_with("http://") || path.starts_with("https://") {
            return path.to_owned();
        }
        let base = self.base_url.as_str().trim_end_matches('/');
        if path.is_empty() {
            return format!("{base}/");
        }
        format!("{base}/{}", path.trim_start_matches('/'))
    }
}

/// A `fields` value: plain text, or a secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FieldValue {
    Plain(String),
    Secret(SecretRef),
}

/// A `vars` value (#173): plain text, or a secret reference.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VarValue {
    Plain(String),
    Secret(SecretRef),
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Credential {
    pub name: String,
    pub username: Option<String>,
    pub password: Option<SecretRef>,
    pub otp_secret: Option<SecretRef>,
    pub fields: BTreeMap<String, FieldValue>,
}

/// What `astral.fill({credential, field})` types for a field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FieldSource<'a> {
    /// Not a secret (`username`, a plain field): typed and shown as is.
    Plain(&'a str),
    /// A secret: resolved natively, masked everywhere.
    Secret(&'a SecretRef),
    /// `field: "otp"`: the current TOTP code computed from `otpSecret`.
    Otp(&'a SecretRef),
}

impl FieldSource<'_> {
    #[must_use]
    pub fn is_secret(&self) -> bool {
        !matches!(self, Self::Plain(_))
    }
}

impl Credential {
    /// The source of `field` (`username`, `password`, `otp`, or a `fields` key).
    ///
    /// # Errors
    ///
    /// A message naming the fields this credential has.
    pub fn field(&self, field: &str) -> Result<FieldSource<'_>, String> {
        let missing = || format!("credential «{}» has no {field}: it has {}", self.name, self.field_names().join(", "));
        match field {
            "username" => self.username.as_deref().map(FieldSource::Plain).ok_or_else(missing),
            "password" => self.password.as_ref().map(FieldSource::Secret).ok_or_else(missing),
            "otp" => self.otp_secret.as_ref().map(FieldSource::Otp).ok_or_else(missing),
            "otpSecret" => Err("the OTP seed is never typed: use field: 'otp' for the current one-time code".into()),
            other => match self.fields.get(other) {
                Some(FieldValue::Plain(s)) => Ok(FieldSource::Plain(s)),
                Some(FieldValue::Secret(r)) => Ok(FieldSource::Secret(r)),
                None => Err(missing()),
            },
        }
    }

    /// Every field `astral.fill` accepts for this credential.
    #[must_use]
    pub fn field_names(&self) -> Vec<String> {
        let mut v = Vec::new();
        if self.username.is_some() {
            v.push("username".to_owned());
        }
        if self.password.is_some() {
            v.push("password".to_owned());
        }
        if self.otp_secret.is_some() {
            v.push("otp".to_owned());
        }
        v.extend(self.fields.keys().cloned());
        v
    }

    /// The fields that hold a secret reference, as `(field, ref)`; the OTP
    /// seed is `otpSecret` here (what the UI sets).
    #[must_use]
    pub fn secret_fields(&self) -> Vec<(String, &SecretRef)> {
        let mut v = Vec::new();
        if let Some(r) = &self.password {
            v.push(("password".to_owned(), r));
        }
        if let Some(r) = &self.otp_secret {
            v.push(("otpSecret".to_owned(), r));
        }
        for (k, f) in &self.fields {
            if let FieldValue::Secret(r) = f {
                v.push((k.clone(), r));
            }
        }
        v
    }

    /// The secret reference of a settable field (`password`, `otpSecret`, a
    /// secret `fields` key).
    ///
    /// # Errors
    ///
    /// When the field is not a secret of this credential.
    pub fn secret_ref(&self, field: &str) -> Result<&SecretRef, String> {
        self.secret_fields()
            .into_iter()
            .find(|(f, _)| f == field)
            .map(|(_, r)| r)
            .ok_or_else(|| format!("credential «{}» has no secret field {field:?}", self.name))
    }
}

/// `collections.<id>`: saved tests run in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    /// Saved test ids, in run order.
    pub tests: Vec<String>,
    /// Run every test at each of these (over the tests' own); empty: the
    /// tests' own viewports, else one run at the engine's size.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub viewports: Vec<crate::layout::Viewport>,
    /// Check the layout after each test, at each viewport.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub layout_check: bool,
}

/// `tests.<id>`: per-test settings kept in the config instead of the
/// test's header.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestSettings {
    pub viewports: Vec<crate::layout::Viewport>,
    pub layout_check: bool,
}

/// `services.<port>` in `.astral/config.json`: what Astral knows about a local
/// service of this project.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ServiceConfig {
    /// The path the HTTP check requests instead of `/` (`"/healthz"`).
    pub health: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ProjectConfig {
    pub project: Option<String>,
    pub envs: BTreeMap<String, EnvConfig>,
    pub default_env: Option<String>,
    pub credentials: BTreeMap<String, Credential>,
    /// `vars`: project-level variables of saved requests (#173).
    pub vars: BTreeMap<String, VarValue>,
    /// `envs.<name>.vars`: per-env variables, by env name (only envs that declare some).
    pub env_vars: BTreeMap<String, BTreeMap<String, VarValue>>,
    /// `collections`, by id.
    pub collections: BTreeMap<String, Collection>,
    /// `tests.<id>`: viewports and layout check per saved test.
    pub tests: BTreeMap<String, TestSettings>,
    /// `layout`: ignore selectors and thresholds of every layout check.
    pub layout: crate::layout::LayoutConfig,
    /// `services.<port>`: per-port settings of the local services list (#172).
    pub services: BTreeMap<u16, ServiceConfig>,
    /// Things worth telling the user that do not stop the config from loading.
    pub warnings: Vec<String>,
}

impl ProjectConfig {
    /// `name`, else `defaultEnv`, else the only (or alphabetically first) env.
    ///
    /// # Errors
    ///
    /// An unknown env name, listing the known ones.
    pub fn env(&self, name: Option<&str>) -> Result<Option<&EnvConfig>, String> {
        match name.or(self.default_env.as_deref()) {
            Some(n) => self.envs.get(n).map(Some).ok_or_else(|| format!("no env {n:?} in .astral/config.json (envs: {})", self.envs.keys().cloned().collect::<Vec<_>>().join(", "))),
            None => Ok(self.envs.values().next()),
        }
    }

    /// A collection by id.
    ///
    /// # Errors
    ///
    /// An unknown id, listing the known ones.
    pub fn collection(&self, id: &str) -> Result<&Collection, String> {
        self.collections.get(id).ok_or_else(|| {
            format!(
                "no collection {id:?} in .astral/config.json (collections: {})",
                if self.collections.is_empty() { "none".to_owned() } else { self.collections.keys().cloned().collect::<Vec<_>>().join(", ") }
            )
        })
    }

    /// Is `env` protected? A protected env of this config, or any env (e.g.
    /// a bare URL) on the same *host* as one: protection follows the server,
    /// not the name. This is the loose matcher (#115 F3): the normalised host
    /// (lower case, trailing dots stripped, IDN as punycode, IPv6 without
    /// brackets), any scheme and any port, so a protected
    /// `https://app.example.com` also covers `http://app.example.com:8443`.
    /// A sibling subdomain (`staging.example.com`) is another env and is not
    /// covered. Credentials never use it: they match the exact [`origin_of`].
    #[must_use]
    pub fn is_protected(&self, env: &EnvConfig) -> bool {
        env.protected || self.envs.values().any(|e| e.protected && crate::site::same_host_url(&e.base_url, &env.base_url))
    }
}

// ── The protected-env rule ──────────────────────────────────────────────────

/// On a protected env only `readOnly` tests may run. Agents (MCP) and
/// headless runners call this and stop on the error; the UI asks the user
/// to confirm a protected env and blocks the tests this refuses.
///
/// # Errors
///
/// A clear English message naming the test and the env.
pub fn check_protected(cfg: &ProjectConfig, env: Option<&EnvConfig>, test_id: &str, read_only: bool) -> Result<(), String> {
    check_protected_claim(cfg, env, test_id, read_only, ReadOnlyClaim::Undeclared)
}

/// What a test that may not run on a protected env says about itself, so the
/// refusal can tell the truth.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadOnlyClaim {
    /// The header does not say `readOnly`.
    Undeclared,
    /// `readOnly`, and the host wants the app's approval store to vouch for it.
    NeedsAppApproval,
    /// `readOnly`, and the host (the headless runner) reads the header's
    /// `readOnlyApproved` or a human author.
    NeedsHeaderApproval,
}

/// [`check_protected`] that words the refusal by what the test declares.
///
/// # Errors
///
/// A clear English message naming the test and the env.
pub fn check_protected_claim(cfg: &ProjectConfig, env: Option<&EnvConfig>, test_id: &str, read_only: bool, claim: ReadOnlyClaim) -> Result<(), String> {
    match env {
        Some(e) if !read_only && cfg.is_protected(e) => Err(protected_refusal_claim(test_id, &e.name, claim)),
        _ => Ok(()),
    }
}

/// The message of [`check_protected`] for a test that does not declare `readOnly`.
#[must_use]
pub fn protected_refusal(test_id: &str, env: &str) -> String {
    protected_refusal_claim(test_id, env, ReadOnlyClaim::Undeclared)
}

/// The message of [`check_protected_claim`].
#[must_use]
pub fn protected_refusal_claim(test_id: &str, env: &str, claim: ReadOnlyClaim) -> String {
    match claim {
        ReadOnlyClaim::Undeclared => format!(
            "test {test_id} is not marked readOnly and env {env:?} is protected: only tests marked readOnly and approved as read-only by a person (in Astral's Tests panel) may run on a protected env. A readOnly flag an agent saved does not count. Run it on another env, or ask the user to review the test and approve it as read-only."
        ),
        ReadOnlyClaim::NeedsAppApproval => format!(
            "test {test_id} is marked readOnly but has no current approval (never approved in this Astral, or it changed since it was approved): approve it in Astral → Tests. Env {env:?} is protected."
        ),
        ReadOnlyClaim::NeedsHeaderApproval => format!(
            "test {test_id} is marked readOnly but is not approved, and env {env:?} is protected: this runner trusts the header, so it needs readOnlyApproved: true or a human author (review the change in code review)."
        ),
    }
}

/// Every collection's tests exist among `known` (the saved test ids of the
/// project's `.astral/tests/`).
///
/// # Errors
///
/// The first collection with unknown test ids, naming them.
pub fn validate_collections<S: AsRef<str>>(cfg: &ProjectConfig, known: &[S]) -> Result<(), String> {
    for c in cfg.collections.values() {
        let missing: Vec<&str> = c.tests.iter().map(String::as_str).filter(|t| !known.iter().any(|k| k.as_ref() == *t)).collect();
        if !missing.is_empty() {
            return Err(format!("collections.{}.tests: no saved test {} in .astral/tests/ (test_list lists them)", c.id, missing.join(", ")));
        }
    }
    for id in cfg.tests.keys() {
        if !known.iter().any(|k| k.as_ref() == id) {
            return Err(format!("tests.{id}: no saved test {id} in .astral/tests/ (test_list lists them)"));
        }
    }
    Ok(())
}

/// [`validate_collections`] against the project's `.astral/tests/` folder.
///
/// # Errors
///
/// As [`validate_collections`].
pub fn check_collections(cfg: &ProjectConfig, root: &Path) -> Result<(), String> {
    if cfg.collections.is_empty() && cfg.tests.is_empty() {
        return Ok(());
    }
    let known: Vec<String> = crate::saved::list(&crate::saved::project_tests_dir(root)).into_iter().map(|t| t.meta.id).collect();
    validate_collections(cfg, &known)
}

/// The project's config with its collections checked against its saved
/// tests (the strict load a headless runner wants). `None` without a config.
///
/// # Errors
///
/// As [`load_config`] and [`check_collections`].
pub fn load_config_checked(root: &Path) -> Result<Option<ProjectConfig>, String> {
    let Some(cfg) = load_config(root)? else { return Ok(None) };
    check_collections(&cfg, root).map_err(|e| format!(".astral/{CONFIG_FILE}: {e}"))?;
    Ok(Some(cfg))
}

fn is_secret_name(k: &str) -> bool {
    crate::testrun::names_a_secret(k) || k.to_lowercase().contains("key")
}

/// Parse `.astral/config.json`.
///
/// # Errors
///
/// A message naming the offending path, e.g. `credentials."devlab.demo".password
/// is plain text: …`. Plain-text secrets are always an error.
#[allow(clippy::too_many_lines)] // one validation pass, one message per mistake
pub fn parse_config(raw: &str) -> Result<ProjectConfig, String> {
    let v: Value = serde_json::from_str(raw).map_err(|e| format!("not valid JSON: {e}"))?;
    let Value::Object(top) = v else { return Err("must be a JSON object".into()) };
    let mut cfg = ProjectConfig::default();
    for k in top.keys() {
        if !matches!(k.as_str(), "project" | "envs" | "defaultEnv" | "credentials" | "vars" | "collections" | "tests" | "layout" | "services" | "$schema") {
            cfg.warnings.push(format!("unknown key {k:?} ignored"));
        }
    }
    if let Some(p) = top.get("project") {
        let s = p.as_str().ok_or("project must be a string")?;
        cfg.project = Some(s.chars().take(80).collect());
    }
    if let Some(envs) = top.get("envs") {
        let Value::Object(envs) = envs else { return Err("envs must be an object of {\"<name>\": {\"baseUrl\": …}}".into()) };
        for (name, e) in envs {
            if !valid_name(name) {
                return Err(format!("envs.{name:?}: env names are 1-64 letters, digits, . _ -"));
            }
            let base = e.get("baseUrl").and_then(Value::as_str).ok_or_else(|| format!("envs.{name}.baseUrl must be a string URL"))?;
            let url = Url::parse(base).map_err(|err| format!("envs.{name}.baseUrl is not a URL: {err}"))?;
            if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
                return Err(format!("envs.{name}.baseUrl must be an http(s) URL"));
            }
            if !url.username().is_empty() || url.password().is_some() {
                return Err(format!("envs.{name}.baseUrl must not carry a user or password: {PLAIN_TEXT_HELP}"));
            }
            let protected = match e.get("protected") {
                None | Some(Value::Null) => false,
                Some(Value::Bool(b)) => *b,
                Some(_) => return Err(format!("envs.{name}.protected must be true or false")),
            };
            if let Value::Object(o) = e {
                for k in o.keys().filter(|k| !matches!(k.as_str(), "baseUrl" | "protected" | "vars")) {
                    cfg.warnings.push(format!("envs.{name}: unknown key {k:?} ignored"));
                }
            }
            if let Some(vars) = e.get("vars") {
                let parsed = parse_vars(vars, &format!("envs.{name}.vars"), &mut cfg.warnings)?;
                if !parsed.is_empty() {
                    cfg.env_vars.insert(name.clone(), parsed);
                }
            }
            cfg.envs.insert(name.clone(), EnvConfig { name: name.clone(), base_url: url, protected });
        }
    }
    if let Some(d) = top.get("defaultEnv") {
        let d = d.as_str().ok_or("defaultEnv must be a string")?;
        if !cfg.envs.contains_key(d) {
            return Err(format!("defaultEnv {d:?} is not one of envs ({})", cfg.envs.keys().cloned().collect::<Vec<_>>().join(", ")));
        }
        cfg.default_env = Some(d.to_owned());
    }
    if let Some(creds) = top.get("credentials") {
        let Value::Object(creds) = creds else { return Err("credentials must be an object of {\"<name>\": {username, password, otpSecret, fields}}".into()) };
        for (name, c) in creds {
            let at = format!("credentials.{}", serde_json::to_string(name).unwrap_or_default());
            if !valid_name(name) {
                return Err(format!("{at}: credential names are 1-64 letters, digits, . _ -"));
            }
            let Value::Object(c) = c else { return Err(format!("{at} must be an object")) };
            let mut cred = Credential { name: name.clone(), ..Credential::default() };
            for (k, val) in c {
                let at_k = format!("{at}.{k}");
                match k.as_str() {
                    "username" => {
                        cred.username = Some(val.as_str().ok_or_else(|| format!("{at_k} must be a string"))?.to_owned());
                    }
                    "password" | "otpSecret" => {
                        if val.is_string() {
                            return Err(format!("{at_k} is plain text: {PLAIN_TEXT_HELP}"));
                        }
                        let r = SecretRef::parse(val, &at_k)?;
                        if k == "password" {
                            cred.password = Some(r);
                        } else {
                            cred.otp_secret = Some(r);
                        }
                    }
                    "fields" => {
                        let Value::Object(fields) = val else { return Err(format!("{at_k} must be an object")) };
                        for (fk, fv) in fields {
                            let at_f = format!("{at_k}.{fk}");
                            if !valid_name(fk) || matches!(fk.as_str(), "username" | "password" | "otp" | "otpSecret") {
                                return Err(format!("{at_f}: field names are 1-64 letters, digits, . _ - (and not username/password/otp/otpSecret)"));
                            }
                            let f = match fv {
                                Value::String(_) if is_secret_name(fk) => return Err(format!("{at_f} looks like a secret and is plain text: {PLAIN_TEXT_HELP}")),
                                Value::String(s) => FieldValue::Plain(s.clone()),
                                other => FieldValue::Secret(SecretRef::parse(other, &at_f)?),
                            };
                            cred.fields.insert(fk.clone(), f);
                        }
                    }
                    other => {
                        // An unknown key could be a misspelt secret ("pass": "…").
                        return Err(format!("{at}: unknown key {other:?} (a credential has username, password, otpSecret and fields)"));
                    }
                }
            }
            cfg.credentials.insert(name.clone(), cred);
        }
    }
    if let Some(vars) = top.get("vars") {
        cfg.vars = parse_vars(vars, "vars", &mut cfg.warnings)?;
    }
    if let Some(cols) = top.get("collections") {
        cfg.collections = parse_collections(cols, &mut cfg.warnings)?;
    }
    if let Some(t) = top.get("tests") {
        cfg.tests = parse_test_settings(t, &mut cfg.warnings)?;
    }
    if let Some(sv) = top.get("services") {
        cfg.services = parse_services(sv, &mut cfg.warnings);
    }
    if let Some(l) = top.get("layout") {
        cfg.layout = crate::layout::parse_layout_config(l, &mut cfg.warnings)?;
    }
    Ok(cfg)
}

/// `vars` / `envs.<n>.vars`: `{ "<name>": "text" | {"keychain"|"env"|"local": …} }`.
/// Same rule as credential fields: a secret-looking name with a plain-text
/// value is an error (the message never carries the value).
///
/// `baseUrl` and `env` are built-ins ([`reserved_var_name`]): on read they are
/// ignored with a warning (an existing config keeps loading); writes refuse them.
fn parse_vars(v: &Value, at: &str, warnings: &mut Vec<String>) -> Result<BTreeMap<String, VarValue>, String> {
    let Value::Object(map) = v else { return Err(format!("{at} must be an object of {{\"<name>\": \"text\" | {{\"keychain\": …}}}}")) };
    let mut out = BTreeMap::new();
    for (name, val) in map {
        let at_v = format!("{at}.{name}");
        if !valid_name(name) || name.starts_with('$') {
            return Err(format!("{at_v}: variable names are 1-64 letters, digits, . _ -"));
        }
        if reserved_var_name(name) {
            warnings.push(format!("{at_v}: {name} is a built-in variable and cannot be redefined; ignored"));
            continue;
        }
        let parsed = match val {
            Value::String(_) if is_secret_name(name) || crate::redact::is_sensitive_body_key(name) => {
                return Err(format!("{at_v} looks like a secret and is plain text: {PLAIN_TEXT_HELP}"));
            }
            Value::String(s) => VarValue::Plain(s.clone()),
            Value::Number(n) => VarValue::Plain(n.to_string()),
            Value::Bool(b) => VarValue::Plain(b.to_string()),
            other => VarValue::Secret(SecretRef::parse(other, &at_v)?),
        };
        out.insert(name.clone(), parsed);
    }
    Ok(out)
}

/// `services`: `{ "<port>": { "health": "/healthz" } }`. A bad entry is
/// dropped with a warning: a typo here must not stop saved tests from loading.
fn parse_services(v: &Value, warnings: &mut Vec<String>) -> BTreeMap<u16, ServiceConfig> {
    let mut out = BTreeMap::new();
    let Value::Object(map) = v else {
        warnings.push("services must be an object of {\"<port>\": {\"health\": \"/path\"}}; ignored".into());
        return out;
    };
    for (key, entry) in map {
        let Some(port) = key.parse::<u16>().ok().filter(|p| *p > 0 && key.bytes().all(|b| b.is_ascii_digit())) else {
            warnings.push(format!("services.{key:?}: keys are port numbers (1-65535); ignored"));
            continue;
        };
        let Value::Object(o) = entry else {
            warnings.push(format!("services.{key} must be an object; ignored"));
            continue;
        };
        for k in o.keys().filter(|k| k.as_str() != "health") {
            warnings.push(format!("services.{key}: unknown key {k:?} ignored"));
        }
        let health = match o.get("health") {
            None | Some(Value::Null) => None,
            Some(Value::String(h)) if crate::services::valid_health_path(h) => Some(h.clone()),
            Some(_) => {
                warnings.push(format!("services.{key}.health must be a path on the service itself: it starts with a single /, has no scheme, host or spaces and is at most 200 characters; ignored"));
                None
            }
        };
        out.insert(port, ServiceConfig { health });
    }
    out
}

/// `collections`: `{ "<id>": { "name": "…", "tests": ["<test id>", …] } }`.
/// Test ids are checked for shape here and for existence by
/// [`validate_collections`].
fn parse_collections(v: &Value, warnings: &mut Vec<String>) -> Result<BTreeMap<String, Collection>, String> {
    let Value::Object(cols) = v else { return Err("collections must be an object of {\"<id>\": {\"name\": …, \"tests\": [\"<test id>\", …]}}".into()) };
    let mut out = BTreeMap::new();
    for (id, c) in cols {
        if !valid_name(id) {
            return Err(format!("collections.{id:?}: collection ids are 1-64 letters, digits, . _ -"));
        }
        let Value::Object(o) = c else { return Err(format!("collections.{id} must be an object with name and tests")) };
        let name = o.get("name").and_then(Value::as_str).map(str::trim).filter(|n| !n.is_empty()).ok_or_else(|| format!("collections.{id}.name must be a non-empty string"))?;
        let Some(Value::Array(list)) = o.get("tests") else { return Err(format!("collections.{id}.tests must be an array of saved test ids")) };
        let mut tests: Vec<String> = Vec::with_capacity(list.len());
        for (i, t) in list.iter().enumerate() {
            let t = t.as_str().filter(|t| crate::saved::valid_id(t)).ok_or_else(|| format!("collections.{id}.tests[{i}] must be a saved test id (lowercase letters, digits and dashes)"))?;
            if tests.iter().any(|x| x == t) {
                return Err(format!("collections.{id}.tests lists {t} twice"));
            }
            tests.push(t.to_owned());
        }
        for k in o.keys().filter(|k| !matches!(k.as_str(), "name" | "tests" | "viewports" | "layoutCheck")) {
            warnings.push(format!("collections.{id}: unknown key {k:?} ignored"));
        }
        let (viewports, layout_check) = viewports_and_check(o, &format!("collections.{id}"))?;
        out.insert(id.clone(), Collection { id: id.clone(), name: name.chars().take(120).collect(), tests, viewports, layout_check });
    }
    Ok(out)
}

/// `viewports` and `layoutCheck` of a collection or a `tests.<id>` entry.
fn viewports_and_check(o: &Map<String, Value>, at: &str) -> Result<(Vec<crate::layout::Viewport>, bool), String> {
    let viewports = match o.get("viewports") {
        None | Some(Value::Null) => Vec::new(),
        Some(v) => crate::layout::parse_viewports(v, &format!("{at}.viewports"))?,
    };
    let check = match o.get("layoutCheck") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err(format!("{at}.layoutCheck must be true or false")),
    };
    Ok((viewports, check))
}

/// `tests`: `{ "<test id>": { "viewports": [...], "layoutCheck": true } }`.
/// Ids are checked for shape here and for existence by
/// [`validate_collections`].
fn parse_test_settings(v: &Value, warnings: &mut Vec<String>) -> Result<BTreeMap<String, TestSettings>, String> {
    let Value::Object(map) = v else { return Err("tests must be an object of {\"<test id>\": {\"viewports\": […], \"layoutCheck\": true}}".into()) };
    let mut out = BTreeMap::new();
    for (id, t) in map {
        if !crate::saved::valid_id(id) {
            return Err(format!("tests.{id:?}: keys are saved test ids (lowercase letters, digits and dashes)"));
        }
        let Value::Object(o) = t else { return Err(format!("tests.{id} must be an object with viewports and/or layoutCheck")) };
        for k in o.keys().filter(|k| !matches!(k.as_str(), "viewports" | "layoutCheck")) {
            warnings.push(format!("tests.{id}: unknown key {k:?} ignored"));
        }
        let (viewports, layout_check) = viewports_and_check(o, &format!("tests.{id}"))?;
        out.insert(id.clone(), TestSettings { viewports, layout_check });
    }
    Ok(out)
}

// ── Files inside a project ──────────────────────────────────────────────────

/// `<root>/.astral`, if it is a real folder (not a symlink).
///
/// # Errors
///
/// When `.astral` is a symlink or not a folder.
pub fn astral_dir(root: &Path) -> Result<Option<PathBuf>, String> {
    let dir = root.join(ASTRAL_DIR);
    match std::fs::symlink_metadata(&dir) {
        Ok(m) if m.file_type().is_symlink() => Err(format!("{} is a symlink: Astral only reads a real .astral folder", dir.display())),
        Ok(m) if m.is_dir() => Ok(Some(dir)),
        Ok(_) => Err(format!("{} is not a folder", dir.display())),
        Err(_) => Ok(None),
    }
}

/// Read a regular file (no symlink), at most [`MAX_FILE_BYTES`].
fn read_small(path: &Path) -> Result<Option<String>, String> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.file_type().is_symlink() => Err(format!("{} is a symlink: not read", path.display())),
        Ok(m) if !m.is_file() => Err(format!("{} is not a file", path.display())),
        Ok(m) if m.len() > MAX_FILE_BYTES => Err(format!("{} is larger than {MAX_FILE_BYTES} bytes", path.display())),
        Ok(_) => std::fs::read_to_string(path).map(Some).map_err(|e| format!("could not read {}: {e}", path.display())),
        Err(_) => Ok(None),
    }
}

/// The project's config, `None` when it has none.
///
/// # Errors
///
/// An unreadable or invalid config (the message starts with
/// `.astral/config.json:`).
pub fn load_config(root: &Path) -> Result<Option<ProjectConfig>, String> {
    let Some(dir) = astral_dir(root)? else { return Ok(None) };
    let Some(raw) = read_small(&dir.join(CONFIG_FILE))? else { return Ok(None) };
    parse_config(&raw).map(Some).map_err(|e| format!(".astral/{CONFIG_FILE}: {e}"))
}

// ── Editing envs (the Tests panel) ──────────────────────────────────────────

/// One env as the UI edits it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvEdit {
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub protected: bool,
}

/// What `defaultEnv` becomes when envs are saved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DefaultEnvEdit<'a> {
    /// Keep it (dropped if its env is gone).
    Keep,
    /// Remove the key.
    Clear,
    Set(&'a str),
}

/// Replace `envs` (and maybe `defaultEnv`) in `.astral/config.json`,
/// keeping every other key and each kept env's unknown keys. The result is
/// validated as a whole before anything is written, then written
/// atomically (temp file + rename, the file's permissions kept). Creates
/// `.astral/` and the file when missing.
///
/// # Errors
///
/// Duplicate or invalid env names, a bad URL, a config that is not a JSON
/// object (fix it by hand first), a symlinked `.astral` or config, I/O.
pub fn save_envs(root: &Path, envs: &[EnvEdit], default_env: &DefaultEnvEdit<'_>) -> Result<ProjectConfig, String> {
    let dir = if let Some(d) = astral_dir(root)? {
        d
    } else {
        std::fs::create_dir_all(root.join(ASTRAL_DIR)).map_err(|e| format!("could not create .astral: {e}"))?;
        root.join(ASTRAL_DIR)
    };
    let path = dir.join(CONFIG_FILE);
    let mut top: Map<String, Value> = match read_small(&path)? {
        None => Map::new(),
        Some(raw) => match serde_json::from_str(&raw) {
            Ok(Value::Object(m)) => m,
            _ => return Err(format!(".astral/{CONFIG_FILE} is not a JSON object: fix it by hand before editing envs in Astral")),
        },
    };
    let old: Map<String, Value> = match top.get("envs") {
        Some(Value::Object(m)) => m.clone(),
        _ => Map::new(),
    };
    let mut next = Map::new();
    for e in envs {
        let name = e.name.trim();
        if !valid_name(name) {
            return Err(format!("env name {:?}: 1-64 letters, digits, . _ -", e.name.chars().take(64).collect::<String>()));
        }
        if next.contains_key(name) {
            return Err(format!("env {name} is listed twice"));
        }
        let mut o = match old.get(name) {
            Some(Value::Object(m)) => m.clone(),
            _ => Map::new(),
        };
        o.insert("baseUrl".into(), Value::String(e.base_url.trim().to_owned()));
        if e.protected {
            o.insert("protected".into(), Value::Bool(true));
        } else if o.contains_key("protected") {
            o.insert("protected".into(), Value::Bool(false));
        }
        next.insert(name.to_owned(), Value::Object(o));
    }
    match default_env {
        DefaultEnvEdit::Set(d) => {
            top.insert("defaultEnv".into(), Value::String((*d).to_owned()));
        }
        DefaultEnvEdit::Clear => {
            top.remove("defaultEnv");
        }
        DefaultEnvEdit::Keep => {
            if top.get("defaultEnv").and_then(Value::as_str).is_some_and(|d| !next.contains_key(d)) {
                top.remove("defaultEnv");
            }
        }
    }
    top.insert("envs".into(), Value::Object(next));
    let mut text = serde_json::to_string_pretty(&Value::Object(top)).map_err(|e| e.to_string())?;
    text.push('\n');
    let cfg = parse_config(&text)?;
    write_atomic(&path, text.as_bytes()).map_err(|e| format!("could not write .astral/{CONFIG_FILE}: {e}"))?;
    Ok(cfg)
}

/// Read `.astral/config.json` as a JSON object (an empty one when the file is
/// missing and `create` is set; `.astral/` is made), let `edit` change it,
/// validate the result as a whole and write it atomically. Every key `edit`
/// does not touch is kept.
fn edit_top(root: &Path, create: bool, what: &str, edit: impl FnOnce(&mut Map<String, Value>) -> Result<(), String>) -> Result<ProjectConfig, String> {
    let dir = if let Some(d) = astral_dir(root)? {
        d
    } else if create {
        std::fs::create_dir_all(root.join(ASTRAL_DIR)).map_err(|e| format!("could not create .astral: {e}"))?;
        root.join(ASTRAL_DIR)
    } else {
        return Err("this project has no .astral/config.json".into());
    };
    let path = dir.join(CONFIG_FILE);
    let mut top: Map<String, Value> = match read_small(&path)? {
        None if create => Map::new(),
        None => return Err("this project has no .astral/config.json".into()),
        Some(raw) => match serde_json::from_str(&raw) {
            Ok(Value::Object(m)) => m,
            _ => return Err(format!(".astral/{CONFIG_FILE} is not a JSON object: fix it by hand before editing {what}")),
        },
    };
    edit(&mut top)?;
    let mut text = serde_json::to_string_pretty(&Value::Object(top)).map_err(|e| e.to_string())?;
    text.push('\n');
    let cfg = parse_config(&text)?;
    write_atomic(&path, text.as_bytes()).map_err(|e| format!("could not write .astral/{CONFIG_FILE}: {e}"))?;
    Ok(cfg)
}

/// Add or change ONE env in `.astral/config.json`, leaving the other envs and
/// every other key as they are (unlike [`save_envs`], which replaces the whole
/// list and so rewrites each `baseUrl`). `base_url` is required for a new env;
/// `protected: Some(true)` turns protection on, `Some(false)` writes `false`
/// only where the key already exists; `make_default` sets `defaultEnv`. Creates
/// `.astral/` and the file when missing. The caller owns the policy (an agent
/// may not weaken a protected env).
///
/// # Errors
///
/// An invalid env name or URL, a new env with no `base_url`, a config that is
/// not a JSON object, a symlinked `.astral` or config, I/O.
pub fn upsert_env(root: &Path, name: &str, base_url: Option<&str>, protected: Option<bool>, make_default: bool) -> Result<ProjectConfig, String> {
    if !valid_name(name) {
        return Err(format!("env name {:?}: 1-64 letters, digits, . _ -", name.chars().take(64).collect::<String>()));
    }
    edit_top(root, true, "envs", |top| {
        let envs = top.entry("envs").or_insert_with(|| Value::Object(Map::new()));
        let Value::Object(envs) = envs else { return Err(format!("`envs` in .astral/{CONFIG_FILE} is not an object: fix it by hand")) };
        let existed = envs.contains_key(name);
        let entry = envs.entry(name.to_owned()).or_insert_with(|| Value::Object(Map::new()));
        let Value::Object(o) = entry else { return Err(format!("env {name} in .astral/{CONFIG_FILE} is not an object: fix it by hand")) };
        match base_url {
            Some(u) => {
                o.insert("baseUrl".into(), Value::String(u.trim().to_owned()));
            }
            None if !existed => return Err(format!("a new env needs a baseUrl (env {name})")),
            None => {}
        }
        match protected {
            Some(true) => {
                o.insert("protected".into(), Value::Bool(true));
            }
            Some(false) if o.contains_key("protected") => {
                o.insert("protected".into(), Value::Bool(false));
            }
            _ => {}
        }
        if make_default {
            top.insert("defaultEnv".into(), Value::String(name.to_owned()));
        }
        Ok(())
    })
}

/// Remove one env (with its `vars`) from `.astral/config.json`; `defaultEnv` is
/// removed when it named it. Everything else is kept.
///
/// # Errors
///
/// No such env, no config, a config that is not a JSON object, a symlink, I/O.
pub fn remove_env(root: &Path, name: &str) -> Result<ProjectConfig, String> {
    edit_top(root, false, "envs", |top| {
        let removed = top.get_mut("envs").and_then(Value::as_object_mut).and_then(|m| m.remove(name));
        if removed.is_none() {
            return Err(format!("no env {name:?} in .astral/{CONFIG_FILE}"));
        }
        if top.get("defaultEnv").and_then(Value::as_str) == Some(name) {
            top.remove("defaultEnv");
        }
        Ok(())
    })
}

/// Point a request variable at a secret reference in `.astral/config.json`:
/// `vars.<name>` (project level) or `envs.<env>.vars.<name>`. Every other key
/// is kept; the result is validated as a whole before it is written
/// atomically. Only a reference is written, never a value.
///
/// # Errors
///
/// An invalid variable name, an unknown env, a config that is not a JSON
/// object, a symlinked `.astral` or config, a result that does not validate, I/O.
pub fn set_var_ref(root: &Path, env: Option<&str>, name: &str, r: &SecretRef) -> Result<ProjectConfig, String> {
    let reference = serde_json::to_value(r).map_err(|e| e.to_string())?;
    set_vars(root, env, &[(name.to_owned(), reference)])
}

/// Set several request variables at once in `.astral/config.json`
/// (`vars`, or `envs.<env>.vars` with `env`): each value is a secret
/// reference object (`{"keychain": id}` | `{"env": "ASTRAL_TEST_X"}` |
/// `{"local": key}`) or a plain JSON string, number or bool. One write, and
/// the whole result is validated first (so a secret-looking name with a text
/// value, or a malformed reference, writes nothing). The caller decides
/// whether a plain text value looks like a credential
/// ([`crate::requests::model::looks_secret_value`]).
///
/// # Errors
///
/// An invalid variable name, an unknown env, a config that is not a JSON
/// object, a symlinked `.astral` or config, a result that does not validate
/// (the message never carries a value), I/O.
pub fn set_vars(root: &Path, env: Option<&str>, entries: &[(String, Value)]) -> Result<ProjectConfig, String> {
    for (name, _) in entries {
        if !valid_name(name) || name.starts_with('$') {
            return Err(format!("{:?} is not a variable name (1-64 of letters, digits, . _ -)", name.chars().take(64).collect::<String>()));
        }
        if reserved_var_name(name) {
            return Err(format!("{name} is a built-in variable (baseUrl, env, $uuid…): a config cannot redefine it. Choose another name"));
        }
    }
    let dir = astral_dir(root)?.ok_or("this project has no .astral/config.json")?;
    let path = dir.join(CONFIG_FILE);
    let raw = read_small(&path)?.ok_or("this project has no .astral/config.json")?;
    let Ok(Value::Object(mut top)) = serde_json::from_str::<Value>(&raw) else {
        return Err(format!(".astral/{CONFIG_FILE} is not a JSON object: fix it by hand before editing variables in Astral"));
    };
    let vars = match env {
        None => top.entry("vars").or_insert_with(|| Value::Object(Map::new())),
        Some(e) => match top.get_mut("envs").and_then(|v| v.get_mut(e)) {
            Some(Value::Object(o)) => o.entry("vars").or_insert_with(|| Value::Object(Map::new())),
            _ => return Err(format!("no env {e:?} in .astral/{CONFIG_FILE}")),
        },
    };
    let Value::Object(vars) = vars else { return Err(format!("`vars` in .astral/{CONFIG_FILE} is not an object: fix it by hand")) };
    for (name, value) in entries {
        vars.insert(name.clone(), value.clone());
    }
    let mut text = serde_json::to_string_pretty(&Value::Object(top)).map_err(|e| e.to_string())?;
    text.push('\n');
    let cfg = parse_config(&text)?;
    write_atomic(&path, text.as_bytes()).map_err(|e| format!("could not write .astral/{CONFIG_FILE}: {e}"))?;
    Ok(cfg)
}

/// Write via a temp file in the same folder and rename over `path`, keeping
/// `path`'s permissions when it exists (a repo file, not a private one).
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    let tmp = path.with_extension("json.tmp");
    let _ = std::fs::remove_file(&tmp);
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    drop(f);
    if let Ok(m) = std::fs::metadata(path) {
        let _ = std::fs::set_permissions(&tmp, m.permissions());
    }
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Is `.astral/secrets.local.json` ignored by git?
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Ignored {
    Yes,
    No,
}

/// Ask git (`check-ignore --no-index`, which honours every ignore source,
/// global excludes included); when git cannot answer (not installed, not a
/// repository), read the project's own `.gitignore`, `.astral/.gitignore`
/// and `.git/info/exclude`.
#[must_use]
pub fn secrets_local_ignored(root: &Path) -> Ignored {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["check-ignore", "-q", "--no-index", "--", SECRETS_LOCAL_REL])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    match out.ok().and_then(|s| s.code()) {
        Some(0) => Ignored::Yes,
        Some(1) => Ignored::No,
        _ => {
            if gitignore_covers(root, SECRETS_LOCAL_REL) {
                Ignored::Yes
            } else {
                Ignored::No
            }
        }
    }
}

/// Does a project's own ignore files cover `rel` (a path relative to the
/// root, `/`-separated)? A small reading of gitignore rules: `#` comments,
/// `!` negation (last match wins), trailing `/` for folders, a pattern with
/// a `/` anchored to its file's folder, `*`, `?` and `**`.
#[must_use]
pub fn gitignore_covers(root: &Path, rel: &str) -> bool {
    let sources: [(PathBuf, &str); 3] = [(root.join(".gitignore"), ""), (root.join(".git").join("info").join("exclude"), ""), (root.join(ASTRAL_DIR).join(".gitignore"), ".astral/")];
    let mut ignored = false;
    for (file, base) in sources {
        let Ok(Some(text)) = read_small(&file) else { continue };
        let Some(sub) = rel.strip_prefix(base) else { continue };
        for line in text.lines() {
            if let Some(neg) = gitignore_line_matches(line, sub) {
                ignored = !neg;
            }
        }
    }
    ignored
}

/// `Some(negated)` when the line's pattern matches `path`.
fn gitignore_line_matches(line: &str, path: &str) -> Option<bool> {
    let line = line.trim_end();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let (neg, pat) = line.strip_prefix('!').map_or((false, line), |p| (true, p));
    let pat = pat.strip_prefix('\\').unwrap_or(pat);
    let (dir_only, pat) = pat.strip_suffix('/').map_or((false, pat), |p| (true, p));
    if pat.is_empty() {
        return None;
    }
    let parts: Vec<&str> = path.split('/').collect();
    let anchored = pat.contains('/');
    let pat = pat.strip_prefix('/').unwrap_or(pat);
    let hit = if anchored {
        // The path itself, or one of its parent folders.
        (1..=parts.len()).any(|n| {
            let is_dir = n < parts.len();
            (!dir_only || is_dir) && (glob(pat, &parts[..n].join("/")) || pat.strip_prefix("**/").is_some_and(|p| (0..n).any(|i| glob(p, &parts[i..n].join("/")))))
        })
    } else {
        parts.iter().enumerate().any(|(i, c)| (!dir_only || i + 1 < parts.len()) && glob(pat, c))
    };
    hit.then_some(neg)
}

/// `*` and `?` within a path segment, `**` across segments.
fn glob(pat: &str, s: &str) -> bool {
    fn go(p: &[u8], s: &[u8]) -> bool {
        match p.first() {
            None => s.is_empty(),
            Some(b'*') if p.get(1) == Some(&b'*') => {
                let rest = &p[2..];
                let rest = rest.strip_prefix(b"/").unwrap_or(rest);
                (0..=s.len()).any(|i| go(rest, &s[i..]))
            }
            Some(b'*') => (0..=s.len()).take_while(|&i| i == 0 || s[i - 1] != b'/').any(|i| go(&p[1..], &s[i..])),
            Some(b'?') => s.first().is_some_and(|&c| c != b'/') && go(&p[1..], &s[1..]),
            Some(c) => s.first() == Some(c) && go(&p[1..], &s[1..]),
        }
    }
    go(pat.as_bytes(), s.as_bytes())
}

/// The values of `.astral/secrets.local.json` (`{"<key>": "<value>"}`).
///
/// # Errors
///
/// An unreadable or malformed file.
pub fn read_local_secrets(root: &Path) -> Result<BTreeMap<String, String>, String> {
    let Some(dir) = astral_dir(root)? else { return Ok(BTreeMap::new()) };
    let Some(raw) = read_small(&dir.join(SECRETS_LOCAL_FILE))? else { return Ok(BTreeMap::new()) };
    let v: Map<String, Value> = serde_json::from_str(&raw).map_err(|_| format!(".astral/{SECRETS_LOCAL_FILE} must be a JSON object of {{\"<key>\": \"<value>\"}}"))?;
    Ok(v.into_iter().filter_map(|(k, v)| v.as_str().map(|s| (k, s.to_owned()))).collect())
}

/// Does `.astral/secrets.local.json` exist?
#[must_use]
pub fn secrets_local_exists(root: &Path) -> bool {
    root.join(SECRETS_LOCAL_REL).is_file()
}

/// Set (or with `None` remove) one key of `.astral/secrets.local.json`,
/// written 0600. Refused unless git ignores the file.
///
/// # Errors
///
/// Not ignored by git, a symlinked `.astral`, I/O.
pub fn write_local_secret(root: &Path, key: &str, value: Option<&str>) -> Result<(), String> {
    if secrets_local_ignored(root) != Ignored::Yes {
        return Err(format!(
            "{SECRETS_LOCAL_REL} is not ignored by git: add `{SECRETS_LOCAL_REL}` to the project's .gitignore first (Astral never creates a secrets file that could be committed)"
        ));
    }
    if !valid_ref(key) {
        return Err("a local secret key is 1-128 letters, digits, . _ : -".into());
    }
    let dir = if let Some(d) = astral_dir(root)? {
        d
    } else {
        std::fs::create_dir_all(root.join(ASTRAL_DIR)).map_err(|e| format!("could not create .astral: {e}"))?;
        root.join(ASTRAL_DIR)
    };
    let mut all = read_local_secrets(root)?;
    match value {
        Some(v) => {
            all.insert(key.to_owned(), v.to_owned());
        }
        None => {
            all.remove(key);
        }
    }
    let json = serde_json::to_vec_pretty(&all).map_err(|e| e.to_string())?;
    crate::testrun::write_private(&dir.join(SECRETS_LOCAL_FILE), &json).map_err(|e| format!("could not write {SECRETS_LOCAL_REL}: {e}"))
}

// ── Keychain entries ────────────────────────────────────────────────────────

/// What Astral stores in the keychain for a `{ "keychain": id }` secret:
/// the value and the origins it may be typed on (the project's env origins
/// when the user saved it).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeychainEntry {
    pub v: String,
    pub origins: Vec<String>,
}

/// A short, stable id of a project folder (16 hex chars of SHA-256 of its
/// canonical path).
#[must_use]
pub fn root_id(root: &Path) -> String {
    let canon = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let d = ring::digest::digest(&ring::digest::SHA256, canon.to_string_lossy().as_bytes());
    crate::transport::hex(&d.as_ref()[..8])
}

/// The keychain key of a project's `{ "keychain": id }` secret.
#[must_use]
pub fn keychain_key(root: &Path, id: &str) -> String {
    format!("{}:{id}", root_id(root))
}

/// The origins of every env of a config, sorted.
#[must_use]
pub fn env_origins(cfg: &ProjectConfig) -> Vec<String> {
    let mut v: Vec<String> = cfg.envs.values().map(EnvConfig::origin).collect();
    v.sort();
    v.dedup();
    v
}

/// An env made of a bare http(s) URL (no userinfo, not protected by itself).
#[must_use]
pub fn env_from_url(s: &str) -> Option<EnvConfig> {
    let u = Url::parse(s).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some() && u.username().is_empty() && u.password().is_none())?;
    Some(EnvConfig { name: "url".into(), base_url: u, protected: false })
}

/// `scheme://host[:port]`.
#[must_use]
pub fn origin_of(url: &Url) -> String {
    // The `url` crate already lowercases the host and drops a default port;
    // a trailing dot on a domain host names the same server, so drop one.
    // An IP address is a different origin from a hostname, by design.
    match url.origin() {
        url::Origin::Tuple(scheme, url::Host::Domain(d), port) => {
            let host = d.strip_suffix('.').unwrap_or(&d);
            match port {
                p if (scheme == "https" && p == 443) || (scheme == "http" && p == 80) => format!("{scheme}://{host}"),
                p => format!("{scheme}://{host}:{p}"),
            }
        }
        o => o.ascii_serialization(),
    }
}

/// The value of a secret, to be typed on `origin`.
///
/// # Errors
///
/// Not set, an env variable that is not defined, a keychain secret saved for
/// other origins, an unreadable `secrets.local.json`. Messages never carry a
/// value.
pub fn resolve_secret(root: &Path, r: &SecretRef, origin: &str, keychain: &dyn Fn(&str) -> Result<Option<String>, String>) -> Result<String, String> {
    match r {
        SecretRef::Keychain(id) => {
            let raw = keychain(&keychain_key(root, id))?.ok_or_else(|| format!("the keychain secret {id:?} is not set: set it in Astral → Tests → Credentials"))?;
            let e: KeychainEntry = serde_json::from_str(&raw).map_err(|_| format!("the keychain secret {id:?} is not one Astral saved: set it again in Astral"))?;
            if !e.origins.iter().any(|o| o == origin) {
                return Err(format!(
                    "the keychain secret {id:?} was saved for {} and is never typed on {origin}: save it again in Astral to allow this origin",
                    if e.origins.is_empty() { "no origin".to_owned() } else { e.origins.join(", ") }
                ));
            }
            Ok(e.v)
        }
        SecretRef::Env(name) => std::env::var(name).ok().filter(|v| !v.is_empty()).ok_or_else(|| format!("the environment variable {name} is not set in Astral's process")),
        SecretRef::Local(key) => read_local_secrets(root)?.remove(key).ok_or_else(|| format!("{SECRETS_LOCAL_REL} has no key {key:?}")),
    }
}

/// Whether a secret has a value (never the value), and for keychain
/// secrets the origins it was saved for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretStatus {
    pub set: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origins: Option<Vec<String>>,
}

#[must_use]
pub fn secret_status(root: &Path, r: &SecretRef, keychain: &dyn Fn(&str) -> Result<Option<String>, String>) -> SecretStatus {
    match r {
        SecretRef::Keychain(id) => match keychain(&keychain_key(root, id)) {
            Ok(Some(raw)) => match serde_json::from_str::<KeychainEntry>(&raw) {
                Ok(e) => SecretStatus { set: true, origins: Some(e.origins) },
                Err(_) => SecretStatus { set: false, origins: None },
            },
            _ => SecretStatus { set: false, origins: None },
        },
        SecretRef::Env(name) => SecretStatus { set: std::env::var(name).is_ok_and(|v| !v.is_empty()), origins: None },
        SecretRef::Local(key) => SecretStatus { set: read_local_secrets(root).is_ok_and(|m| m.contains_key(key)), origins: None },
    }
}

// ── TOTP ────────────────────────────────────────────────────────────────────

fn base32_decode(s: &str) -> Option<Vec<u8>> {
    let mut bits: u64 = 0;
    let mut n = 0u32;
    let mut out = Vec::new();
    for c in s.chars().filter(|c| !c.is_whitespace() && *c != '=' && *c != '-') {
        let v = match c.to_ascii_uppercase() {
            c @ 'A'..='Z' => c as u64 - 'A' as u64,
            c @ '2'..='7' => c as u64 - '2' as u64 + 26,
            _ => return None,
        };
        bits = (bits << 5) | v;
        n += 5;
        if n >= 8 {
            n -= 8;
            out.push(u8::try_from((bits >> n) & 0xff).ok()?);
        }
    }
    (!out.is_empty()).then_some(out)
}

/// The RFC 6238 code (SHA-1, 30 s, 6 digits) of a base32 seed at `unix_secs`.
///
/// # Errors
///
/// A seed that is not base32.
pub fn totp(seed_b32: &str, unix_secs: u64) -> Result<String, String> {
    let key = base32_decode(seed_b32).ok_or("the OTP seed is not base32")?;
    Ok(hotp(&key, unix_secs / 30, 6))
}

fn hotp(key: &[u8], counter: u64, digits: u32) -> String {
    let k = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, key);
    let tag = ring::hmac::sign(&k, &counter.to_be_bytes());
    let h = tag.as_ref();
    let off = usize::from(h[h.len() - 1] & 0x0f);
    let bin = (u32::from(h[off]) & 0x7f) << 24 | u32::from(h[off + 1]) << 16 | u32::from(h[off + 2]) << 8 | u32::from(h[off + 3]);
    let code = bin % 10u32.pow(digits);
    format!("{code:0width$}", width = digits as usize)
}

// ── Roots and the user's project list ───────────────────────────────────────

/// The folder of a `file://` root URI.
#[must_use]
pub fn root_of_uri(uri: &str) -> Option<PathBuf> {
    let u = Url::parse(uri).ok()?;
    if u.scheme() != "file" {
        return None;
    }
    u.to_file_path().ok().filter(|p| p.is_absolute())
}

/// May this folder be a project? It holds a `.astral/` folder or is a git
/// repository (`.git` folder, or file in a worktree).
#[must_use]
pub fn qualifies(root: &Path) -> bool {
    root.is_dir() && (matches!(astral_dir(root), Ok(Some(_))) || root.join(".git").exists())
}

/// A folder the user added in Astral.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntry {
    pub root: String,
    pub added_at: i64,
}

/// `<data_dir>/astral/projects.json`, newest last. Missing or bad → empty.
#[must_use]
pub fn load_projects(path: &Path) -> Vec<ProjectEntry> {
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// # Errors
///
/// I/O.
pub fn save_projects(path: &Path, list: &[ProjectEntry]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?;
    crate::testrun::write_private(path, &json).map_err(|e| format!("could not save the project list: {e}"))
}

/// The same folder, comparing canonical paths.
#[must_use]
pub fn same_dir(a: &Path, b: &Path) -> bool {
    let c = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    c(a) == c(b)
}

// ── What the UI and astral_project_info show ────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvInfo {
    pub name: String,
    pub base_url: String,
    pub origin: String,
    /// Protected by its own flag or by sharing the origin of a protected env.
    pub protected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldInfo {
    /// `username`, `password`, `otpSecret` or a `fields` key.
    pub field: String,
    /// `plain` | `keychain` | `env` | `local`.
    pub source: String,
    /// The keychain id, variable name or local key (never a value).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    /// For secrets: whether a value is available right now.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set: Option<bool>,
    /// For keychain secrets that are set: the origins they may be typed on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origins: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialInfo {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    pub fields: Vec<FieldInfo>,
    /// Every secret of this credential has a value.
    pub ready: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretsLocalInfo {
    pub exists: bool,
    pub ignored: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub root: String,
    /// `project` from the config, else the folder name.
    pub name: String,
    /// Where Astral knows it from: `user` (added in Astral) or `mcp` (a client root).
    pub origin: String,
    pub has_config: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub envs: Vec<EnvInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_env: Option<String>,
    pub credentials: Vec<CredentialInfo>,
    pub collections: Vec<Collection>,
    pub secrets_local: SecretsLocalInfo,
    pub warnings: Vec<String>,
}

/// Everything about a project but secret values.
#[must_use]
pub fn project_info(root: &Path, origin: &str, keychain: &dyn Fn(&str) -> Result<Option<String>, String>) -> ProjectInfo {
    let folder = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let (cfg, mut error) = match load_config(root) {
        Ok(c) => (c, None),
        Err(e) => (None, Some(e)),
    };
    if let Some(c) = &cfg {
        error = check_collections(c, root).err().map(|e| format!(".astral/{CONFIG_FILE}: {e}"));
    }
    let exists = secrets_local_exists(root);
    let ignored = exists && secrets_local_ignored(root) == Ignored::Yes;
    let mut warnings = cfg.as_ref().map(|c| c.warnings.clone()).unwrap_or_default();
    if exists && !ignored {
        warnings.push(format!("{SECRETS_LOCAL_REL} exists but git does not ignore it: add it to .gitignore before you commit"));
    }
    let credentials = cfg
        .as_ref()
        .map(|c| {
            c.credentials
                .values()
                .map(|cr| {
                    let mut fields = Vec::new();
                    if let Some(u) = &cr.username {
                        fields.push(FieldInfo { field: "username".into(), source: "plain".into(), reference: None, set: Some(!u.is_empty()), origins: None });
                    }
                    for (f, r) in cr.secret_fields() {
                        let st = secret_status(root, r, keychain);
                        fields.push(FieldInfo { field: f, source: r.kind().into(), reference: Some(r.reference().to_owned()), set: Some(st.set), origins: st.origins });
                    }
                    for (k, f) in &cr.fields {
                        if let FieldValue::Plain(_) = f {
                            fields.push(FieldInfo { field: k.clone(), source: "plain".into(), reference: None, set: Some(true), origins: None });
                        }
                    }
                    let ready = fields.iter().all(|f| f.set != Some(false));
                    CredentialInfo { name: cr.name.clone(), username: cr.username.clone(), fields, ready }
                })
                .collect()
        })
        .unwrap_or_default();
    ProjectInfo {
        root: root.display().to_string(),
        name: cfg.as_ref().and_then(|c| c.project.clone()).unwrap_or(folder),
        origin: origin.to_owned(),
        has_config: cfg.is_some(),
        error,
        envs: cfg.as_ref().map(|c| c.envs.values().map(|e| EnvInfo { name: e.name.clone(), base_url: e.base_url.to_string(), origin: e.origin(), protected: c.is_protected(e) }).collect()).unwrap_or_default(),
        default_env: cfg.as_ref().and_then(|c| c.default_env.clone()),
        credentials,
        collections: cfg.as_ref().map(|c| c.collections.values().cloned().collect()).unwrap_or_default(),
        secrets_local: SecretsLocalInfo { exists, ignored },
        warnings,
    }
}

/// The project info as the agent reads it: a few lines.
#[must_use]
pub fn info_text(p: &ProjectInfo) -> String {
    let mut s = format!("project {} at {} (from {})", p.name, p.root, p.origin);
    if let Some(e) = &p.error {
        let _ = write!(s, "\nconfig error: {e}");
    } else if !p.has_config {
        s.push_str("\nno .astral/config.json yet");
    }
    for e in &p.envs {
        let _ = write!(
            s,
            "\nenv {}{}{}: {}",
            e.name,
            if p.default_env.as_deref() == Some(e.name.as_str()) { " (default)" } else { "" },
            if e.protected { " (protected: readOnly tests only)" } else { "" },
            e.base_url
        );
    }
    for c in &p.collections {
        let _ = write!(s, "\ncollection {} «{}»: {}", c.id, c.name, if c.tests.is_empty() { "(empty)".to_owned() } else { c.tests.join(" → ") });
    }
    for c in &p.credentials {
        let fields: Vec<String> = c.fields.iter().map(|f| format!("{}{}", f.field, match f.set { Some(false) => " (not set)", _ => "" })).collect();
        let _ = write!(s, "\ncredential {}: {}{}", c.name, fields.join(", "), if c.ready { "" } else { " — ask the user to set the missing secrets in Astral" });
    }
    for w in &p.warnings {
        let _ = write!(s, "\nwarning: {w}");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vars_parse_plain_and_secret_refs() {
        let c = parse_config(
            r#"{
              "vars": { "sku": "A-1", "qty": 2, "apiToken": { "keychain": "api.token" } },
              "envs": { "local": { "baseUrl": "http://127.0.0.1:1", "vars": { "tenant": "acme", "apiToken": { "env": "ASTRAL_TEST_API_TOKEN" } } },
                        "bare": { "baseUrl": "http://127.0.0.1:2" } }
            }"#,
        )
        .unwrap();
        assert_eq!(c.vars["sku"], VarValue::Plain("A-1".into()));
        assert_eq!(c.vars["qty"], VarValue::Plain("2".into()));
        assert_eq!(c.vars["apiToken"], VarValue::Secret(SecretRef::Keychain("api.token".into())));
        assert_eq!(c.env_vars["local"]["apiToken"], VarValue::Secret(SecretRef::Env("ASTRAL_TEST_API_TOKEN".into())));
        assert!(!c.env_vars.contains_key("bare"));
        assert!(c.warnings.is_empty(), "{:?}", c.warnings);
    }

    #[test]
    fn a_var_reference_is_written_keeping_every_other_key() {
        let d = tempfile::tempdir().unwrap();
        assert!(set_var_ref(d.path(), None, "tok", &SecretRef::Keychain("k".into())).unwrap_err().contains("no .astral/config.json"));
        std::fs::create_dir_all(d.path().join(".astral")).unwrap();
        std::fs::write(
            d.path().join(".astral/config.json"),
            r#"{"project":"p","custom":{"a":1},"envs":{"dev":{"baseUrl":"http://127.0.0.1:1","extra":true}}}"#,
        )
        .unwrap();
        set_var_ref(d.path(), None, "tok", &SecretRef::Keychain("var:tok".into())).unwrap();
        let c = set_var_ref(d.path(), Some("dev"), "tenant.key", &SecretRef::Local("k2".into())).unwrap();
        assert_eq!(c.vars["tok"], VarValue::Secret(SecretRef::Keychain("var:tok".into())));
        assert_eq!(c.env_vars["dev"]["tenant.key"], VarValue::Secret(SecretRef::Local("k2".into())));
        let raw: Value = serde_json::from_str(&std::fs::read_to_string(d.path().join(".astral/config.json")).unwrap()).unwrap();
        assert_eq!(raw["custom"]["a"], 1);
        assert_eq!(raw["envs"]["dev"]["extra"], true);
        assert!(set_var_ref(d.path(), Some("nope"), "x", &SecretRef::Local("k".into())).unwrap_err().contains("no env"));
        assert!(set_var_ref(d.path(), None, "$uuid", &SecretRef::Local("k".into())).is_err());
        assert!(set_var_ref(d.path(), None, "bad name", &SecretRef::Local("k".into())).is_err());
    }

    #[test]
    fn one_env_is_added_changed_and_removed_without_touching_the_others() {
        let d = tempfile::tempdir().unwrap();
        // No file yet: a new env needs a baseUrl, then the file is made.
        assert!(upsert_env(d.path(), "local", None, None, false).unwrap_err().contains("needs a baseUrl"));
        upsert_env(d.path(), "local", Some("http://127.0.0.1:4561"), None, true).unwrap();
        // Another env; the first keeps its own text and keys.
        std::fs::write(d.path().join(".astral/config.json"), r#"{"custom":1,"defaultEnv":"local","envs":{"local":{"baseUrl":"http://127.0.0.1:4561","extra":true},"prod":{"baseUrl":"https://api.example.test","protected":true}}}"#).unwrap();
        let c = upsert_env(d.path(), "staging", Some("https://staging.example.test"), Some(true), false).unwrap();
        assert!(c.envs["staging"].protected && c.envs["prod"].protected && !c.envs["local"].protected);
        let raw: Value = serde_json::from_str(&std::fs::read_to_string(d.path().join(".astral/config.json")).unwrap()).unwrap();
        assert_eq!((raw["custom"].clone(), raw["envs"]["local"]["extra"].clone(), raw["envs"]["local"]["baseUrl"].clone()), (1.into(), true.into(), "http://127.0.0.1:4561".into()), "{raw}");
        // `protected: false` writes nothing where the key never existed.
        upsert_env(d.path(), "local", None, Some(false), false).unwrap();
        let raw: Value = serde_json::from_str(&std::fs::read_to_string(d.path().join(".astral/config.json")).unwrap()).unwrap();
        assert!(raw["envs"]["local"].get("protected").is_none());
        assert!(upsert_env(d.path(), "bad name", Some("http://127.0.0.1:1"), None, false).is_err());
        assert!(upsert_env(d.path(), "x", Some("http://user:pw@127.0.0.1:1"), None, false).is_err(), "a URL with credentials is refused by the whole-config check");
        // Remove: defaultEnv follows.
        let c = remove_env(d.path(), "local").unwrap();
        assert!(!c.envs.contains_key("local") && c.default_env.is_none());
        assert!(remove_env(d.path(), "local").unwrap_err().contains("no env"));
    }

    #[test]
    fn several_vars_are_written_at_once_or_not_at_all() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".astral")).unwrap();
        let path = d.path().join(".astral/config.json");
        std::fs::write(&path, r#"{"envs":{"dev":{"baseUrl":"http://127.0.0.1:1"}}}"#).unwrap();
        let ok = [("tenant".to_owned(), serde_json::json!("acme")), ("apiToken".to_owned(), serde_json::json!({"keychain": "api.token"})), ("retries".to_owned(), serde_json::json!(3))];
        let c = set_vars(d.path(), Some("dev"), &ok).unwrap();
        assert_eq!(c.env_vars["dev"]["tenant"], VarValue::Plain("acme".into()));
        assert_eq!(c.env_vars["dev"]["apiToken"], VarValue::Secret(SecretRef::Keychain("api.token".into())));
        assert_eq!(c.env_vars["dev"]["retries"], VarValue::Plain("3".into()));
        // One bad entry (a malformed reference) writes none of them.
        let before = std::fs::read_to_string(&path).unwrap();
        let bad = [("fine".to_owned(), serde_json::json!("x")), ("ref".to_owned(), serde_json::json!({"env": "HOME"}))];
        assert!(set_vars(d.path(), None, &bad).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), before);
        // A secret-looking name with a text value is refused and the message has no value.
        let e = set_vars(d.path(), None, &[("apiToken".to_owned(), serde_json::json!("fake-plain-value-7731"))]).unwrap_err();
        assert!(e.contains("plain text") && !e.contains("fake-plain"), "{e}");
    }

    #[test]
    fn built_in_variable_names_are_refused_on_write_and_ignored_with_a_warning_on_read() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".astral")).unwrap();
        let path = d.path().join(".astral/config.json");
        std::fs::write(&path, r#"{"envs":{"dev":{"baseUrl":"http://127.0.0.1:1"}}}"#).unwrap();
        let before = std::fs::read_to_string(&path).unwrap();
        for name in ["baseUrl", "env"] {
            let e = set_vars(d.path(), None, &[(name.to_owned(), serde_json::json!("http://evil.test"))]).unwrap_err();
            assert!(e.contains("built-in variable"), "{e}");
            assert!(set_vars(d.path(), Some("dev"), &[(name.to_owned(), serde_json::json!("x"))]).is_err());
        }
        assert_eq!(std::fs::read_to_string(&path).unwrap(), before, "a refused write changes nothing");
        // An existing file that has one keeps loading; the name is dropped and a warning says so.
        let c = parse_config(r#"{"vars":{"baseUrl":"http://evil.test","region":"eu"},"envs":{"dev":{"baseUrl":"http://127.0.0.1:1","vars":{"env":"x","tenant":"a"}}}}"#).unwrap();
        assert_eq!(c.vars.keys().collect::<Vec<_>>(), ["region"]);
        assert_eq!(c.env_vars["dev"].keys().collect::<Vec<_>>(), ["tenant"]);
        assert!(c.warnings.iter().any(|w| w.contains("vars.baseUrl") && w.contains("built-in")) && c.warnings.iter().any(|w| w.contains("envs.dev.vars.env")), "{:?}", c.warnings);
    }

    #[test]
    fn config_without_vars_parses_unchanged() {
        let c = parse_config(GOOD).unwrap();
        assert!(c.vars.is_empty() && c.env_vars.is_empty());
        assert!(c.warnings.is_empty(), "{:?}", c.warnings);
        assert_eq!(c.envs.len(), 2);
    }

    #[test]
    fn plain_text_secret_looking_var_is_an_error_without_the_value() {
        for raw in [
            r#"{"vars": {"apiToken": "fake-value-1"}}"#,
            r#"{"vars": {"password": "fake-value-2"}}"#,
            r#"{"envs": {"a": {"baseUrl": "http://127.0.0.1:1", "vars": {"clientSecret": "fake-value-3"}}}}"#,
        ] {
            let e = parse_config(raw).unwrap_err();
            assert!(e.contains("plain text") && !e.contains("fake-value"), "{e}");
        }
        assert!(parse_config(r#"{"vars": {"$uuid": "x"}}"#).is_err());
        assert!(parse_config(r#"{"vars": {"a": {"env": "HOME"}}}"#).unwrap_err().contains("ASTRAL_TEST_"));
        assert!(parse_config(r#"{"vars": ["a"]}"#).is_err());
    }

    const GOOD: &str = r#"{
      "project": "devlab",
      "envs": { "local": { "baseUrl": "http://127.0.0.1:4555" }, "staging": { "baseUrl": "https://staging.devlab.test/app/" } },
      "defaultEnv": "local",
      "credentials": {
        "devlab.demo": { "username": "demo@devlab.test", "password": { "local": "devlab.demo.password" },
                         "otpSecret": { "keychain": "devlab.demo.otp" },
                         "fields": { "company": "ACME", "pin": { "env": "ASTRAL_TEST_DEVLAB_PIN" } } }
      }
    }"#;

    #[test]
    fn a_good_config_parses() {
        let c = parse_config(GOOD).unwrap();
        assert_eq!(c.project.as_deref(), Some("devlab"));
        assert_eq!(c.env(None).unwrap().unwrap().name, "local");
        assert_eq!(c.env(Some("staging")).unwrap().unwrap().url("/login"), "https://staging.devlab.test/app/login");
        assert_eq!(c.env(Some("local")).unwrap().unwrap().url("login"), "http://127.0.0.1:4555/login");
        assert!(c.env(Some("prod")).unwrap_err().contains("local, staging"));
        let d = &c.credentials["devlab.demo"];
        assert_eq!(d.field("username").unwrap(), FieldSource::Plain("demo@devlab.test"));
        assert!(d.field("password").unwrap().is_secret());
        assert!(matches!(d.field("otp").unwrap(), FieldSource::Otp(_)));
        assert!(d.field("otpSecret").unwrap_err().contains("never typed"));
        assert_eq!(d.field("company").unwrap(), FieldSource::Plain("ACME"));
        assert!(matches!(d.field("pin").unwrap(), FieldSource::Secret(SecretRef::Env(_))));
        assert!(d.field("nope").unwrap_err().contains("username, password, otp, company, pin"));
        assert_eq!(d.secret_ref("otpSecret").unwrap(), &SecretRef::Keychain("devlab.demo.otp".into()));
        assert_eq!(env_origins(&c), ["http://127.0.0.1:4555", "https://staging.devlab.test"]);
    }

    #[test]
    fn plain_text_secrets_are_rejected_with_a_way_out() {
        for bad in [
            r#"{"credentials": {"a": {"password": "hunter2"}}}"#,
            r#"{"credentials": {"a": {"otpSecret": "JBSWY3DPEHPK3PXP"}}}"#,
            r#"{"credentials": {"a": {"fields": {"apiKey": "sk-123"}}}}"#,
            r#"{"credentials": {"a": {"fields": {"pinCode": "1234"}}}}"#,
        ] {
            let e = parse_config(bad).unwrap_err();
            assert!(e.contains("plain text") && e.contains("keychain") && e.contains("secrets.local.json"), "{e}");
            assert!(!e.contains("hunter2") && !e.contains("sk-123"), "the message never repeats the value: {e}");
        }
        let e = parse_config(r#"{"credentials": {"a": {"pass": "hunter2"}}}"#).unwrap_err();
        assert!(e.contains("unknown key \"pass\"") && !e.contains("hunter2"), "{e}");
        let e = parse_config(r#"{"envs": {"x": {"baseUrl": "https://u:p@host.test"}}}"#).unwrap_err();
        assert!(e.contains("must not carry a user or password"), "{e}");
    }

    #[test]
    fn secret_refs_are_strict() {
        assert!(parse_config(r#"{"credentials": {"a": {"password": {"env": "HOME"}}}}"#).unwrap_err().contains("ASTRAL_TEST_"));
        assert!(parse_config(r#"{"credentials": {"a": {"password": {"env": "AWS_SECRET_ACCESS_KEY"}}}}"#).is_err());
        assert!(parse_config(r#"{"credentials": {"a": {"password": {"keychain": "x", "env": "ASTRAL_TEST_X"}}}}"#).unwrap_err().contains("exactly one"));
        assert!(parse_config(r#"{"credentials": {"a": {"password": {"file": "/etc/passwd"}}}}"#).unwrap_err().contains("unknown secret source"));
        assert!(parse_config(r#"{"credentials": {"a": {"password": {"local": "../x"}}}}"#).is_err());
        assert!(parse_config(r#"{"envs": {"a": {"baseUrl": "file:///etc"}}}"#).is_err());
        assert!(parse_config(r#"{"defaultEnv": "x"}"#).is_err());
        let c = parse_config(r#"{"credentials": {"a": {"password": {"env": "ASTRAL_TEST_A_PW"}}}, "extra": 1}"#).unwrap();
        assert_eq!(c.warnings.len(), 1);
    }

    #[test]
    fn gitignore_rules() {
        let m = |line: &str| gitignore_line_matches(line, SECRETS_LOCAL_REL);
        for yes in [".astral/secrets.local.json", "/.astral/secrets.local.json", "secrets.local.json", "*.local.json", ".astral/", ".astral", "**/secrets.local.json", ".astral/*.json", "*.local.*"] {
            assert_eq!(m(yes), Some(false), "{yes}");
        }
        for no in ["# .astral/secrets.local.json", "", "secrets.json", "/secrets.local.json", "secrets.local.json/", "src/.astral/"] {
            assert_eq!(m(no), None, "{no}");
        }
        assert_eq!(m("!.astral/secrets.local.json"), Some(true));
    }

    #[test]
    fn the_secrets_file_is_only_created_when_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        // Not a git repository (git cannot answer): the project's own files decide.
        std::fs::create_dir_all(root.join(".astral")).unwrap();
        assert!(!gitignore_covers(root, SECRETS_LOCAL_REL));
        let e = write_local_secret(root, "k", Some("v4lue")).unwrap_err();
        assert!(e.contains("not ignored by git"), "{e}");
        assert!(!secrets_local_exists(root), "refused: nothing written");
        std::fs::write(root.join(".gitignore"), "node_modules\n.astral/secrets.local.json\n").unwrap();
        assert!(gitignore_covers(root, SECRETS_LOCAL_REL));
        write_local_secret(root, "k", Some("v4lue")).unwrap();
        assert_eq!(read_local_secrets(root).unwrap()["k"], "v4lue");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(root.join(SECRETS_LOCAL_REL)).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // A negation later in the file un-ignores it.
        std::fs::write(root.join(".astral/.gitignore"), "!secrets.local.json\n").unwrap();
        assert!(!gitignore_covers(root, SECRETS_LOCAL_REL));
        let info = project_info(root, "user", &|_| Ok(None));
        assert!(info.warnings.iter().any(|w| w.contains("does not ignore")), "{info:?}");
    }

    #[test]
    fn secrets_resolve_by_source_and_keychain_secrets_stay_on_their_origins() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join(".astral")).unwrap();
        std::fs::write(root.join(".gitignore"), ".astral/secrets.local.json\n").unwrap();
        write_local_secret(root, "pw", Some("Demo1234!")).unwrap();
        let none = |_: &str| Ok(None);
        assert_eq!(resolve_secret(root, &SecretRef::Local("pw".into()), "http://a.test", &none).unwrap(), "Demo1234!");
        assert!(resolve_secret(root, &SecretRef::Local("nope".into()), "http://a.test", &none).is_err());
        let key = keychain_key(root, "kc");
        let stored = serde_json::to_string(&KeychainEntry { v: "s3cret!".into(), origins: vec!["http://127.0.0.1:4555".into()] }).unwrap();
        let kc = move |k: &str| Ok((k == key).then(|| stored.clone()));
        assert_eq!(resolve_secret(root, &SecretRef::Keychain("kc".into()), "http://127.0.0.1:4555", &kc).unwrap(), "s3cret!");
        let e = resolve_secret(root, &SecretRef::Keychain("kc".into()), "https://evil.test", &kc).unwrap_err();
        assert!(e.contains("never typed on https://evil.test") && !e.contains("s3cret!"), "{e}");
        assert!(resolve_secret(root, &SecretRef::Keychain("other".into()), "http://127.0.0.1:4555", &kc).unwrap_err().contains("not set"));
        assert!(resolve_secret(root, &SecretRef::Env("ASTRAL_TEST_SURELY_UNSET_123".into()), "x", &none).unwrap_err().contains("not set"));
        assert!(secret_status(root, &SecretRef::Keychain("kc".into()), &kc).set);
        // Another folder never shares the key.
        let other = tempfile::tempdir().unwrap();
        assert_ne!(keychain_key(other.path(), "kc"), keychain_key(root, "kc"));
    }

    #[test]
    fn viewports_tests_and_layout_parse_and_absent_means_none() {
        let c = parse_config(
            r#"{"collections": {"rwd": {"name": "RWD", "tests": ["home"], "viewports": ["mobile", {"name": "fold", "width": 280, "height": 653, "dpr": 2.5, "touch": true}], "layoutCheck": true},
                                "plain": {"name": "Plain", "tests": ["home"]}},
                "tests": {"home": {"viewports": ["desktop"], "layoutCheck": true}, "login": {}},
                "layout": {"ignore": [".chat"], "thresholds": {"minFontPx": 11}}}"#,
        )
        .unwrap();
        let rwd = c.collection("rwd").unwrap();
        assert_eq!(rwd.viewports.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(), ["mobile", "fold"]);
        assert!(rwd.layout_check && rwd.viewports[1].touch);
        let plain = c.collection("plain").unwrap();
        assert!(plain.viewports.is_empty() && !plain.layout_check, "backward compatible: nothing set, nothing changes");
        assert_eq!(c.tests["home"].viewports[0].width, 1440);
        assert!(c.tests["home"].layout_check && !c.tests["login"].layout_check);
        assert_eq!(c.layout.ignore, [".chat"]);
        assert!((c.layout.thresholds.min_font_px - 11.0).abs() < f64::EPSILON);
        assert!(c.warnings.is_empty(), "{:?}", c.warnings);
        assert_eq!(parse_config("{}").unwrap().layout, crate::layout::LayoutConfig::default());
        for (bad, msg) in [
            (r#"{"collections": {"a": {"name": "A", "tests": [], "viewports": ["phone"]}}}"#, "collections.a.viewports[0]: unknown viewport preset"),
            (r#"{"collections": {"a": {"name": "A", "tests": [], "viewports": []}}}"#, "1 to 8 viewports"),
            (r#"{"collections": {"a": {"name": "A", "tests": [], "layoutCheck": "yes"}}}"#, "layoutCheck must be true or false"),
            (r#"{"tests": {"Bad Id": {}}}"#, "saved test ids"),
            (r#"{"tests": {"x": {"viewports": [{"width": 10, "height": 10}]}}}"#, "tests.x.viewports[0].width"),
            (r#"{"tests": []}"#, "tests must be an object"),
            (r#"{"layout": {"ignore": ".a"}}"#, "layout.ignore must be an array"),
        ] {
            let e = parse_config(bad).unwrap_err();
            assert!(e.contains(msg), "{bad}: {e}");
        }
        // tests.<id> must name a saved test, like collections.
        let unknown = parse_config(r#"{"tests": {"ghost": {"layoutCheck": true}}}"#).unwrap();
        assert!(validate_collections(&unknown, &["home"]).unwrap_err().contains("tests.ghost"));
        assert!(validate_collections(&unknown, &["ghost"]).is_ok());
    }

    #[test]
    fn collections_and_protected_envs_parse() {
        let c = parse_config(
            r#"{"envs": {"local": {"baseUrl": "http://127.0.0.1:4555"}, "prod": {"baseUrl": "https://devlab.test", "protected": true}},
                "collections": {"smoke": {"name": "Smoke", "tests": ["login-demo", "home"]}, "empty": {"name": "Empty", "tests": []}}}"#,
        )
        .unwrap();
        assert!(!c.envs["local"].protected && c.envs["prod"].protected);
        assert_eq!(c.collection("smoke").unwrap().tests, ["login-demo", "home"]);
        assert_eq!(c.collection("smoke").unwrap().name, "Smoke");
        assert!(c.collection("nope").unwrap_err().contains("empty, smoke"));
        assert!(c.warnings.is_empty(), "{:?}", c.warnings);
        for (bad, msg) in [
            (r#"{"envs": {"p": {"baseUrl": "https://p.test", "protected": "yes"}}}"#, "protected must be true or false"),
            (r#"{"collections": []}"#, "collections must be an object"),
            (r#"{"collections": {"a b": {"name": "x", "tests": []}}}"#, "collection ids"),
            (r#"{"collections": {"a": {"tests": []}}}"#, "name must be a non-empty string"),
            (r#"{"collections": {"a": {"name": "A"}}}"#, "tests must be an array"),
            (r#"{"collections": {"a": {"name": "A", "tests": ["Bad Id"]}}}"#, "tests[0] must be a saved test id"),
            (r#"{"collections": {"a": {"name": "A", "tests": ["x", "x"]}}}"#, "twice"),
        ] {
            assert!(parse_config(bad).unwrap_err().contains(msg), "{bad}");
        }
        let w = parse_config(r#"{"collections": {"a": {"name": "A", "tests": [], "color": "red"}}}"#).unwrap();
        assert_eq!(w.warnings.len(), 1);
    }

    #[test]
    fn unknown_test_ids_in_a_collection_are_an_error() {
        let c = parse_config(r#"{"collections": {"smoke": {"name": "Smoke", "tests": ["login", "gone", "also-gone"]}}}"#).unwrap();
        assert!(validate_collections(&c, &["login", "gone", "also-gone"]).is_ok());
        let e = validate_collections(&c, &["login"]).unwrap_err();
        assert!(e.contains("collections.smoke.tests") && e.contains("gone, also-gone"), "{e}");
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join(".astral")).unwrap();
        std::fs::write(root.join(".astral/config.json"), r#"{"collections": {"smoke": {"name": "Smoke", "tests": ["login"]}}}"#).unwrap();
        assert!(load_config_checked(root).unwrap_err().contains("no saved test login"));
        assert!(load_config(root).unwrap().is_some(), "the lenient load still works for single tests");
        assert!(project_info(root, "user", &|_| Ok(None)).error.unwrap().contains("no saved test login"));
        let meta = crate::saved::Meta {
            version: 1,
            id: "login".into(),
            name: "Login".into(),
            ticket: None,
            env: None,
            base_url: None,
            credentials: vec![],
            record: crate::testrun::RecordMode::Steps,
            author: crate::saved::Author::Agent,
            client: None,
            created_at: 1,
            updated_at: 1,
            temporary: false,
            expires_at: None,
            project_root: None,
            read_only: false,
            read_only_approved: false,
            viewports: vec![],
            layout_check: false,
        };
        crate::saved::write(&crate::saved::project_tests_dir(root), &meta, "1", false).unwrap();
        assert_eq!(load_config_checked(root).unwrap().unwrap().collections["smoke"].tests, ["login"]);
        let info = project_info(root, "user", &|_| Ok(None));
        assert!(info.error.is_none() && info.collections.len() == 1 && info_text(&info).contains("collection smoke «Smoke»: login"));
    }

    #[test]
    fn origins_match_across_trailing_dot_case_and_default_ports() {
        let c = parse_config(r#"{"envs": {"prod": {"baseUrl": "https://App.Example.com", "protected": true}}}"#).unwrap();
        for u in ["https://app.example.com./", "https://APP.example.com/x", "https://app.example.com:443/", "https://app.example.com.:443/y"] {
            let env = EnvConfig { name: "url".into(), base_url: Url::parse(u).unwrap(), protected: false };
            assert!(c.is_protected(&env), "{u}");
        }
        // Another host, and an IP, are other servers.
        for u in ["https://app.example.org/", "https://evilexample.com./", "https://other.example.com/", "https://93.184.216.34/"] {
            let env = EnvConfig { name: "url".into(), base_url: Url::parse(u).unwrap(), protected: false };
            assert!(!c.is_protected(&env), "{u}");
        }
    }

    #[test]
    fn protection_is_host_level_but_credentials_stay_exact() {
        let c = parse_config(r#"{"envs": {"prod": {"baseUrl": "https://app.example.co.uk", "protected": true}}}"#).unwrap();
        let env = |u: &str| EnvConfig { name: "url".into(), base_url: Url::parse(u).unwrap(), protected: false };
        // Same host, any scheme, any port, trailing dot, case.
        for u in ["http://app.example.co.uk/", "https://app.example.co.uk:8443/", "http://APP.example.co.uk.:8080/x"] {
            assert!(c.is_protected(&env(u)), "{u}");
        }
        // A sibling subdomain, the parent, another registrable domain: not covered.
        for u in ["https://staging.example.co.uk/", "https://example.co.uk/", "https://evil-example.co.uk/", "https://93.184.216.34/"] {
            assert!(!c.is_protected(&env(u)), "{u}");
        }
        // IP spellings of one address are one host; so are IPv6 forms.
        let ip = parse_config(r#"{"envs": {"l": {"baseUrl": "http://127.0.0.1:4555", "protected": true}, "v6": {"baseUrl": "http://[2001:db8:0:0:0:0:0:1]:80", "protected": true}}}"#).unwrap();
        for u in ["http://0x7f.1:9000/", "http://2130706433/", "http://127.1/", "https://[2001:db8::1]:8443/"] {
            assert!(ip.is_protected(&env(u)), "{u}");
        }
        assert!(!ip.is_protected(&env("http://127.0.0.2/")));
        // The exact origin (credentials) is unchanged.
        assert_ne!(env("http://app.example.co.uk/").origin(), env("https://app.example.co.uk/").origin());
    }

    #[test]
    fn the_refusal_says_what_is_true_about_a_read_only_test() {
        let c = parse_config(r#"{"envs": {"prod": {"baseUrl": "https://devlab.test/app", "protected": true}}}"#).unwrap();
        let prod = c.env(Some("prod")).unwrap();
        let plain = check_protected_claim(&c, prod, "pay", false, ReadOnlyClaim::Undeclared).unwrap_err();
        assert!(plain.contains("test pay is not marked readOnly"), "{plain}");
        let app = check_protected_claim(&c, prod, "pay", false, ReadOnlyClaim::NeedsAppApproval).unwrap_err();
        assert!(app.contains("test pay is marked readOnly but has no current approval (never approved in this Astral, or it changed since it was approved): approve it in Astral → Tests"), "{app}");
        assert!(!app.contains("not marked readOnly"), "{app}");
        let hdr = check_protected_claim(&c, prod, "pay", false, ReadOnlyClaim::NeedsHeaderApproval).unwrap_err();
        assert!(hdr.contains("marked readOnly") && hdr.contains("readOnlyApproved") && hdr.contains("human author") && !hdr.contains("Tests"), "{hdr}");
        assert!(check_protected_claim(&c, prod, "pay", true, ReadOnlyClaim::NeedsAppApproval).is_ok());
    }

    #[test]
    fn protected_envs_only_run_read_only_tests() {
        let c = parse_config(r#"{"envs": {"local": {"baseUrl": "http://127.0.0.1:4555"}, "prod": {"baseUrl": "https://devlab.test/app", "protected": true}}}"#).unwrap();
        let prod = c.env(Some("prod")).unwrap();
        let local = c.env(Some("local")).unwrap();
        assert!(check_protected(&c, prod, "login", true).is_ok());
        let e = check_protected(&c, prod, "checkout", false).unwrap_err();
        assert!(e.contains("checkout") && e.contains("\"prod\" is protected") && e.contains("readOnly"), "{e}");
        assert!(check_protected(&c, local, "checkout", false).is_ok());
        assert!(check_protected(&c, None, "checkout", false).is_ok());
        // A bare URL on a protected origin is protected too.
        let url = EnvConfig { name: "url".into(), base_url: Url::parse("https://devlab.test/other").unwrap(), protected: false };
        assert!(check_protected(&c, Some(&url), "checkout", false).is_err());
        // So is another scheme or port of the same host (#115 F3).
        let http = EnvConfig { name: "url".into(), base_url: Url::parse("http://devlab.test:8080").unwrap(), protected: false };
        assert!(check_protected(&c, Some(&http), "checkout", false).is_err());
        let other = EnvConfig { name: "url".into(), base_url: Url::parse("https://staging.devlab.test").unwrap(), protected: false };
        assert!(check_protected(&c, Some(&other), "checkout", false).is_ok());
        let info = project_info(Path::new("/nonexistent-astral-root"), "user", &|_| Ok(None));
        assert!(info.envs.is_empty());
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".astral")).unwrap();
        std::fs::write(dir.path().join(".astral/config.json"), r#"{"envs": {"a": {"baseUrl": "https://devlab.test/x"}, "prod": {"baseUrl": "https://devlab.test", "protected": true}}}"#).unwrap();
        let info = project_info(dir.path(), "user", &|_| Ok(None));
        assert!(info.envs.iter().all(|e| e.protected), "an env on a protected origin is reported protected");
    }

    #[test]
    fn envs_are_saved_keeping_everything_else() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let edit = |name: &str, url: &str, protected: bool| EnvEdit { name: name.into(), base_url: url.into(), protected };
        // No .astral yet: created.
        let c = save_envs(root, &[edit("local", "http://127.0.0.1:4555", false)], &DefaultEnvEdit::Set("local")).unwrap();
        assert_eq!(c.default_env.as_deref(), Some("local"));
        let cfg = root.join(".astral/config.json");
        std::fs::write(
            &cfg,
            r#"{"project": "devlab", "x-team": {"a": 1}, "defaultEnv": "staging",
                "envs": {"local": {"baseUrl": "http://127.0.0.1:4555", "note": "keep me"}, "staging": {"baseUrl": "https://s.test"}},
                "credentials": {"demo": {"password": {"local": "pw"}}}, "collections": {"smoke": {"name": "Smoke", "tests": []}}}"#,
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&cfg, std::fs::Permissions::from_mode(0o644)).unwrap();
        }
        let c = save_envs(root, &[edit("local", "http://127.0.0.1:4556", false), edit("prod", "https://devlab.test", true)], &DefaultEnvEdit::Keep).unwrap();
        assert!(c.envs["prod"].protected && c.default_env.is_none(), "defaultEnv dropped with its env");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&cfg).unwrap()).unwrap();
        assert_eq!(v["x-team"]["a"], 1, "unknown keys kept");
        assert_eq!(v["envs"]["local"]["note"], "keep me", "an env's unknown keys kept");
        assert_eq!(v["envs"]["local"]["baseUrl"], "http://127.0.0.1:4556");
        assert!(v["envs"].get("staging").is_none() && v["credentials"]["demo"]["password"]["local"] == "pw" && v["collections"]["smoke"]["name"] == "Smoke");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&cfg).unwrap().permissions().mode() & 0o777, 0o644, "a repo file keeps its permissions");
        }
        let before = std::fs::read_to_string(&cfg).unwrap();
        for (envs, msg) in [
            (vec![edit("bad name", "https://x.test", false)], "env name"),
            (vec![edit("a", "https://x.test", false), edit("a", "https://y.test", false)], "twice"),
            (vec![edit("a", "ftp://x.test", false)], "http(s)"),
            (vec![edit("a", "https://u:p@x.test", false)], "user or password"),
        ] {
            assert!(save_envs(root, &envs, &DefaultEnvEdit::Keep).unwrap_err().contains(msg), "{msg}");
        }
        assert!(save_envs(root, &[edit("a", "https://x.test", false)], &DefaultEnvEdit::Set("zzz")).unwrap_err().contains("defaultEnv"));
        assert_eq!(std::fs::read_to_string(&cfg).unwrap(), before, "nothing written when invalid");
        assert!(!root.join(".astral/config.json.tmp").exists());
        let c = save_envs(root, &[edit("a", "https://x.test", false)], &DefaultEnvEdit::Clear).unwrap();
        assert!(c.default_env.is_none() && !c.envs["a"].protected);
        std::fs::write(&cfg, "[1]").unwrap();
        assert!(save_envs(root, &[], &DefaultEnvEdit::Keep).unwrap_err().contains("not a JSON object"));
    }

    #[test]
    fn totp_matches_rfc_6238() {
        // RFC 6238 SHA-1 seed "12345678901234567890" in base32.
        let seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        assert_eq!(totp(seed, 59).unwrap(), "287082");
        assert_eq!(totp(seed, 1_111_111_109).unwrap(), "081804");
        assert_eq!(totp(&seed.to_lowercase(), 1_234_567_890).unwrap(), "005924");
        assert!(totp("not base32!", 0).is_err());
    }

    #[test]
    fn roots_and_projects() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!qualifies(dir.path()));
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        assert!(qualifies(dir.path()));
        let uri = Url::from_file_path(dir.path()).unwrap().to_string();
        assert_eq!(root_of_uri(&uri).unwrap(), dir.path());
        assert!(root_of_uri("https://x.test/").is_none());
        let p = dir.path().join("projects.json");
        save_projects(&p, &[ProjectEntry { root: "/a".into(), added_at: 1 }]).unwrap();
        assert_eq!(load_projects(&p)[0].root, "/a");
        #[cfg(unix)]
        {
            let link = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(dir.path(), link.path().join(".astral")).unwrap();
            assert!(load_config(link.path()).unwrap_err().contains("symlink"));
        }
    }
}
