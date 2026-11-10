//! Text-level operations on `CHANGELOG.md` (Keep a Changelog format).
//!
//! Deliberately line-based rather than a Markdown parse: the bump has to leave
//! every byte it does not own exactly as the human wrote it, and the shape it
//! relies on is the small fixed grammar Keep a Changelog defines:
//!
//! ```text
//! ## [Unreleased]
//! ### Added
//! - ...
//! ## [1.2.3] - 2026-01-31
//! ...
//! [Unreleased]: https://github.com/o/r/compare/v1.2.3...HEAD
//! [1.2.3]: https://github.com/o/r/compare/v1.2.2...v1.2.3
//! ```
//!
//! The desktop app has its own *structured* parser of the same file
//! (`apps/desktop/src-tauri/src/changelog.rs`); this one only finds, extracts
//! and moves sections.

/// The label of a `## [label] ...` heading, or `None` for any other line.
pub fn heading_label(line: &str) -> Option<&str> {
    let rest = line.strip_prefix("## ")?.trim_start();
    let rest = rest.strip_prefix('[')?;
    let end = rest.find(']')?;
    Some(&rest[..end])
}

/// A link reference definition (`[label]: url`) — the block at the bottom of
/// the file, which ends the last section.
pub fn is_link_definition(line: &str) -> bool {
    line.starts_with('[') && line.contains("]: ")
}

/// Line index range `(heading, body_start, body_end)` of the section labelled
/// `label`. `body_end` is exclusive and stops at the next `## ` heading or the
/// link-definition block.
fn locate(lines: &[&str], label: &str) -> Option<(usize, usize, usize)> {
    let heading = lines
        .iter()
        .position(|l| heading_label(l).is_some_and(|h| h.eq_ignore_ascii_case(label)))?;
    let body_start = heading + 1;
    let body_end = lines[body_start..]
        .iter()
        .position(|l| l.starts_with("## ") || is_link_definition(l))
        .map_or(lines.len(), |offset| body_start + offset);
    Some((heading, body_start, body_end))
}

/// The body of one section (everything between its heading and the next),
/// trimmed of surrounding blank lines. `None` if there is no such heading.
pub fn section(text: &str, label: &str) -> Option<String> {
    let lines: Vec<&str> = text.lines().collect();
    let (_, start, end) = locate(&lines, label)?;
    Some(lines[start..end].join("\n").trim().to_owned())
}

/// Whether a section body carries at least one bullet with text in it. A body
/// made only of `### Added` headings is empty.
pub fn has_entries(body: &str) -> bool {
    body.lines().any(|l| {
        let t = l.trim_start();
        t.strip_prefix("- ")
            .or_else(|| t.strip_prefix("* "))
            .is_some_and(|item| !item.trim().is_empty())
    })
}

/// Backstop on the size of the notes that go into `latest.json`. The extraction
/// stops at the next `## ` heading, so this only catches a runaway one; it must
/// stay above any legitimate section (0.2.1's is about 9000 characters).
pub const NOTES_MAX_CHARS: usize = 32_000;

/// The release workflow's judgement of a notes body, run before any build: no
/// `## ` heading inside it (the extraction ran past its section) and within
/// [`NOTES_MAX_CHARS`]. An empty body is allowed: the manifest then falls back
/// to the commit subject.
///
/// # Errors
///
/// Saying which rule failed.
pub fn validate_notes(notes: &str) -> Result<(), String> {
    if notes.lines().any(|l| l.starts_with("## ")) {
        return Err("contains another version's `## ` heading; the extraction ran past its section".into());
    }
    let len = notes.chars().count();
    if len > NOTES_MAX_CHARS {
        return Err(format!(
            "is {len} characters (limit {NOTES_MAX_CHARS}); the extraction ran past its section"
        ));
    }
    Ok(())
}

