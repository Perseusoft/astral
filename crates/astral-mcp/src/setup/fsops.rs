//! Reading, backing up and rewriting a client's config file, and the
//! `--dry-run` diff.
//!
//! Invariants:
//! * nothing is written unless the content changes;
//! * an existing file is copied to `<name>.astral-backup-<UTC stamp>` before
//!   it is replaced, and the replacement is atomic (temp file + rename in the
//!   same directory), keeping the original's permissions;
//! * a symlinked config (dotfile managers) is written through to its target,
//!   never replaced by a regular file.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use similar::TextDiff;

use super::SetupError;
use crate::redact;

/// The file's text, or `None` when it does not exist.
///
/// # Errors
///
/// An unreadable file, or one that is not UTF-8.
pub fn read_existing(path: &Path) -> Result<Option<String>, SetupError> {
    match fs::read(path) {
        Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| SetupError::Malformed { path: path.to_owned(), detail: "the file is not UTF-8 text".into() }),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(SetupError::Io { path: path.to_owned(), source: e }),
    }
}

/// What sits at a path, without ever blocking on it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Probe {
    /// Nothing there.
    Missing,
    /// A regular file (or a symlink to one) with UTF-8 text.
    Text(String),
    /// Anything else: a dangling symlink, a directory, a FIFO or socket, an
    /// unreadable or non-UTF-8 file. Not ours to read or replace.
    Foreign,
}

/// Look at `path` with `symlink_metadata` first, and read it only when it is
/// a regular file (a FIFO is never opened: that would block).
#[must_use]
pub fn probe(path: &Path) -> Probe {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Probe::Missing,
        Err(_) => return Probe::Foreign,
        Ok(_) => {}
    }
    // Follows a symlink: a dangling one or one to a non-file is Foreign.
    match fs::metadata(path) {
        Ok(m) if m.is_file() => {}
        _ => return Probe::Foreign,
    }
    match fs::read(path).ok().and_then(|b| String::from_utf8(b).ok()) {
        Some(t) => Probe::Text(t),
        None => Probe::Foreign,
    }
}

/// `YYYYMMDDTHHMMSSZ` in UTC.
#[must_use]
pub fn timestamp(now: SystemTime) -> String {
    let secs = now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let days = i64::try_from(secs / 86_400).unwrap_or(0);
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}{m:02}{d:02}T{:02}{:02}{:02}Z", rem / 3600, (rem % 3600) / 60, rem % 60)
}

/// Days since 1970-01-01 → (year, month, day), proleptic Gregorian
/// (H. Hinnant's `civil_from_days`).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = u32::try_from(doy - (153 * mp + 2) / 5 + 1).unwrap_or(1);
    let m = u32::try_from(if mp < 10 { mp + 3 } else { mp - 9 }).unwrap_or(1);
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// `<file>.astral-backup-<stamp>`, with `-N` appended if that name is taken.
#[must_use]
pub fn backup_path(path: &Path, stamp: &str) -> PathBuf {
    let name = path.file_name().map_or_else(|| "config".into(), |n| n.to_string_lossy().into_owned());
    let base = path.with_file_name(format!("{name}.astral-backup-{stamp}"));
    if !base.exists() {
        return base;
    }
    (1..10_000)
        .map(|n| path.with_file_name(format!("{name}.astral-backup-{stamp}-{n}")))
        .find(|p| !p.exists())
        .unwrap_or(base)
}

/// The path to actually write: a symlink's target, else the path itself.
fn write_target(path: &Path) -> Result<PathBuf, SetupError> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.file_type().is_symlink() => fs::canonicalize(path).map_err(|e| SetupError::Io { path: path.to_owned(), source: e }),
        _ => Ok(path.to_owned()),
    }
}

