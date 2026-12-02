//! In-app update check and install.
//!
//! ## Why this is in Rust and not in the webview
//!
//! `tauri-plugin-updater` ships a JavaScript API as well. We do not use it. The
//! updater's whole security model is one minisign public key compiled into this
//! binary and one signature over the downloaded archive; the download URL and
//! that signature are the two values an attacker most wants to influence. They
//! are read from the manifest, verified and consumed entirely inside this
//! module, and the webview is handed nothing but a version string, a date, the
//! release notes text and a state. There is no IPC command here that takes a
//! URL.
//!
//! ## What the configuration does and does not say
//!
//! `tauri.conf.json` → `plugins.updater` used to carry `"active": true` and
//! `"dialog": true`. Both are **Tauri 1** keys. The Tauri 2 plugin's own
//! `Config` (`tauri-plugin-updater/src/config.rs`) deserializes only
//! `endpoints`, `pubkey`, `windows`, `requireSignedVersion`, `allowDowngrades`
//! and the three `dangerous*` flags, and it is not `deny_unknown_fields` — so
//! those two keys were accepted and discarded in silence. In particular there
//! is **no built-in update dialog in Tauri 2**; the prompt is the application's
//! job, which is what `store/updates.ts` and the Settings pane provide.
//!
//! ## `requireSignedVersion` is deliberately off
//!
//! The plugin can reject an update whose signature was not made for the version
//! the manifest announces, which is the only defence against a tampered
//! manifest pairing a new version number with an older, genuinely signed
//! artifact. It reads that version from the signature's trusted comment. The
//! Tauri CLI we build with (2.10.1) writes the trusted comment as
//! `timestamp:<unix>\tfile:<name>` and nothing else
//! (`tauri-cli/src/helpers/updater_signature.rs::sign_file`), so turning the
//! flag on today makes **every** update fail with `MissingSignedVersion`.
//!
//! Turn it on the moment the CLI records it. The check is one command against
//! any release artifact:
//!
//! ```text
//! base64 -d < Astral_*.app.tar.gz.sig | sed -n 2p   # trusted comment line
//! ```
//!
//! If that line contains `version:`, add `"requireSignedVersion": true` to
//! `plugins.updater` and re-sign every release users can still update from.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Event carrying download progress while an update is being fetched.
const PROGRESS_EVENT: &str = "update://progress";

/// Event emitted once the bytes are in hand and the installer is running.
const INSTALLING_EVENT: &str = "update://installing";

/// Escape hatch so a developer can exercise the install path from a dev build.
///
/// Off by default: in `tauri dev` the app is a bare binary rather than an
/// installed bundle, and the updater resolves its extract path from the running
/// executable. Letting it run there means unpacking a release `.app` over a
/// Cargo target directory.
const DEV_INSTALL_ENV: &str = "ASTRAL_ALLOW_DEV_UPDATE";

/// What the updater found, in the only four shapes the UI has to render.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateState {
    /// The manifest's version is not newer than this build's.
    UpToDate,
    /// A newer release exists and carries an artifact for this platform.
    Available,
    /// This install cannot be updated in place — an RPM, or an architecture the
    /// release does not publish. Not an error: the answer is "use whatever
    /// installed this", not "try again".
    ///
    /// `.deb` installs are **not** in this bucket. They resolve
    /// `linux-x86_64-deb` and update through `dpkg -i`.
    Unsupported,
    /// The check itself failed: offline, DNS, a 5xx, an unparseable manifest.
    Error,
}

/// The newer release, as much of it as is safe to show.
///
/// Deliberately carries no URL and no signature.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct AvailableUpdate {
    /// The version the manifest announces, normalised by the plugin's semver parse.
    pub version: String,
    /// The manifest's release notes, when it carries any: the version's
    /// CHANGELOG.md section (`### Added` + `- item` Markdown), or on older
    /// manifests a single line, the release commit subject. Plain text — the
    /// webview parses it into sections and never renders it as HTML.
    pub notes: Option<String>,
    /// RFC 3339 publication date, when the manifest carries a `pub_date`.
    pub date: Option<String>,
}

