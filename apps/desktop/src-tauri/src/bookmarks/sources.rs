//! Which browsers and profiles are installed, and reading their bookmarks.
//!
//! Detection only looks for files in the browsers' standard locations; it
//! never writes anything and never returns a path to the webview. A source is
//! named by an opaque id (`chrome:Default`, `firefox:abc.default-release`,
//! `safari`) and re-resolved here on import, so the frontend cannot point an
//! import at an arbitrary file through this door.
//!
//! | Browser | macOS (`~/Library/Application Support/…`) | Windows (`%LOCALAPPDATA%` / `%APPDATA%`) | Linux (`~/.config/…`) |
//! |---|---|---|---|
//! | Chrome | `Google/Chrome` | `Google\Chrome\User Data` | `google-chrome` |
//! | Edge | `Microsoft Edge` | `Microsoft\Edge\User Data` | `microsoft-edge` |
//! | Brave | `BraveSoftware/Brave-Browser` | `BraveSoftware\Brave-Browser\User Data` | `BraveSoftware/Brave-Browser` |
//! | Arc | `Arc/User Data` | `Packages\TheBrowserCompany.Arc_*\LocalCache\Local\Arc\User Data` | — |
//! | Opera | `com.operasoftware.Opera` | `%APPDATA%\Opera Software\Opera Stable` | `opera` |
//! | Opera GX | `com.operasoftware.OperaGX` | `%APPDATA%\Opera Software\Opera GX Stable` | — |
//! | Vivaldi | `Vivaldi` | `Vivaldi\User Data` | `vivaldi` |
//! | Firefox | `Firefox/profiles.ini` | `%APPDATA%\Mozilla\Firefox\profiles.ini` | `~/.mozilla/firefox`, snap, flatpak |
//! | Safari | `~/Library/Safari/Bookmarks.plist` | — | — |
//!
//! Opera and Opera GX keep `Bookmarks` directly in their data folder (id
//! `opera:root`), and newer builds may also have `Default`/`Profile N`; both are
//! detected. Opera's Speed Dial lives under `custom_root`, which is not a
//! bookmark folder and is not imported.
//!
//! Chromium profiles are `Default` and `Profile N` directories holding a
//! `Bookmarks` file, named from `Local State`. Arc keeps its sidebar outside
//! the Chromium bookmarks, so its `Bookmarks` file may hold little or nothing.

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::{chromium, firefox, safari, BookmarkError, ImportNode, Result, Source};

/// Where the standard directories are. [`Locations::system`] in the app; tests
/// point it at a scratch tree.
#[derive(Debug, Clone, Default)]
pub struct Locations {
    pub home: Option<PathBuf>,
    /// macOS `~/Library/Application Support`, Windows `%APPDATA%`, Linux `~/.config`.
    pub config: Option<PathBuf>,
    /// Windows `%LOCALAPPDATA%` (elsewhere unused).
    pub local: Option<PathBuf>,
}