/// Write `new` to `path`, backing up the current file first when there is
/// one. Returns the backup's path.
///
/// # Errors
///
/// Any I/O failure; the original file is left untouched in that case.
pub fn write_with_backup(path: &Path, had_file: bool, new: &str, stamp: &str) -> Result<Option<PathBuf>, SetupError> {
    let target = write_target(path)?;
    let backup = had_file.then(|| backup_path(&target, stamp));
    write_file(&target, had_file, new, backup.as_deref(), 0o600)
}

/// Like [`write_with_backup`], for a file that is not private (a skill or
/// subagent): the backup goes to `backup` (any directory, created here) and a
/// new file gets mode 0644 on Unix.
///
/// # Errors
///
/// Any I/O failure; the original file is left untouched in that case.
pub fn write_public(path: &Path, had_file: bool, new: &str, backup: Option<&Path>) -> Result<Option<PathBuf>, SetupError> {
    let target = write_target(path)?;
    write_file(&target, had_file, new, if had_file { backup } else { None }, 0o644)
}

fn write_file(target: &Path, had_file: bool, new: &str, backup: Option<&Path>, mode: u32) -> Result<Option<PathBuf>, SetupError> {
    let io_err = |p: &Path| {
        let p = p.to_owned();
        move |e| SetupError::Io { path: p, source: e }
    };
    let dir = target.parent().map_or_else(|| PathBuf::from("."), Path::to_path_buf);
    fs::create_dir_all(&dir).map_err(io_err(&dir))?;
    let backup = match backup {
        Some(b) if had_file => {
            if let Some(bd) = b.parent() {
                fs::create_dir_all(bd).map_err(io_err(bd))?;
            }
            fs::copy(target, b).map_err(io_err(b))?;
            Some(b.to_owned())
        }
        _ => None,
    };
    let name = target.file_name().map_or_else(|| "config".into(), |n| n.to_string_lossy().into_owned());
    let tmp = dir.join(format!(".{name}.astral-tmp-{}", std::process::id()));
    let result = (|| {
        write_private(&tmp, new, mode)?;
        if had_file {
            let perms = fs::metadata(target)?.permissions();
            fs::set_permissions(&tmp, perms)?;
        }
        fs::rename(&tmp, target)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(SetupError::Io { path: target.to_owned(), source: e });
    }
    Ok(backup)
}

/// What [`refresh_file`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refresh {
    /// Replaced; the backup of the old text, when one was asked for.
    Written(Option<PathBuf>),
    /// Left alone, and why.
    Skipped(String),
}

/// Who owns the file or directory, and who may write it. Unix only: Windows
/// has no owner/mode to read here (not verified on Windows), so only the
/// symlink rule applies there.
fn untrusted(meta: &fs::Metadata) -> Option<&'static str> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt as _;
        // Not writable by others; by the group only when it is the user's private one (umask 002).
        crate::fstrust::Trust::current().problem(meta.uid(), meta.gid(), meta.mode(), false, false)
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        None
    }
}

/// (device, inode) of a file, to tell a swapped file from the one that was checked.
fn identity(meta: &fs::Metadata) -> (u64, u64) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt as _;
        (meta.dev(), meta.ino())
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        (0, 0)
    }
}

/// Open `path` for reading without following a symlink at its last component.
fn open_nofollow(path: &Path) -> io::Result<fs::File> {
    let mut opts = fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    opts.open(path)
}

