//! `--instructions`: the Astral section of a project's `AGENTS.md` (or
//! `GEMINI.md`), between marker comments so that re-running replaces it
//! instead of appending a second copy.

pub use super::jsonmerge::Outcome;

/// The section's text, shipped in the repo as `integrations/agents-md/ASTRAL.md`.
pub const SECTION: &str = include_str!("../../../../integrations/agents-md/ASTRAL.md");

pub const BEGIN: &str = "<!-- astral:begin -->";
pub const END: &str = "<!-- astral:end -->";
const BEGIN_NOTE: &str = "<!-- Managed by `astral-mcp setup --instructions`: edits between these markers are replaced on the next run. -->";

fn block(section: &str) -> String {
    format!("{BEGIN}\n{BEGIN_NOTE}\n{}\n{END}\n", section.trim_end())
}

/// Insert or refresh the managed block in `existing`.
///
/// # Errors
///
/// Unbalanced or repeated markers (someone edited them by hand): the file is
/// left for the user to fix.
pub fn merge(existing: Option<&str>, section: &str) -> Result<Outcome, String> {
    let text = existing.unwrap_or("");
    let wanted = block(section);
    let begins = text.matches(BEGIN).count();
    let ends = text.matches(END).count();
    match (begins, ends) {
        (0, 0) => {
            let mut out = text.trim_end().to_owned();
            if !out.is_empty() {
                out.push_str("\n\n");
            }
            out.push_str(&wanted);
            Ok(Outcome::Changed(out))
        }
        (1, 1) => {
            let start = text.find(BEGIN).unwrap_or(0);
            let end_at = text.find(END).unwrap_or(0);
            if end_at < start {
                return Err(format!("the {END} marker comes before {BEGIN}"));
            }
            let mut after = end_at + END.len();
            if text[after..].starts_with('\n') {
                after += 1;
            }
            let out = format!("{}{wanted}{}", &text[..start], &text[after..]);
            if out == text {
                Ok(Outcome::Unchanged)
            } else {
                Ok(Outcome::Changed(out))
            }
        }
        _ => Err(format!("expected one {BEGIN} … {END} block, found {begins} begin and {ends} end markers")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn changed(o: Outcome) -> String {
        match o {
            Outcome::Changed(s) => s,
            Outcome::Unchanged => panic!("expected a change"),
        }
    }

    #[test]
    fn appends_once_then_refreshes_in_place() {
        let mine = "# Project\n\nUse pnpm.\n";
        let once = changed(merge(Some(mine), "## Astral\nv1\n").unwrap());
        assert!(once.starts_with("# Project\n\nUse pnpm.\n\n<!-- astral:begin -->\n"), "{once}");
        assert_eq!(merge(Some(&once), "## Astral\nv1\n").unwrap(), Outcome::Unchanged);
        let tail = format!("{once}\n## After\n");
        let updated = changed(merge(Some(&tail), "## Astral\nv2\n").unwrap());
        assert!(updated.contains("v2") && !updated.contains("v1") && updated.ends_with("<!-- astral:end -->\n\n## After\n"), "{updated}");
        assert_eq!(updated.matches(BEGIN).count(), 1);
    }

    #[test]
    fn creates_the_file_and_rejects_broken_markers() {
        assert!(changed(merge(None, "x").unwrap()).starts_with(BEGIN));
        assert!(merge(Some("<!-- astral:begin -->\nno end\n"), "x").is_err());
        assert!(merge(Some("<!-- astral:end -->\n<!-- astral:begin -->\n"), "x").is_err());
    }

    #[test]
    fn the_shipped_section_names_real_tools() {
        for tool in ["test_save", "test_run", "test_run_get", "test_open_in_astral", "astral_project_info", "test_list", "run_script", "open_tab", "activate_tab", "close_tab"] {
            assert!(crate::policy::spec(tool).is_some(), "{tool} is not an MCP tool");
            assert!(SECTION.contains(tool), "ASTRAL.md does not mention {tool}");
        }
        assert!(!SECTION.contains(BEGIN) && !SECTION.contains(END));
        assert!(SECTION.contains("profile: \"ephemeral\"") && SECTION.contains("another agent"), "ASTRAL.md lost the own-window guidance");
    }
}
