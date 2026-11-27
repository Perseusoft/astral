//! `src/commands/js/find.js` (#156) under node + jsdom: `tests/js/find.test.mjs`.
//! Skipped, loudly, when `node` is not installed.

use std::process::Command;

#[test]
fn find_js_under_node() {
    let script = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/find.test.mjs");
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
