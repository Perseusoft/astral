//! Collections, protected envs and read-only tests (#36), as the app
//! applies them. Nothing is parsed here: `astral_mcp::project` reads
//! `collections`, `envs.<name>.protected` and the `readOnly` header, and owns
//! the rule (`check_protected`, with its English refusal) and the
//! collection plan (`collections::plan`, the same skip plan the app uses).
//!
//! * A protected env runs only `readOnly` tests; an env counts as protected
//!   when it is marked so **or** shares its origin with a protected env
//!   (a bare URL on a protected origin included).
//! * In a collection, a non-`readOnly` test on a protected env is skipped
//!   with the refusal as its reason (JUnit `<skipped>`); a test named with
//!   `--test` is refused instead (exit 2).

use std::path::Path;

use astral_mcp::collections::{self, Plan};
use astral_mcp::project::{self, EnvConfig, ProjectConfig};

pub use astral_mcp::project::{Collection, ReadOnlyClaim};

/// May this test run on this env? The app's rule and wording.
///
/// # Errors
///
/// The refusal (`project::protected_refusal`).
pub fn may_run(cfg: &ProjectConfig, env: Option<&EnvConfig>, test_id: &str, read_only: bool, claim: project::ReadOnlyClaim) -> Result<(), String> {
    project::check_protected_claim(cfg, env, test_id, read_only, claim)
}

/// Is this env protected (by its flag or its origin)?
#[must_use]
pub fn is_protected(cfg: &ProjectConfig, env: &EnvConfig) -> bool {
    cfg.is_protected(env)
}

/// A collection's run plan: its env, and each test with its skip reason.
///
/// # Errors
///
/// Unknown collection, test or env.
pub fn collection_plan(root: &Path, cfg: &ProjectConfig, id: &str, env: Option<&str>) -> Result<Plan, String> {
    // The headless runner trusts the header (see `astral_mcp::approvals`).
    collections::plan(&astral_mcp::approvals::ReadOnlyTrust::Header, root, cfg, id, env)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> ProjectConfig {
        project::parse_config(r#"{"envs":{"prod":{"baseUrl":"https://lab.test","protected":true},"local":{"baseUrl":"http://127.0.0.1:4555"}}}"#).unwrap()
    }

    #[test]
    fn protected_envs_run_only_read_only_tests_and_origins_count() {
        let c = cfg();
        let prod = c.envs["prod"].clone();
        let local = c.envs["local"].clone();
        assert!(may_run(&c, Some(&prod), "a", true, ReadOnlyClaim::Undeclared).is_ok());
        assert!(may_run(&c, Some(&prod), "a", false, ReadOnlyClaim::Undeclared).unwrap_err().contains("readOnly"));
        assert!(may_run(&c, Some(&local), "a", false, ReadOnlyClaim::Undeclared).is_ok());
        let bare = EnvConfig { name: "url".into(), base_url: url::Url::parse("https://lab.test/x").unwrap(), protected: false };
        assert!(is_protected(&c, &bare), "a bare URL on a protected origin is protected");
    }
}
