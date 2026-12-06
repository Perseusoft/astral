//! The landing's MCP reference must match the server's catalogue.

#[test]
fn committed_tools_json_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps/landing/src/data/mcp-tools.json");
    // A Windows checkout may turn LF into CRLF (core.autocrlf); the content is what counts.
    let committed = std::fs::read_to_string(path).unwrap_or_default().replace("\r\n", "\n");
    assert!(
        committed == astral_mcp::tools_export::render_string(),
        "apps/landing/src/data/mcp-tools.json is stale. Regenerate it with:\n  cargo run -q -p astral-mcp -- tools --json > apps/landing/src/data/mcp-tools.json"
    );
}

#[test]
fn export_has_no_machine_specific_text() {
    let s = astral_mcp::tools_export::render_string();
    for bad in ["/Users/", "/home/", "C:\\\\Users"] {
        assert!(!s.contains(bad), "export contains {bad}");
    }
}