/// Replace `path`, whose current text must still be `expected_old`, with
/// `new`: the write the app does on its own when Astral updates (#167), with
/// nobody looking. It is stricter than [`write_with_backup`], which follows a
/// symlink on purpose for `astral-mcp setup`:
///
/// * the directory is resolved once and everything after uses that path;
/// * the directory and the file must be owned by the user and not writable by
///   group or others (Unix), and the file a regular file, **not a symlink**;
/// * the file is opened with `O_NOFOLLOW`, read, and must still say
///   `expected_old` (it changed since it was judged outdated: skip);
/// * the backup is written from what was read, not copied from the path;
/// * before the rename the path is checked again to be the same file, so a
///   swap in between is skipped (the rename itself replaces a name, it never
///   writes through one).
///
/// # Errors
///
/// An I/O failure; the original is left untouched.
pub fn refresh_file(path: &Path, expected_old: &str, new: &str, backup: Option<&Path>) -> Result<Refresh, SetupError> {
    let io_err = |p: &Path| {
        let p = p.to_owned();
        move |e| SetupError::Io { path: p, source: e }
    };
    let skip = |why: &str| Ok(Refresh::Skipped(format!("{}: skipped, {why}", path.display())));
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else { return skip("not a file path") };
    let Ok(dir) = fs::canonicalize(parent) else { return skip("its folder cannot be resolved") };
    let target = dir.join(name);

    match fs::symlink_metadata(&dir) {
        Ok(m) if m.is_dir() => {
            if let Some(why) = untrusted(&m) {
                return skip(&format!("its folder is not trusted: {why}"));
            }
        }
        _ => return skip("its folder is not a folder"),
    }
    match fs::symlink_metadata(&target) {
        Ok(m) if m.file_type().is_symlink() => return skip("it is a symlink, and an automatic update never writes through one (run `astral-mcp setup` to update it)"),
        Ok(m) if m.is_file() => {}
        _ => return skip("it is not a regular file"),
    }
    let Ok(mut file) = open_nofollow(&target) else { return skip("it cannot be opened without following a link") };
    let meta = file.metadata().map_err(io_err(&target))?;
    if !meta.is_file() {
        return skip("it is not a regular file");
    }
    if let Some(why) = untrusted(&meta) {
        return skip(why);
    }
    let mut text = String::new();
    io::Read::read_to_string(&mut file, &mut text).map_err(io_err(&target))?;
    if text != expected_old {
        return skip("it changed since it was checked");
    }
    let written_backup = match backup {
        Some(b) => {
            if let Some(bd) = b.parent() {
                fs::create_dir_all(bd).map_err(io_err(bd))?;
            }
            write_private(b, &text, 0o600).map_err(io_err(b))?;
            Some(b.to_owned())
        }
        None => None,
    };
    let tmp = dir.join(format!(".{}.astral-tmp-{}", name.to_string_lossy(), std::process::id()));
    let result = (|| {
        write_private(&tmp, new, 0o600)?;
        fs::set_permissions(&tmp, meta.permissions())?;
        // Still the file that was read, in the same trusted place?
        match fs::symlink_metadata(&target) {
            Ok(m) if m.is_file() && !m.file_type().is_symlink() && identity(&m) == identity(&meta) && untrusted(&m).is_none() => {}
            _ => return Ok(false),
        }
        fs::rename(&tmp, &target).map(|()| true)
    })();
    match result {
        Ok(true) => Ok(Refresh::Written(written_backup)),
        Ok(false) => {
            let _ = fs::remove_file(&tmp);
            skip("it was replaced while it was being updated")
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(SetupError::Io { path: target, source: e })
        }
    }
}

/// Create `path` (never following or reusing a leftover) with `mode` on
/// Unix (0600 for a client config, which can hold other servers' API keys:
/// the temp file must not be readable by others even for an instant; the
/// target's own permissions are copied over it afterwards), then write
/// `content`.
fn write_private(path: &Path, content: &str, mode: u32) -> std::io::Result<()> {
    use std::io::Write as _;
    let _ = fs::remove_file(path);
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.mode(mode);
    }
    #[cfg(not(unix))]
    let _ = mode;
    let mut f = opts.open(path)?;
    f.write_all(content.as_bytes())?;
    f.flush()
}

