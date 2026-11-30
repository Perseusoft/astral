//! Runs the Node unit tests of `js/agent.js`'s pure half (snapshot shaping,
//! compact/interactive modes, truncation and lazy refs, fingerprint helpers)
//! — `tests/js/agent_transforms.test.mjs` — and of `js/capture.js`'s Error
//! Inbox capture — `tests/js/capture_errors.test.mjs` — and DevTools feed —
//! `tests/js/capture_feed.test.mjs` — and its stream capture —
//! `tests/js/capture_streams.test.mjs`. Skipped, loudly, when `node` is not
//! on PATH; CI images and dev machines for this repo have it (pnpm).

use std::process::Command;

#[test]
fn agent_js_transforms_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/agent_transforms.test.mjs"));
}

/// Action cues (#112) against a fake DOM: the hand-over with the test-run markers.
#[test]
fn agent_js_cues_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/agent_cue.test.mjs"));
}

/// Screenshot evidence (#134, #136, #139): region, masks, drawer, clean-up.
#[test]
fn agent_js_shots_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/agent_shot.test.mjs"));
}

/// `js/agent.js` against a real DOM (jsdom, skipped without it): typing into the
/// focused element (#143), CSS locators (#144), coverage (#145), key focus (#146).
#[test]
fn agent_js_dom_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/agent_dom.test.mjs"));
}

/// `upload` (#151) in `js/agent.js` against a real DOM (jsdom, skipped without it):
/// finding the file input, building the FileList from bytes, input and change.
#[test]
fn agent_js_upload_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/agent_upload.test.mjs"));
}

/// `js/capture.js`'s Error Inbox half: actions, failed/slow/aborted requests,
/// console errors, exceptions, rejections, resources, redaction, modes.
#[test]
fn capture_js_errors_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/capture_errors.test.mjs"));
}

/// `js/capture.js`'s DevTools-feed half: request ids, pending reports,
/// actions, initiators, console call sites, navigation marks.
#[test]
fn capture_js_feed_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/capture_feed.test.mjs"));
}

/// `js/capture.js`'s stream capture (#161): WebSocket and EventSource wrapping,
/// streamed fetch bodies, the rings, the agent's send.
#[test]
fn capture_js_streams_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/capture_streams.test.mjs"));
}

/// `astral.fetch` (#138) in `js/capture.js` and `evalValue` (#139) in `js/agent.js`.
#[test]
fn script_io_js_under_node() {
    run_node_test(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/js/script_io.test.mjs"));
}

fn run_node_test(script: &str) {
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
