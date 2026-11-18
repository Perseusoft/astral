//! "Share logs…": a zip of the app logs with every line redacted, for a user to
//! attach to a message by hand. Entries are stored (not compressed): the logs
//! are small and this needs no dependency.

use std::path::Path;

use super::redact::redact;

/// Most of each log that goes in (its tail).
const TAIL_BYTES: u64 = 1024 * 1024;
const MAX_LINE_CHARS: usize = 20_000;

/// The logs worth sharing, relative to the app directory.
pub const LOG_FILES: [&str; 6] = ["astral.log", "astral.log.1", "devmcp-audit.log", "devmcp-audit.log.1", "astral-mcp.log", "astral-mcp.log.1"];

fn crc32(data: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &b in data {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

/// Names are ours (fixed ASCII), sizes are bounded by [`TAIL_BYTES`], so the
/// 32-bit fields cannot overflow.
fn u32_of(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// A zip archive of stored entries (DOS time 1980-01-01; the file names carry what matters).
#[must_use]
pub fn build_zip(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    for (name, data) in entries {
        let offset = u32_of(out.len());
        let crc = crc32(data);
        let name_b = name.as_bytes();
        let name_len = u16::try_from(name_b.len()).unwrap_or(u16::MAX);
        // Local file header.
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&[20, 0, 0x00, 0x08, 0, 0, 0, 0, 0x21, 0]); // version, flags (UTF-8), method 0, time, date
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&u32_of(data.len()).to_le_bytes());
        out.extend_from_slice(&u32_of(data.len()).to_le_bytes());
        out.extend_from_slice(&name_len.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name_b);
        out.extend_from_slice(data);
        // Central directory entry.
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&[20, 0, 20, 0, 0x00, 0x08, 0, 0, 0, 0, 0x21, 0]);
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&u32_of(data.len()).to_le_bytes());
        central.extend_from_slice(&u32_of(data.len()).to_le_bytes());
        central.extend_from_slice(&name_len.to_le_bytes());
        central.extend_from_slice(&[0u8; 12]); // extra, comment, disk, internal attrs (2 each) + external attrs (4)
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name_b);
    }
    let cd_offset = u32_of(out.len());
    let cd_len = u32_of(central.len());
    out.extend_from_slice(&central);
    let count = u16::try_from(entries.len()).unwrap_or(u16::MAX);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0]);
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_len.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

/// Redact text line by line (so a cut at the start of a tail loses one partial line, not the rule).
#[must_use]
pub fn redact_log(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for line in text.lines() {
        let line: String = line.chars().take(MAX_LINE_CHARS).collect();
        out.push_str(&redact(&line));
        out.push('\n');
    }
    out
}

/// The last [`TAIL_BYTES`] of a file as text, starting at a line boundary.
fn read_tail(path: &Path) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let cut = len > TAIL_BYTES;
    if cut {
        f.seek(SeekFrom::Start(len - TAIL_BYTES)).ok()?;
    }
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf).into_owned();
    Some(if cut { text.split_once('\n').map_or(String::new(), |(_, rest)| rest.to_owned()) } else { text })
}

/// Is there any log file to put in the zip (so something to redact)?
#[must_use]
pub fn has_logs(app_dir: &Path) -> bool {
    LOG_FILES.iter().any(|n| app_dir.join(n).is_file())
}

/// The zip's entries for the logs in `app_dir`, plus `system.txt`.
#[must_use]
pub fn collect(app_dir: &Path) -> Vec<(String, Vec<u8>)> {
    let mut entries = vec![(
        "system.txt".to_owned(),
        format!(
            "Astral {}\nos: {} {}\narch: {}\nsession: {}\ncreated: {}\n\nEvery line of these logs was redacted on this machine before it was written here: home folder, URL queries, emails, tokens and long keys are masked.\n",
            env!("CARGO_PKG_VERSION"),
            super::model::os_name(),
            super::model::os_version(),
            super::model::arch_name(),
            super::session_id(),
            super::model::rfc3339_now()
        )
        .into_bytes(),
    )];
    for name in LOG_FILES {
        if let Some(text) = read_tail(&app_dir.join(name)) {
            entries.push((name.to_owned(), redact_log(&text).into_bytes()));
        }
    }
    entries
}

/// `astral-logs-<yyyymmddThhmmss>.zip`: two shares never collide.
#[must_use]
pub fn unique_zip_name() -> String {
    // Seconds and milliseconds, so two shares in the same second do not collide.
    let now = super::model::now_ms();
    let stamp: String = super::model::rfc3339_from_ms(now).chars().take(19).filter(|c| *c != '-' && *c != ':').collect();
    format!("astral-logs-{stamp}-{:03}.zip", now.rem_euclid(1000))
}

