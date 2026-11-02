//! Runs the Node unit tests of `js/agent.js`'s pure half (snapshot shaping,
//! compact/interactive modes, truncation and lazy refs, fingerprint helpers)
//! — `tests/js/agent_transforms.test.mjs`. Skipped, loudly, when `node` is not
//! on PATH; CI images and dev machines for this repo have it (pnpm).

use std::process::Command;

#[test]
fn agent_js_transforms_under_node() {
    let script = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/agent_transforms.test.mjs");
    let out = match Command::new("node").arg("--test").arg(script).output() {
        Ok(o) => o,
        Err(e) => {
            eprintln!("SKIPPED: node is not available ({e}); run `node --test {script}` by hand");
            return;
        }
    };
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(out.status.success(), "node --test failed:\n{stdout}\n{stderr}");
    assert!(stdout.contains("# fail 0") || stdout.contains("ℹ fail 0"), "{stdout}");
}
