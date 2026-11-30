//! Finding a browser that is already installed. Nothing is ever downloaded.
//!
//! | engine | looked for, in order |
//! |---|---|
//! | `lite` | `$ASTRAL_LIGHTPANDA`, then `lightpanda` on `PATH` |
//! | `cdp` | `$ASTRAL_CHROME`, then Chrome, Chromium and Edge in their usual places and on `PATH` |

use std::path::{Path, PathBuf};

/// Environment variable naming the Lightpanda binary.
pub const ENV_LIGHTPANDA: &str = "ASTRAL_LIGHTPANDA";
/// Environment variable naming a Chrome/Chromium/Edge binary.
pub const ENV_CHROME: &str = "ASTRAL_CHROME";

/// An environment lookup (injectable for tests).
pub type Env<'a> = &'a (dyn Fn(&str) -> Option<String> + Sync);

/// The process environment.
#[must_use]
pub fn process_env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

/// What was found, and what an environment variable pointed at in vain.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Found {
    pub lightpanda: Option<PathBuf>,
    pub chrome: Option<PathBuf>,
    /// `ASTRAL_LIGHTPANDA` / `ASTRAL_CHROME` set to something that is not a file.
    pub bad_env: Vec<String>,
}

/// Look for both engines.
#[must_use]
pub fn find(env: Env) -> Found {
    let mut f = Found::default();
    f.lightpanda = from_env(env, ENV_LIGHTPANDA, &mut f.bad_env).or_else(|| which("lightpanda", env));
    f.chrome = from_env(env, ENV_CHROME, &mut f.bad_env).or_else(|| find_chrome(env));
    f
}

fn from_env(env: Env, var: &str, bad: &mut Vec<String>) -> Option<PathBuf> {
    let v = env(var)?;
    let p = PathBuf::from(&v);
    if p.is_file() {
        Some(p)
    } else {
        bad.push(format!("{var}={v} is not a file"));
        None
    }
}

#[cfg(windows)]
const EXE: &str = ".exe";
#[cfg(not(windows))]
const EXE: &str = "";

/// `name` on `PATH`.
#[must_use]
pub fn which(name: &str, env: Env) -> Option<PathBuf> {
    let path = env("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(format!("{name}{EXE}"))).find(|p| is_executable(p))
}

fn is_executable(p: &Path) -> bool {
    let Ok(m) = std::fs::metadata(p) else { return false };
    if !m.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        m.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Where Chrome, Chromium and Edge usually are on this OS (absolute paths),
/// in order of preference.
#[must_use]
pub fn chrome_locations(env: Env) -> Vec<PathBuf> {
    let mut v = Vec::new();
    if cfg!(target_os = "macos") {
        let apps = [
            "Google Chrome.app/Contents/MacOS/Google Chrome",
            "Chromium.app/Contents/MacOS/Chromium",
            "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ];
        for a in apps {
            v.push(PathBuf::from("/Applications").join(a));
            if let Some(h) = env("HOME") {
                v.push(PathBuf::from(h).join("Applications").join(a));
            }
        }
    } else if cfg!(windows) {
        let rel = [r"Google\Chrome\Application\chrome.exe", r"Chromium\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe"];
        for r in rel {
            for base in ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"] {
                if let Some(b) = env(base) {
                    v.push(PathBuf::from(b).join(r));
                }
            }
        }
    }
    v
}

/// Names of Chrome-family binaries on `PATH` (Linux and others).
pub const CHROME_NAMES: &[&str] = &["google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge-stable", "microsoft-edge", "chrome"];

/// The first Chrome-family browser installed.
#[must_use]
pub fn find_chrome(env: Env) -> Option<PathBuf> {
    chrome_locations(env).into_iter().find(|p| p.is_file()).or_else(|| CHROME_NAMES.iter().find_map(|n| which(n, env)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env_of(m: HashMap<&'static str, String>) -> impl Fn(&str) -> Option<String> {
        move |k| m.get(k).cloned()
    }

    #[cfg(unix)]
    fn exe(dir: &Path, name: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt as _;
        let p = dir.join(name);
        std::fs::write(&p, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    #[cfg(unix)]
    #[test]
    fn lightpanda_from_env_or_path_and_bad_env_is_reported() {
        let d = tempfile::tempdir().unwrap();
        let lp = exe(d.path(), "lightpanda");
        let path = d.path().display().to_string();
        let f = find(&env_of(HashMap::from([("PATH", path.clone())])));
        assert_eq!(f.lightpanda.as_deref(), Some(lp.as_path()));
        let other = exe(d.path(), "lp-nightly");
        let f = find(&env_of(HashMap::from([("PATH", path.clone()), (ENV_LIGHTPANDA, other.display().to_string())])));
        assert_eq!(f.lightpanda.as_deref(), Some(other.as_path()), "the env variable wins");
        let f = find(&env_of(HashMap::from([("PATH", String::new()), (ENV_LIGHTPANDA, "/nope/lightpanda".into())])));
        assert!(f.lightpanda.is_none());
        assert_eq!(f.bad_env, ["ASTRAL_LIGHTPANDA=/nope/lightpanda is not a file"]);
    }

    #[cfg(unix)]
    #[test]
    fn non_executables_on_path_do_not_count() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("lightpanda"), "").unwrap();
        assert!(which("lightpanda", &env_of(HashMap::from([("PATH", d.path().display().to_string())]))).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn chrome_from_env_or_path() {
        let d = tempfile::tempdir().unwrap();
        let c = exe(d.path(), "chromium");
        let f = find(&env_of(HashMap::from([("PATH", d.path().display().to_string()), ("HOME", "/nonexistent".into())])));
        // A system-wide Chrome (macOS /Applications) is preferred when present.
        assert!(f.chrome.is_some());
        let f = find(&env_of(HashMap::from([(ENV_CHROME, c.display().to_string())])));
        assert_eq!(f.chrome.as_deref(), Some(c.as_path()));
    }

    #[test]
    fn locations_are_absolute() {
        let env = env_of(HashMap::from([("HOME", "/Users/x".into()), ("PROGRAMFILES", r"C:\Program Files".into())]));
        for p in chrome_locations(&env) {
            assert!(p.is_absolute() || cfg!(windows), "{p:?}");
        }
    }
}