/// Write the zip to `path` without following a symlink there: refuse one, write
/// a sibling temp file created exclusively (`create_new`, `0600` on Unix), then
/// rename it into place. A failure leaves no temp file behind.
///
/// # Errors
///
/// A symlink or directory at `path`, or any I/O failure.
pub fn write_zip(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    if let Ok(meta) = std::fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() || meta.is_dir() {
            return Err(format!("{} is a link or a folder; choose another file name", path.display()));
        }
    }
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let tmp = parent.join(format!(".astral-logs-{}.tmp", uuid::Uuid::new_v4()));
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let result = o.open(&tmp).and_then(|mut f| {
        f.write_all(bytes)?;
        f.sync_all()?;
        std::fs::rename(&tmp, path)
    });
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("could not write {}: {e}", path.display()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zip_names_are_well_formed_and_carry_milliseconds() {
        let n = unique_zip_name();
        assert!(n.starts_with("astral-logs-") && n.ends_with(".zip") && n.len() == "astral-logs-20261118T184338-123.zip".len(), "{n}");
    }

    #[test]
    fn the_zip_is_written_privately_through_a_temp_file_and_never_through_a_symlink() {
        let d = tempfile::tempdir().unwrap();
        let target = d.path().join("out.zip");
        write_zip(&target, b"PK-data").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"PK-data");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o600);
            let victim = d.path().join("victim");
            std::fs::write(&victim, "keep").unwrap();
            let link = d.path().join("link.zip");
            std::os::unix::fs::symlink(&victim, &link).unwrap();
            assert!(write_zip(&link, b"x").is_err());
            assert_eq!(std::fs::read_to_string(&victim).unwrap(), "keep");
        }
        let leftovers: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).collect();
        assert!(leftovers.is_empty());
        // A missing folder fails cleanly.
        assert!(write_zip(&d.path().join("nope").join("x.zip"), b"x").is_err());
    }

    #[test]
    fn crc32_matches_the_standard_check_value() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(crc32(b""), 0);
    }

    fn u32_at(b: &[u8], i: usize) -> u32 {
        u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
    }

    #[test]
    fn the_archive_has_a_consistent_directory() {
        let zip = build_zip(&[("a.log".into(), b"hello".to_vec()), ("b.log".into(), b"world!!".to_vec())]);
        // End of central directory.
        let eocd = zip.len() - 22;
        assert_eq!(u32_at(&zip, eocd), 0x0605_4b50);
        assert_eq!(u16::from_le_bytes([zip[eocd + 10], zip[eocd + 11]]), 2);
        let cd_off = u32_at(&zip, eocd + 16) as usize;
        assert_eq!(u32_at(&zip, cd_off), 0x0201_4b50);
        // First entry: local header at offset 0, CRC and sizes agree with the directory.
        assert_eq!(u32_at(&zip, 0), 0x0403_4b50);
        assert_eq!(u32_at(&zip, 14), crc32(b"hello"));
        assert_eq!(u32_at(&zip, cd_off + 16), crc32(b"hello"));
        assert_eq!(u32_at(&zip, cd_off + 20), 5);
        assert_eq!(&zip[30..35], b"a.log");
        assert_eq!(&zip[35..40], b"hello");
        // Second entry's directory record points at its local header.
        let second = cd_off + 46 + 5;
        assert_eq!(u32_at(&zip, second), 0x0201_4b50);
        let off2 = u32_at(&zip, second + 42) as usize;
        assert_eq!(u32_at(&zip, off2), 0x0403_4b50);
        assert_eq!(&zip[off2 + 30..off2 + 35], b"b.log");
    }

    #[test]
    fn logs_are_redacted_line_by_line_and_a_tail_starts_on_a_line() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("astral.log"), "GET https://x.io/a?token=zz\nBearer abc.def\nmail jane@x.io\n").unwrap();
        let big = format!("{}\nsecond line\n", "x".repeat(TAIL_BYTES as usize + 10));
        std::fs::write(dir.path().join("astral.log.1"), big).unwrap();
        let entries = collect(dir.path());
        let names: Vec<&str> = entries.iter().map(|e| e.0.as_str()).collect();
        assert_eq!(names, ["system.txt", "astral.log", "astral.log.1"]);
        let log = String::from_utf8(entries[1].1.clone()).unwrap();
        assert_eq!(log, "GET https://x.io/a\nBearer [redacted]\nmail [email]\n");
        assert_eq!(String::from_utf8(entries[2].1.clone()).unwrap(), "second line\n");
        assert!(!String::from_utf8_lossy(&entries[0].1).contains("jane"));
    }
}