impl Locations {
    #[must_use]
    pub fn system() -> Self {
        Self { home: dirs::home_dir(), config: dirs::config_dir(), local: dirs::data_local_dir() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Platform {
    Mac,
    Windows,
    Linux,
}

impl Platform {
    #[must_use]
    pub fn current() -> Self {
        if cfg!(target_os = "macos") {
            Platform::Mac
        } else if cfg!(target_os = "windows") {
            Platform::Windows
        } else {
            Platform::Linux
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Chromium,
    Firefox,
    Safari,
    /// The browser's data folder exists but the OS refused to list it (macOS
    /// protects other apps' data). Listed so the UI can say why.
    Refused,
}

/// A detected source. Holds a path, so it never crosses IPC; [`describe`]
/// turns it into the [`ImportSource`] the webview sees.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub id: String,
    pub browser: Source,
    pub profile: Option<String>,
    pub path: PathBuf,
    pub format: Format,
}

impl Candidate {
    /// "Brave (Personal)", "Safari".
    #[must_use]
    pub fn label(&self) -> String {
        match &self.profile {
            Some(p) => format!("{} ({p})", self.browser.display_name()),
            None => self.browser.display_name().to_owned(),
        }
    }
}

/// What `bookmarks_import_sources` returns per source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSource {
    pub id: String,
    pub browser: Source,
    pub profile: Option<String>,
    pub label: String,
    pub count_estimate: Option<usize>,
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

/// Every source whose bookmarks file exists, in a stable order.
#[must_use]
pub fn detect(loc: &Locations, platform: Platform) -> Vec<Candidate> {
    let mut out = Vec::new();
    for (browser, base) in chromium_bases(loc, platform) {
        out.extend(chromium_profiles(browser, &base));
    }
    for base in firefox_bases(loc, platform) {
        let ini = match std::fs::read_to_string(base.join("profiles.ini")) {
            Ok(ini) => ini,
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
                if !out.iter().any(|c: &Candidate| c.id == "firefox:*") {
                    out.push(refused(Source::Firefox, &base));
                }
                continue;
            }
            Err(_) => continue,
        };
        for p in firefox::profiles(&ini, &base) {
            let places = p.dir.join("places.sqlite");
            if !places.is_file() {
                continue;
            }
            let dir_name = p.dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let id = format!("firefox:{dir_name}");
            if out.iter().any(|c: &Candidate| c.id == id) {
                continue;
            }
            out.push(Candidate { id, browser: Source::Firefox, profile: Some(p.name), path: places, format: Format::Firefox });
        }
    }
    if platform == Platform::Mac {
        if let Some(home) = &loc.home {
            let path = home.join("Library/Safari/Bookmarks.plist");
            // `exists` needs only the directory to be listable, which Safari's
            // is without Full Disk Access; reading it is what needs FDA.
            if path.exists() || home.join("Library/Safari").exists() {
                out.push(Candidate { id: "safari".into(), browser: Source::Safari, profile: None, path, format: Format::Safari });
            }
        }
    }
    out
}

fn chromium_bases(loc: &Locations, platform: Platform) -> Vec<(Source, PathBuf)> {
    let mut out = Vec::new();
    match platform {
        Platform::Mac => {
            if let Some(c) = &loc.config {
                out.push((Source::Chrome, c.join("Google/Chrome")));
                out.push((Source::Edge, c.join("Microsoft Edge")));
                out.push((Source::Brave, c.join("BraveSoftware/Brave-Browser")));
                out.push((Source::Arc, c.join("Arc/User Data")));
                out.push((Source::Opera, c.join("com.operasoftware.Opera")));
                out.push((Source::OperaGx, c.join("com.operasoftware.OperaGX")));
                out.push((Source::Vivaldi, c.join("Vivaldi")));
            }
        }
        Platform::Windows => {
            // Opera keeps its data in Roaming (%APPDATA%), not Local.
            if let Some(c) = &loc.config {
                out.push((Source::Opera, c.join("Opera Software").join("Opera Stable")));
                out.push((Source::OperaGx, c.join("Opera Software").join("Opera GX Stable")));
            }
            if let Some(l) = &loc.local {
                out.push((Source::Vivaldi, l.join("Vivaldi").join("User Data")));
                out.push((Source::Chrome, l.join("Google").join("Chrome").join("User Data")));
                out.push((Source::Edge, l.join("Microsoft").join("Edge").join("User Data")));
                out.push((Source::Brave, l.join("BraveSoftware").join("Brave-Browser").join("User Data")));
                // Arc ships as an MSIX package: the folder name carries a
                // publisher hash.
                if let Ok(entries) = std::fs::read_dir(l.join("Packages")) {
                    let mut arc: Vec<PathBuf> = entries
                        .flatten()
                        .filter(|e| e.file_name().to_string_lossy().starts_with("TheBrowserCompany.Arc_"))
                        .map(|e| e.path().join("LocalCache").join("Local").join("Arc").join("User Data"))
                        .collect();
                    arc.sort();
                    out.extend(arc.into_iter().take(1).map(|p| (Source::Arc, p)));
                }
            }
        }
        Platform::Linux => {
            if let Some(c) = &loc.config {
                out.push((Source::Chrome, c.join("google-chrome")));
                out.push((Source::Edge, c.join("microsoft-edge")));
                out.push((Source::Brave, c.join("BraveSoftware/Brave-Browser")));
                out.push((Source::Opera, c.join("opera")));
                out.push((Source::Vivaldi, c.join("vivaldi")));
            }
        }
    }
    out
}

fn chromium_profiles(browser: Source, base: &Path) -> Vec<Candidate> {
    let entries = match std::fs::read_dir(base) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => return vec![refused(browser, base)],
        Err(_) => return Vec::new(),
    };
    let names = std::fs::read_to_string(base.join("Local State"))
        .map(|s| chromium::profile_names(&s))
        .unwrap_or_default();
    let mut dirs: Vec<String> = entries
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n == "Default" || n.starts_with("Profile "))
        .filter(|n| base.join(n).join("Bookmarks").is_file())
        .collect();
    // Default first, then Profile 1, Profile 2, … numerically.
    dirs.sort_by_key(|n| (n != "Default", n.trim_start_matches("Profile ").parse::<u32>().unwrap_or(0), n.clone()));
    let mut out = Vec::new();
    // Opera keeps the file in the data folder itself; listed first.
    if matches!(browser, Source::Opera | Source::OperaGx) && base.join("Bookmarks").is_file() {
        out.push(Candidate {
            id: format!("{}:root", browser.as_str()),
            browser,
            profile: None,
            path: base.join("Bookmarks"),
            format: Format::Chromium,
        });
    }
    out.extend(dirs.into_iter()
        .map(|dir| Candidate {
            id: format!("{}:{dir}", browser.as_str()),
            browser,
            profile: Some(names.get(&dir).cloned().unwrap_or_else(|| dir.clone())),
            path: base.join(&dir).join("Bookmarks"),
            format: Format::Chromium,
        }));
    out
}

/// A browser whose folder exists but cannot be listed: one entry, no profile.
fn refused(browser: Source, base: &Path) -> Candidate {
    Candidate {
        id: format!("{}:*", browser.as_str()),
        browser,
        profile: None,
        path: base.to_owned(),
        format: Format::Refused,
    }
}

fn firefox_bases(loc: &Locations, platform: Platform) -> Vec<PathBuf> {
    match platform {
        Platform::Mac => loc.config.iter().map(|c| c.join("Firefox")).collect(),
        Platform::Windows => loc.config.iter().map(|c| c.join("Mozilla").join("Firefox")).collect(),
        Platform::Linux => loc
            .home
            .iter()
            .flat_map(|h| {
                [
                    h.join(".mozilla/firefox"),
                    h.join("snap/firefox/common/.mozilla/firefox"),
                    h.join(".var/app/org.mozilla.firefox/.mozilla/firefox"),
                ]
            })
            .collect(),
    }
}

/// Read a source's bookmarks.
///
/// # Errors
/// `NeedsFullDiskAccess`, `SourceUnreadable`, `Parse`.
pub async fn read(c: &Candidate) -> Result<Vec<ImportNode>> {
    let path = c.path.clone();
    match c.format {
        Format::Firefox => firefox::read(&path).await,
        Format::Chromium => blocking(move || chromium::read(&path)).await,
        Format::Safari => blocking(move || safari::read(&path)).await,
        Format::Refused => Err(BookmarkError::NeedsFullDiskAccess),
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| BookmarkError::Io(e.to_string()))?
}

/// Read a source and summarise it for the import dialog. Never fails: an
/// unreadable source is listed as unavailable with a reason.
pub async fn describe(c: &Candidate) -> ImportSource {
    let (count_estimate, available, reason) = match read(c).await {
        Ok(nodes) => {
            let n = ImportNode::count_links(&nodes);
            (Some(n), n > 0, (n == 0).then_some("empty"))
        }
        Err(BookmarkError::NeedsFullDiskAccess) => (None, false, Some("needs_full_disk_access")),
        Err(_) => (None, false, Some("unreadable")),
    };
    ImportSource {
        id: c.id.clone(),
        browser: c.browser,
        profile: c.profile.clone(),
        label: c.label(),
        count_estimate,
        available,
        reason,
    }
}

/// The folder an import from `c` lands in.
#[must_use]
pub fn import_folder_title(c: &Candidate) -> String {
    format!("Imported from {}", c.label())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(path: &Path, body: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, body).unwrap();
    }

