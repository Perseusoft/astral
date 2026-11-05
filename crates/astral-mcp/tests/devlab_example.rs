//! The example Astral project shipped in `tools/devlab/.astral` (#32) parses
//! with the real config and saved-test loaders.

use std::path::PathBuf;

use astral_mcp::project::{load_config, secrets_local_ignored, Ignored};
use astral_mcp::saved;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tools/devlab")
}

#[test]
fn devlab_config_parses() {
    let cfg = load_config(&root()).expect("config valid").expect("config present");
    assert_eq!(cfg.project.as_deref(), Some("DevLab"));
    let env = cfg.env(None).unwrap().expect("default env");
    assert_eq!(env.origin(), "http://127.0.0.1:4555");
    assert!(cfg.credentials.contains_key("devlab.demo"));
}

#[test]
fn devlab_saved_test_parses_and_uses_declared_credentials() {
    let t = saved::read(&saved::project_tests_dir(&root()), "login-demo").expect("saved test");
    assert_eq!(t.meta.name, "Login demo with a saved credential");
    assert_eq!(t.meta.ticket.as_deref(), Some("Perseusoft/astral#31"));
    assert_eq!(t.meta.env.as_deref(), Some("local"));
    assert_eq!(t.meta.credentials, vec!["devlab.demo"]);
    assert!(saved::uses_test(&t.source));
    assert_eq!(saved::credential_refs(&t.source), vec!["devlab.demo"]);
}

#[test]
fn devlab_secrets_file_is_ignored() {
    assert!(matches!(secrets_local_ignored(&root()), Ignored::Yes));
}