/// The answer to "what version am I on, and is there a newer one?".
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct UpdateStatus {
    /// The running build's version — the same value the updater compares against,
    /// read from the app manifest rather than from `CARGO_PKG_VERSION`, so the
    /// number on screen is the number the decision was made with.
    pub current_version: String,
    pub state: UpdateState,
    /// Set if and only if `state` is `available`.
    pub available: Option<AvailableUpdate>,
    /// Why, for `unsupported` and `error`. Never populated otherwise.
    pub detail: Option<String>,
    /// Whether installing will ask the user for their password.
    ///
    /// True only for a Linux package install. `Update::install_inner` dispatches
    /// on the bundle type: a `.deb` goes to `install_deb`, which writes the
    /// package to a temp dir and runs `dpkg -i` through `pkexec` — falling back
    /// to a zenity/kdialog password box, and then to a terminal `sudo` that a
    /// windowed app has nowhere to show. Every other platform replaces files the
    /// user already owns and needs nothing.
    ///
    /// Surfaced because the prompt is the single most surprising thing about
    /// pressing "Update now", and a password box that arrives unannounced from
    /// a browser is a thing people are right to refuse.
    pub requires_privileges: bool,
}

impl UpdateStatus {
    fn new(current_version: String, state: UpdateState) -> Self {
        Self {
            current_version,
            state,
            available: None,
            detail: None,
            requires_privileges: installing_needs_a_password(),
        }
    }
}

/// Will `Update::install` need root?
///
/// Reads the bundle type the bundler patched into *this* copy of the executable
/// — it patches each package separately, so a `.deb` build really does report
/// `Deb` and an AppImage `AppImage`. `None` outside a bundle (a `cargo run`
/// binary), which needs nothing because it cannot install either.
fn installing_needs_a_password() -> bool {
    matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::Deb | tauri::utils::config::BundleType::Rpm)
    )
}

/// Download progress, as emitted on [`PROGRESS_EVENT`].
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
struct DownloadProgress {
    downloaded: u64,
    /// `None` when the server sends no `Content-Length`.
    total: Option<u64>,
}

/// Classify a failure from `check()` into a state the UI can render.
///
/// `TargetNotFound` / `TargetsNotFound` mean the manifest parsed and the release
/// is real, but it publishes nothing this install can apply — an RPM build, or
/// an architecture the release skipped. That is a different sentence to the user
/// than "the check failed", so it gets a different state.
///
/// The error enum is `#[non_exhaustive]`, hence the catch-all.
fn classify(err: &tauri_plugin_updater::Error) -> UpdateState {
    match err {
        tauri_plugin_updater::Error::TargetNotFound(_)
        | tauri_plugin_updater::Error::TargetsNotFound(_)
        | tauri_plugin_updater::Error::UnsupportedArch
        | tauri_plugin_updater::Error::UnsupportedOs => UpdateState::Unsupported,
        _ => UpdateState::Error,
    }
}

/// Format a release date for the webview, or drop it.
///
/// A date we cannot format is not worth failing an update check over, so a
/// formatting failure yields `None` rather than an error.
fn format_date(date: Option<time::OffsetDateTime>) -> Option<String> {
    date.and_then(|d| d.format(&time::format_description::well_known::Rfc3339).ok())
}