    #[test]
    fn detects_chromium_profiles_firefox_and_safari_on_a_mac_layout() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let support = home.join("Library/Application Support");
        let brave = support.join("BraveSoftware/Brave-Browser");
        touch(&brave.join("Default/Bookmarks"), chromium::tests::FIXTURE);
        touch(&brave.join("Profile 10/Bookmarks"), chromium::tests::FIXTURE);
        touch(&brave.join("Profile 2/Bookmarks"), chromium::tests::FIXTURE);
        touch(&brave.join("Profile 3/Preferences"), "{}"); // no Bookmarks: not a source
        touch(&brave.join("System Profile/Bookmarks"), "{}"); // not a user profile
        touch(&brave.join("Local State"), r#"{"profile":{"info_cache":{"Default":{"name":"Personal"}}}}"#);
        touch(&support.join("Firefox/profiles.ini"), "[Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/abc.default-release\n");
        touch(&support.join("Firefox/Profiles/abc.default-release/places.sqlite"), "");
        touch(&home.join("Library/Safari/Bookmarks.plist"), "");

        let loc = Locations { home: Some(home.clone()), config: Some(support), local: None };
        let found = detect(&loc, Platform::Mac);
        let ids: Vec<_> = found.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, ["brave:Default", "brave:Profile 2", "brave:Profile 10", "firefox:abc.default-release", "safari"]);
        let labels: Vec<_> = found.iter().map(Candidate::label).collect();
        assert_eq!(labels[0], "Brave (Personal)");
        assert_eq!(labels[1], "Brave (Profile 2)");
        assert_eq!(labels[3], "Firefox (default-release)");
        assert_eq!(import_folder_title(&found[4]), "Imported from Safari");