/// Turn `[Unreleased]` into `[version] - date` and open a fresh, empty
/// `[Unreleased]` above it. Updates the compare links at the bottom when the
/// file has them.
///
/// # Errors
///
/// When there is no `[Unreleased]` heading, or `version` already has one.
pub fn release(text: &str, version: &str, previous: &str, date: &str) -> Result<String, String> {
    let lines: Vec<&str> = text.lines().collect();
    if locate(&lines, version).is_some() {
        return Err(format!("CHANGELOG.md already has a section for [{version}]"));
    }
    let (heading, start, end) =
        locate(&lines, "Unreleased").ok_or("CHANGELOG.md has no `## [Unreleased]` heading")?;

    let body = lines[start..end].join("\n");
    let body = body.trim();

    let mut out: Vec<String> = Vec::with_capacity(lines.len() + 6);
    out.extend(lines[..heading].iter().map(|l| (*l).to_owned()));
    out.push("## [Unreleased]".to_owned());
    out.push(String::new());
    out.push(format!("## [{version}] - {date}"));
    if !body.is_empty() {
        out.push(String::new());
        out.extend(body.lines().map(str::to_owned));
    }
    out.push(String::new());

    for line in &lines[end..] {
        let Some(url) = line.strip_prefix("[Unreleased]: ") else {
            out.push((*line).to_owned());
            continue;
        };
        // `https://github.com/o/r/compare/vOLD...HEAD` → base `https://github.com/o/r`.
        match url.find("/compare/") {
            Some(cut) => {
                let base = &url[..cut];
                out.push(format!("[Unreleased]: {base}/compare/v{version}...HEAD"));
                out.push(format!("[{version}]: {base}/compare/v{previous}...v{version}"));
            }
            None => out.push((*line).to_owned()),
        }
    }

    let mut joined = out.join("\n");
    if text.ends_with('\n') {
        joined.push('\n');
    }
    Ok(joined)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "\
# Changelog

Intro.

## [Unreleased]

### Added

- New thing.

### Fixed

- Old bug.

## [0.1.10] - 2026-10-21

### Fixed

- Menus.

[Unreleased]: https://github.com/o/r/compare/v0.1.10...HEAD
[0.1.10]: https://github.com/o/r/compare/v0.1.9...v0.1.10
";

    #[test]
    fn a_section_is_the_text_between_its_heading_and_the_next() {
        assert_eq!(section(SAMPLE, "0.1.10").unwrap(), "### Fixed\n\n- Menus.");
        assert_eq!(
            section(SAMPLE, "Unreleased").unwrap(),
            "### Added\n\n- New thing.\n\n### Fixed\n\n- Old bug."
        );
        assert!(section(SAMPLE, "9.9.9").is_none());
    }

    #[test]
    fn notes_with_a_version_heading_or_too_long_are_refused() {
        assert!(validate_notes("").is_ok());
        assert!(validate_notes("### Added\n- A.").is_ok());
        assert!(validate_notes("- A.\n## [0.1.0] - 2026-01-01\n- B.").is_err());
        assert!(validate_notes(&"x".repeat(NOTES_MAX_CHARS)).is_ok());
        assert!(validate_notes(&"x".repeat(NOTES_MAX_CHARS + 1)).is_err());
    }

    #[test]
    fn headings_alone_are_not_entries() {
        assert!(!has_entries("### Added\n\n### Fixed\n"));
        assert!(!has_entries("- \n"));
        assert!(has_entries("### Added\n\n- One.\n"));
        assert!(has_entries("* One.\n"));
    }

    #[test]
    fn release_moves_unreleased_under_the_version_and_reopens_it() {
        let out = release(SAMPLE, "0.1.11", "0.1.10", "2026-11-03").unwrap();
        assert!(out.contains(
            "## [Unreleased]\n\n## [0.1.11] - 2026-11-03\n\n### Added\n\n- New thing.\n\n### Fixed\n\n- Old bug.\n\n## [0.1.10] - 2026-10-21"
        ));
        assert_eq!(section(&out, "Unreleased").unwrap(), "");
        assert!(out.contains("[Unreleased]: https://github.com/o/r/compare/v0.1.11...HEAD\n"));
        assert!(out.contains("[0.1.11]: https://github.com/o/r/compare/v0.1.10...v0.1.11\n"));
        assert!(out.contains("[0.1.10]: https://github.com/o/r/compare/v0.1.9...v0.1.10\n"));
        assert!(out.ends_with('\n'));
        // The intro is carried over byte for byte.
        assert!(out.starts_with("# Changelog\n\nIntro.\n\n## [Unreleased]\n"));
    }

    #[test]
    fn releasing_twice_is_refused() {
        let once = release(SAMPLE, "0.1.11", "0.1.10", "2026-11-03").unwrap();
        assert!(release(&once, "0.1.11", "0.1.10", "2026-11-03").is_err());
    }

    #[test]
    fn a_file_without_link_definitions_is_released_too() {
        let text = "## [Unreleased]\n- A.\n## [1.0.0] - 2026-01-01\n- B.\n";
        let out = release(text, "1.0.1", "1.0.0", "2026-02-02").unwrap();
        assert_eq!(
            out,
            "## [Unreleased]\n\n## [1.0.1] - 2026-02-02\n\n- A.\n\n## [1.0.0] - 2026-01-01\n- B.\n"
        );
    }
}