/// Ask the release manifest whether there is something newer.
///
/// # Errors
///
/// Only when the updater cannot be constructed at all — no endpoints in the
/// configuration, or a plugin that was never registered. Every *runtime*
/// failure (offline, bad manifest, no artifact for this platform) comes back as
/// an `Ok` with a `state`, because a UI that is told "what version am I on" must
/// still be able to answer that when the network is down.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<UpdateStatus, String> {
    let current_version = app.package_info().version.to_string();

    let updater = match app.updater_builder().build() {
        Ok(updater) => updater,
        Err(err) => return Err(format!("updater is not configured: {err}")),
    };

    match updater.check().await {
        Ok(Some(update)) => {
            tracing::info!(
                from = %current_version,
                to = %update.version,
                "update available"
            );
            let date = format_date(update.date);
            Ok(UpdateStatus {
                current_version,
                state: UpdateState::Available,
                available: Some(AvailableUpdate {
                    version: update.version.clone(),
                    notes: update.body.clone(),
                    date,
                }),
                detail: None,
                requires_privileges: installing_needs_a_password(),
            })
        }
        Ok(None) => {
            tracing::info!(version = %current_version, "no update available");
            Ok(UpdateStatus::new(current_version, UpdateState::UpToDate))
        }
        Err(err) => {
            let state = classify(&err);
            tracing::warn!(error = %err, ?state, "update check did not produce a release");
            Ok(UpdateStatus {
                current_version,
                state,
                available: None,
                detail: Some(err.to_string()),
                requires_privileges: installing_needs_a_password(),
            })
        }
    }
}

/// Re-resolve the pending update, refusing anything other than `expected_version`.
///
/// The check that produced the version on screen may be minutes or days old.
/// Rather than hold the `Update` handle open for that long — and install whatever
/// it was pointing at — the manifest is read again here, and the install is
/// refused if the answer moved. The user is told to check again; they are never
/// silently given a different release than the one they agreed to.
async fn resolve(app: &AppHandle, expected_version: &str) -> Result<Update, String> {
    let updater = app
        .updater_builder()
        .build()
        .map_err(|err| format!("updater is not configured: {err}"))?;

    let update = updater
        .check()
        .await
        .map_err(|err| err.to_string())?
        .ok_or_else(|| "there is no update to install".to_string())?;

    if update.version != expected_version {
        return Err(format!(
            "the available version changed from {expected_version} to {} while you were deciding; check again",
            update.version
        ));
    }

    Ok(update)
}