        // Nothing for Safari off macOS.
        assert!(detect(&loc, Platform::Linux).iter().all(|c| c.browser != Source::Safari));
    }

    #[test]
    fn detects_opera_flat_layout_and_vivaldi_profiles() {
        let tmp = tempfile::tempdir().unwrap();
        let support = tmp.path().join("support");
        touch(&support.join("com.operasoftware.Opera/Bookmarks"), chromium::tests::FIXTURE);
        touch(&support.join("com.operasoftware.OperaGX/Bookmarks"), chromium::tests::FIXTURE);
        touch(&support.join("com.operasoftware.OperaGX/Profile 1/Bookmarks"), chromium::tests::FIXTURE);
        touch(&support.join("Vivaldi/Default/Bookmarks"), chromium::tests::FIXTURE);
        touch(&support.join("Vivaldi/Profile 1/Bookmarks"), chromium::tests::FIXTURE);
        touch(&support.join("Vivaldi/Local State"), r#"{"profile":{"info_cache":{"Default":{"name":"Work"}}}}"#);
        let loc = Locations { home: None, config: Some(support), local: None };
        let found = detect(&loc, Platform::Mac);
        let ids: Vec<_> = found.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, ["opera:root", "opera_gx:root", "opera_gx:Profile 1", "vivaldi:Default", "vivaldi:Profile 1"]);
        let labels: Vec<_> = found.iter().map(Candidate::label).collect();
        assert_eq!(labels, ["Opera", "Opera GX", "Opera GX (Profile 1)", "Vivaldi (Work)", "Vivaldi (Profile 1)"]);
        // Chrome-style folders are not mistaken for a flat Opera layout.
        assert!(found.iter().filter(|c| c.id.ends_with(":root")).all(|c| c.browser != Source::Vivaldi));
    }

    #[test]
    fn opera_paths_per_platform() {
        let tmp = tempfile::tempdir().unwrap();
        let (roaming, local, cfg) = (tmp.path().join("Roaming"), tmp.path().join("Local"), tmp.path().join(".config"));
        touch(&roaming.join("Opera Software/Opera Stable/Bookmarks"), chromium::tests::FIXTURE);
        touch(&roaming.join("Opera Software/Opera GX Stable/Bookmarks"), chromium::tests::FIXTURE);
        touch(&local.join("Vivaldi/User Data/Default/Bookmarks"), chromium::tests::FIXTURE);
        touch(&cfg.join("opera/Bookmarks"), chromium::tests::FIXTURE);
        touch(&cfg.join("vivaldi/Default/Bookmarks"), chromium::tests::FIXTURE);
        let win = Locations { home: None, config: Some(roaming), local: Some(local) };
        let ids: Vec<_> = detect(&win, Platform::Windows).into_iter().map(|c| c.id).collect();
        assert_eq!(ids, ["opera:root", "opera_gx:root", "vivaldi:Default"]);
        let lin = Locations { home: None, config: Some(cfg), local: None };
        let ids: Vec<_> = detect(&lin, Platform::Linux).into_iter().map(|c| c.id).collect();
        assert_eq!(ids, ["opera:root", "vivaldi:Default"]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_folder_the_os_refuses_is_listed_as_needing_full_disk_access() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let support = tmp.path().join("support");
        let edge = support.join("Microsoft Edge");
        touch(&edge.join("Default/Bookmarks"), chromium::tests::FIXTURE);
        std::fs::set_permissions(&edge, std::fs::Permissions::from_mode(0o000)).unwrap();
        let refused_here = std::fs::read_dir(&edge).is_err(); // root ignores modes
        let loc = Locations { home: None, config: Some(support), local: None };
        let found = detect(&loc, Platform::Mac);
        std::fs::set_permissions(&edge, std::fs::Permissions::from_mode(0o755)).unwrap();
        if refused_here {
            assert_eq!(found.len(), 1);
            assert_eq!((found[0].id.as_str(), found[0].label()), ("edge:*", "Edge".to_owned()));
            let d = describe(&found[0]).await;
            assert_eq!((d.available, d.reason, d.count_estimate), (false, Some("needs_full_disk_access"), None));
        }
    }

    #[tokio::test]
    async fn describe_counts_and_explains_unreadable_sources() {
        let tmp = tempfile::tempdir().unwrap();
        let good = tmp.path().join("Bookmarks");
        touch(&good, chromium::tests::FIXTURE);
        let bad = tmp.path().join("Broken");
        touch(&bad, "{");
        let mk = |path: PathBuf| Candidate { id: "chrome:Default".into(), browser: Source::Chrome, profile: Some("Default".into()), path, format: Format::Chromium };

        let ok = describe(&mk(good)).await;
        assert_eq!((ok.count_estimate, ok.available, ok.reason), (Some(3), true, None));
        let broken = describe(&mk(bad)).await;
        assert_eq!((broken.count_estimate, broken.available, broken.reason), (None, false, Some("unreadable")));
        // The serialized shape carries no path.
        let json = serde_json::to_string(&ok).unwrap();
        assert!(!json.contains(tmp.path().to_string_lossy().as_ref()));
        assert!(json.contains(r#""countEstimate":3"#) && json.contains(r#""browser":"chrome""#));
    }

    /// Manual check against this machine's real browsers: read-only, prints
    /// browser, count and reason (never titles or URLs).
    /// `cargo test -p astral-desktop --lib real_sources -- --ignored --nocapture`
    #[tokio::test]
    #[ignore = "reads the real browsers of the machine running it"]
    async fn real_sources() {
        for c in detect(&Locations::system(), Platform::current()) {
            let d = describe(&c).await;
            let profiles = detect(&Locations::system(), Platform::current()).iter().filter(|x| x.browser == c.browser).count();
            println!("{:?} (1 of {profiles} profiles): count={:?} available={} reason={:?}", d.browser, d.count_estimate, d.available, d.reason);
        }
    }
}