/// A unified diff of the change, with credential-looking values of the
/// user's other entries (an `env` API key in another server) redacted.
#[must_use]
pub fn diff(path: &Path, old: Option<&str>, new: &str) -> String {
    let old = old.unwrap_or("");
    let shown = path.display().to_string();
    let a = if old.is_empty() { "/dev/null".to_owned() } else { format!("a{shown}") };
    let text = TextDiff::from_lines(old, new).unified_diff().context_radius(3).header(&a, &format!("b{shown}")).to_string();
    text.lines().map(redact::redact_text).collect::<Vec<_>>().join("\n") + "\n"
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn stamps_are_utc_calendar_dates() {
        assert_eq!(timestamp(UNIX_EPOCH), "19700101T000000Z");
        // 2026-11-09 12:34:56 UTC
        assert_eq!(timestamp(UNIX_EPOCH + Duration::from_secs(1_794_227_696)), "20261109T123456Z");
        // A leap day.
        assert_eq!(timestamp(UNIX_EPOCH + Duration::from_hours(11_016 * 24)), "20000229T000000Z");
    }

    #[test]
    fn backups_never_overwrite_each_other() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("mcp.json");
        fs::write(&p, "{}").unwrap();
        let b1 = write_with_backup(&p, true, "{\"a\":1}\n", "S").unwrap().unwrap();
        let b2 = write_with_backup(&p, true, "{\"a\":2}\n", "S").unwrap().unwrap();
        assert_ne!(b1, b2);
        assert_eq!(fs::read_to_string(b1).unwrap(), "{}");
        assert_eq!(fs::read_to_string(b2).unwrap(), "{\"a\":1}\n");
        assert_eq!(fs::read_to_string(&p).unwrap(), "{\"a\":2}\n");
        // No temp file left behind.
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 3);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_config_is_written_through() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("dotfiles-mcp.json");
        fs::write(&real, "{}").unwrap();
        let link = dir.path().join("mcp.json");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        write_with_backup(&link, true, "{\"x\":1}\n", "S").unwrap();
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(&real).unwrap(), "{\"x\":1}\n");
    }

    #[cfg(unix)]
    #[test]
    fn an_automatic_refresh_replaces_a_plain_file_with_a_backup() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("AGENTS.md");
        fs::write(&p, "old\n").unwrap();
        let b = dir.path().join("bk").join("AGENTS.md.S");
        assert_eq!(refresh_file(&p, "old\n", "new\n", Some(&b)).unwrap(), Refresh::Written(Some(b.clone())));
        assert_eq!(fs::read_to_string(&p).unwrap(), "new\n");
        assert_eq!(fs::read_to_string(&b).unwrap(), "old\n");
        // What the person had changed since it was judged outdated is not overwritten.
        assert!(matches!(refresh_file(&p, "old\n", "newer\n", None).unwrap(), Refresh::Skipped(_)));
        assert_eq!(fs::read_to_string(&p).unwrap(), "new\n");
    }

    #[cfg(unix)]
    #[test]
    fn an_automatic_refresh_never_writes_through_a_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("elsewhere.md");
        fs::write(&real, "old\n").unwrap();
        let link = dir.path().join("AGENTS.md");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let r = refresh_file(&link, "old\n", "new\n", None).unwrap();
        assert!(matches!(&r, Refresh::Skipped(why) if why.contains("symlink")), "{r:?}");
        assert_eq!(fs::read_to_string(&real).unwrap(), "old\n", "the target is untouched");
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
    }

    #[cfg(unix)]
    #[test]
    fn an_automatic_refresh_skips_a_folder_or_file_others_can_write() {
        use std::os::unix::fs::PermissionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("proj");
        fs::create_dir(&sub).unwrap();
        let p = sub.join("AGENTS.md");
        fs::write(&p, "old\n").unwrap();
        fs::set_permissions(&sub, fs::Permissions::from_mode(0o777)).unwrap();
        let r = refresh_file(&p, "old\n", "new\n", None).unwrap();
        assert!(matches!(&r, Refresh::Skipped(why) if why.contains("folder")), "world-writable folder: {r:?}");
        fs::set_permissions(&sub, fs::Permissions::from_mode(0o700)).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o666)).unwrap();
        let r = refresh_file(&p, "old\n", "new\n", None).unwrap();
        assert!(matches!(&r, Refresh::Skipped(why) if why.contains("writable")), "world-writable file: {r:?}");
        assert_eq!(fs::read_to_string(&p).unwrap(), "old\n");
        fs::set_permissions(&p, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(matches!(refresh_file(&p, "old\n", "new\n", None).unwrap(), Refresh::Written(None)));
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600, "the file keeps its mode");
    }

    /// Linux with `umask 002` and a user-private group: a group-writable file is still ours.
    #[cfg(unix)]
    #[test]
    fn group_write_is_accepted_only_in_the_users_private_group() {
        use std::os::unix::fs::{MetadataExt as _, PermissionsExt as _};
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("AGENTS.md");
        fs::write(&p, "old\n").unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o664)).unwrap();
        let m = fs::metadata(&p).unwrap();
        let private = crate::fstrust::private_group_gid() == Some(m.gid());
        assert_eq!(untrusted(&m).is_none(), private, "private group: {private}");
        fs::set_permissions(&p, fs::Permissions::from_mode(0o666)).unwrap();
        assert!(untrusted(&fs::metadata(&p).unwrap()).is_some(), "world-writable is never accepted");
    }

    #[cfg(unix)]
    #[test]
    fn an_automatic_refresh_through_a_symlinked_folder_checks_the_real_one() {
        use std::os::unix::fs::PermissionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        fs::create_dir(&real).unwrap();
        fs::write(real.join("AGENTS.md"), "old\n").unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        // The folder is resolved once, and what is checked is where the write happens.
        // World write, because group write is trusted in a user-private group (Linux).
        fs::set_permissions(&real, fs::Permissions::from_mode(0o777)).unwrap();
        assert!(matches!(refresh_file(&link.join("AGENTS.md"), "old\n", "new\n", None).unwrap(), Refresh::Skipped(_)));
        fs::set_permissions(&real, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(matches!(refresh_file(&link.join("AGENTS.md"), "old\n", "new\n", None).unwrap(), Refresh::Written(_)));
    }

    #[cfg(unix)]
    #[test]
    fn the_temp_file_is_private_from_creation() {
        use std::os::unix::fs::PermissionsExt as _;
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path().join(".tmp");
        // A leftover with open permissions is replaced, not reused.
        fs::write(&tmp, "old").unwrap();
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&tmp, "secret", 0o600).unwrap();
        assert_eq!(fs::metadata(&tmp).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::read_to_string(&tmp).unwrap(), "secret");
        // A new config file ends up private; an existing one keeps its mode.
        let new = dir.path().join("new.json");
        write_with_backup(&new, false, "{}\n", "S").unwrap();
        assert_eq!(fs::metadata(&new).unwrap().permissions().mode() & 0o777, 0o600);
        let old = dir.path().join("old.json");
        fs::write(&old, "{}").unwrap();
        fs::set_permissions(&old, fs::Permissions::from_mode(0o640)).unwrap();
        write_with_backup(&old, true, "{\"a\":1}\n", "S").unwrap();
        assert_eq!(fs::metadata(&old).unwrap().permissions().mode() & 0o777, 0o640);
    }

    #[test]
    fn diffs_hide_other_servers_secrets() {
        let old = "{\n  \"mcpServers\": {\n    \"x\": { \"env\": { \"API_KEY\": \"sk-live-abcdefghijklmnop\" } }\n  }\n}\n";
        let new = "{\n  \"mcpServers\": {\n    \"x\": { \"env\": { \"API_KEY\": \"sk-live-abcdefghijklmnop\" } },\n    \"astral\": {}\n  }\n}\n";
        let d = diff(Path::new("/p/mcp.json"), Some(old), new);
        assert!(d.contains("+    \"astral\": {}"), "{d}");
        assert!(!d.contains("sk-live-abcdefghijklmnop"), "{d}");
    }
}