/// Download, verify and install `expected_version`, then restart into it.
///
/// Progress is reported on [`PROGRESS_EVENT`]; [`INSTALLING_EVENT`] fires once
/// the bytes are verified and the installer takes over.
///
/// # Errors
///
/// When the updater is unconfigured, when the manifest no longer offers
/// `expected_version`, when the download fails, or when the **signature does not
/// verify** — `Update::download` checks the minisign signature against the
/// compiled-in public key before a single byte is written anywhere.
///
/// # Platform behaviour
///
/// On Windows the installer is spawned and this process exits inside
/// `install()`, so nothing after it runs. On macOS and Linux the bundle is
/// replaced in place and this function restarts the app itself.
#[tauri::command]
pub async fn update_install(app: AppHandle, expected_version: String) -> Result<(), String> {
    if cfg!(debug_assertions) && std::env::var_os(DEV_INSTALL_ENV).is_none() {
        return Err(format!(
            "a development build has no installed bundle to replace; set {DEV_INSTALL_ENV}=1 to override"
        ));
    }

    let update = resolve(&app, &expected_version).await?;

    tracing::info!(version = %update.version, "downloading update");

    let progress_app = app.clone();
    let mut downloaded: u64 = 0;
    let bytes = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = progress_app.emit(PROGRESS_EVENT, DownloadProgress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|err| err.to_string())?;

    let _ = app.emit(INSTALLING_EVENT, ());
    tracing::info!(version = %update.version, bytes = bytes.len(), "installing update");

    // Installing replaces or restarts the process without a clean `Exit` event
    // (Windows: the installer; elsewhere: `restart`), which would leave the
    // running marker behind and read as a crash next launch (#94). If the
    // install fails the app keeps running, so the marker goes back.
    crate::reports::on_exit();
    // The MSI (and the NSIS installer) cannot replace a running astrald.exe: end
    // its task first (Windows only; not verified on Windows). Errors are ignored.
    let _ = tokio::task::spawn_blocking(|| astral_mcp::daemon::supervisor::Supervisor::for_user().map(|s| s.stop_for_update())).await;
    if let Err(err) = update.install(bytes) {
        crate::reports::resume_running();
        return Err(err.to_string());
    }

    // Windows never reaches this line: `install` replaces the process. macOS and
    // Linux have the new bundle on disk but are still running the old code.
    tracing::info!(version = %update.version, "restarting into the new version");
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The webview branches on these strings. They are part of the IPC contract
    /// with `store/updates.ts`, so they are pinned here rather than left to
    /// whatever `rename_all` happens to produce.
    #[test]
    fn update_state_serializes_as_snake_case() {
        let encode = |state: UpdateState| serde_json::to_string(&state).unwrap();
        assert_eq!(encode(UpdateState::UpToDate), r#""up_to_date""#);
        assert_eq!(encode(UpdateState::Available), r#""available""#);
        assert_eq!(encode(UpdateState::Unsupported), r#""unsupported""#);
        assert_eq!(encode(UpdateState::Error), r#""error""#);
    }

    #[test]
    fn status_carries_the_current_version_even_when_the_check_failed() {
        let status = UpdateStatus::new("0.1.5".into(), UpdateState::Error);
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["current_version"], "0.1.5");
        assert_eq!(json["state"], "error");
        assert!(json["available"].is_null());
    }

    /// The field exists on every state, not just `available` — the UI reads it
    /// to decide whether to warn before the button is pressed, and that has to
    /// be true before a check has succeeded.
    #[test]
    fn the_privilege_warning_is_reported_on_every_state() {
        for state in [
            UpdateState::UpToDate,
            UpdateState::Available,
            UpdateState::Unsupported,
            UpdateState::Error,
        ] {
            let json = serde_json::to_value(UpdateStatus::new("0.1.6".into(), state)).unwrap();
            assert!(
                json["requires_privileges"].is_boolean(),
                "requires_privileges must always be present, including for {state:?}"
            );
        }
    }

    /// Only a Linux package install asks for a password. This test runs on
    /// whatever the developer is on, so it asserts the invariant that holds
    /// everywhere: a build that is not a `.deb`/`.rpm` never claims it needs
    /// one. On macOS and Windows `bundle_type()` can never return those.
    #[test]
    fn only_a_linux_package_install_claims_it_needs_a_password() {
        if cfg!(not(target_os = "linux")) {
            assert!(
                !installing_needs_a_password(),
                "only a Linux .deb/.rpm install escalates; this is {}",
                std::env::consts::OS
            );
        }
    }

    /// An RPM install and an architecture the release skipped both come back as
    /// `TargetsNotFound`, and both deserve "not supported here" rather than
    /// "something went wrong".
    #[test]
    fn missing_platform_entries_are_unsupported_not_errors() {
        assert_eq!(
            classify(&tauri_plugin_updater::Error::TargetNotFound(
                "linux-x86_64-rpm".into()
            )),
            UpdateState::Unsupported
        );
        assert_eq!(
            classify(&tauri_plugin_updater::Error::TargetsNotFound(vec![
                "linux-x86_64-rpm".into(),
                "linux-x86_64".into(),
            ])),
            UpdateState::Unsupported
        );
        assert_eq!(
            classify(&tauri_plugin_updater::Error::ReleaseNotFound),
            UpdateState::Error
        );
    }

    /// The one URL the updater is allowed to read is the one the download page
    /// already reads. See `tests/updater_manifest.rs` for why that is enforced
    /// rather than merely intended.
    #[test]
    fn progress_payload_is_snake_case() {
        let json = serde_json::to_value(DownloadProgress {
            downloaded: 10,
            total: Some(20),
        })
        .unwrap();
        assert_eq!(json["downloaded"], 10);
        assert_eq!(json["total"], 20);
    }
}
