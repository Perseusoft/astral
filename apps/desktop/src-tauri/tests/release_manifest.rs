//! Does the manifest CI publishes actually satisfy the updater that reads it?
//!
//! ## Why this is not asserted against a hand-written struct
//!
//! The question is not "is this JSON the shape I remember the format being". It
//! is "will `tauri-plugin-updater` parse it, and will it find an entry for this
//! platform". So every assertion here goes through
//! [`tauri_plugin_updater::RemoteRelease`] — the plugin's own type, with the
//! plugin's own hand-written `Deserialize` impl
//! (`tauri-plugin-updater/src/updater.rs`) — and through
//! [`RemoteRelease::download_url`] / [`RemoteRelease::signature`], which are the
//! two functions `Updater::check` actually calls. A replica of the type would
//! assert what we believe about the format; this asserts the format.
//!
//! ## What the fixture is
//!
//! `.github/release-manifest.example.json` is the shape the release workflow
//! builds, for a fictional `v0.9.9`. It lives beside the workflow because the
//! workflow is what has to keep producing it, and it is read — not copied — by
//! this test and by `packages/uadp-renderer/src/lib/release-manifest.test.ts`.
//! Those two readers are the download page and the updater, which is the whole
//! point: **one document, two consumers, neither tripping over the other's
//! keys.**
//!
//! The signatures in the fixture are placeholders. Signature *verification* is
//! the plugin's own well-covered code and needs a real private key; what cannot
//! be taken on trust is that a signature arrives at it at all, and that is what
//! is checked here.

use std::path::{Path, PathBuf};
use tauri_plugin_updater::{RemoteRelease, RemoteReleaseInner};

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .expect("apps/desktop/src-tauri is three levels below the repo root")
        .to_path_buf()
}

fn fixture() -> String {
    let path = repo_root().join(".github/release-manifest.example.json");
    std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("{} must be readable: {e}", path.display()))
}

fn parsed() -> RemoteRelease {
    serde_json::from_str::<RemoteRelease>(&fixture()).expect(
        "the published manifest must deserialize as tauri_plugin_updater::RemoteRelease — \
         if this fails, every installed copy of Astral logs \
         'failed to deserialize update response' and never updates again",
    )
}

/// **The break that made all the others moot.** The manifest served at the
/// updater endpoint today has `version, date, notes, base_url, assets` and no
/// `platforms`. The plugin's `Deserialize` falls through to the Dynamic shape
/// when `platforms` is absent and then demands a top-level `url`, so that
/// document does not merely fail to offer an update — it fails to parse.
#[test]
fn the_manifest_parses_as_a_static_update_manifest() {
    let release = parsed();
    assert!(
        matches!(release.data, RemoteReleaseInner::Static { .. }),
        "the manifest must carry a `platforms` object. Without one the plugin treats it as a \
         single-platform 'dynamic' response and errors with \
         'the `url` field was not set on the updater response'"
    );
}

/// `version` is published with the `v` prefix the git tag carries, because the
/// download page shows it. The plugin's `parse_version` trims a leading `v`
/// before handing it to semver, so one spelling serves both.
#[test]
fn the_v_prefixed_tag_parses_as_semver() {
    assert_eq!(parsed().version.to_string(), "0.9.9");
}

/// `pub_date` is the key the plugin reads, and it must be RFC 3339 or the whole
/// document is rejected — a malformed date takes the release down with it.
/// `date` is the key the download page reads. The same instant under both names
/// is the cost of one file, and it is paid once, in CI.
#[test]
fn the_publication_date_is_read_from_pub_date() {
    let release = parsed();
    let date = release.pub_date.expect("pub_date must be present and RFC 3339");
    assert_eq!(date.year(), 2026);

    let raw: serde_json::Value = serde_json::from_str(&fixture()).unwrap();
    assert_eq!(
        raw["pub_date"], raw["date"],
        "`date` (download page) and `pub_date` (updater) must name the same instant"
    );
}

/// Every target this project publishes a build for, and the artifact each one
/// must resolve to.
///
/// ## These are the names Tauri 2 really produces
///
/// v0.1.6 shipped this table with `.msi.zip`, `-setup.nsis.zip` and
/// `.AppImage.tar.gz` in it, read out of `tauri-bundler`'s
/// `updater_bundle.rs`. Those are the `"v1Compatible"` shapes. With
/// `createUpdaterArtifacts: true` Tauri 2 **signs the installers in place** and
/// produces no archive at all except on macOS, so the release built five
/// signatures the workflow could not recognise and the validator — correctly —
/// refused to publish the manifest.
///
/// The plugin accepts the native shapes as first-class input: it decides how to
/// install by sniffing the bytes, not by reading the name.
/// `Update::extract` (Windows) tries `infer::archive::is_zip`, then
/// `is_exe`/`is_msi`; `install_appimage` (Linux) tries `infer::archive::is_gz`
/// and otherwise writes the bytes straight over the running AppImage. The
/// archive branches are the compatibility path, not the main one.
///
/// ## The fallback chain
///
/// `Updater::get_urls` looks for `{os}-{arch}-{bundle_type}` first and falls
/// back to `{os}-{arch}`, so a Windows MSI install tries `windows-x86_64-msi`
/// then `windows-x86_64`; both are published and both name the MSI, because the
/// MSI is what we ship.
///
/// `linux-x86_64-deb` is here because it now works. `bundle_type()` reads a
/// string the bundler patches into each bundle's *own* copy of the executable —
/// the Linux leg logs three "Patching ... with bundle type information" lines,
/// one per package — so a `.deb` install reports `deb`, resolves this key, and
/// installs through `dpkg -i` behind a polkit prompt. Telling those users their
/// package manager would handle it was false: nobody packaged Astral for apt,
/// they downloaded a `.deb` from the website, and nothing would ever have
/// updated it.
const PUBLISHED_TARGETS: &[(&str, &str)] = &[
    ("darwin-aarch64", "Astral_v0.9.9_aarch64.app.tar.gz"),
    ("darwin-x86_64", "Astral_v0.9.9_x86_64.app.tar.gz"),
    ("windows-x86_64", "Astral_v0.9.9_windows.msi"),
    ("windows-x86_64-msi", "Astral_v0.9.9_windows.msi"),
    ("windows-x86_64-nsis", "Astral_v0.9.9_windows-setup.exe"),
    ("linux-x86_64-appimage", "Astral_v0.9.9_linux.AppImage"),
    ("linux-x86_64-deb", "Astral_v0.9.9_linux.deb"),
];

#[test]
fn every_published_target_resolves_to_its_artifact_and_a_signature() {
    let release = parsed();

    for (target, artifact) in PUBLISHED_TARGETS {
        let url = release
            .download_url(target)
            .unwrap_or_else(|e| panic!("no download URL for `{target}`: {e}"));
        assert!(
            url.path().ends_with(artifact),
            "`{target}` must resolve to {artifact}, not {url}"
        );
        assert_eq!(
            url.scheme(),
            "https",
            "`{target}` must be fetched over TLS: {url}"
        );
        // The downloads Worker (infra/downloads-counter, #124) tells an in-app
        // update from a website download by this query. The plugin verifies the
        // signature over the bytes, so the query is harmless to the update.
        assert_eq!(
            url.query(),
            Some("src=update"),
            "`{target}` must carry ?src=update: {url}"
        );

        let signature = release
            .signature(target)
            .unwrap_or_else(|e| panic!("no signature for `{target}`: {e}"));
        assert!(
            !signature.trim().is_empty(),
            "`{target}` carries an empty signature, which cannot verify"
        );
    }
}

/// A bare `linux-x86_64` entry remains a silent trap, so its absence is
/// asserted rather than left to whoever next edits the workflow.
///
/// Every Linux install we ship now resolves its own specific key, so the
/// fallback is only ever reached by something we did not publish — an RPM, an
/// unknown architecture. Whatever it named would be written over
/// `self.extract_path`, which for a package install is a root-owned
/// `/usr/bin/astral`. Absent, that fails before anything is downloaded.
#[test]
fn there_is_no_bare_linux_target_to_fall_back_to() {
    let release = parsed();
    assert!(
        release.download_url("linux-x86_64").is_err(),
        "`linux-x86_64` must not be published: it is the fallback for installs we do not \
         publish, and whatever it names gets written over the executable path"
    );
}

/// The artifact extension each target must name.
///
/// The plugin picks its install path by sniffing the downloaded bytes, so a
/// swapped pair of entries does not fail — it installs the wrong package type.
/// A `.deb` URL under `linux-x86_64-appimage` would reach `install_appimage`,
/// miss `is_gz`, and `fs::write` a Debian package over the user's running
/// AppImage. This is the check that the manifest's names and its keys agree,
/// and it is mirrored by the CI validator so a hand-edited manifest meets it
/// too.
#[test]
fn each_target_names_an_artifact_of_the_kind_that_target_installs() {
    let release = parsed();

    let expected: &[(&str, &str)] = &[
        ("darwin-aarch64", ".app.tar.gz"),
        ("darwin-x86_64", ".app.tar.gz"),
        ("windows-x86_64", ".msi"),
        ("windows-x86_64-msi", ".msi"),
        ("windows-x86_64-nsis", "-setup.exe"),
        ("linux-x86_64-appimage", ".AppImage"),
        ("linux-x86_64-deb", ".deb"),
    ];

    for (target, suffix) in expected {
        let url = release.download_url(target).expect(target);
        assert!(
            url.path().ends_with(suffix),
            "`{target}` installs {suffix} artifacts but names {url}"
        );
    }

    // And the one confusion that would survive a suffix check done per-entry:
    // the AppImage and the deb must not be the same object.
    assert_ne!(
        release.download_url("linux-x86_64-appimage").unwrap(),
        release.download_url("linux-x86_64-deb").unwrap(),
        "the AppImage and the .deb entries must not name the same artifact"
    );
}

/// The single-manifest decision, from the updater's side.
///
/// `InnerRemoteRelease` is not `deny_unknown_fields`, so `base_url`, `assets`
/// and `date` — everything the download page needs — pass straight through it.
/// This is the property that makes one file possible; if a future plugin version
/// tightened it, this test is where that would surface, with the reason attached.
#[test]
fn the_download_pages_keys_do_not_disturb_the_updater() {
    let raw: serde_json::Value = serde_json::from_str(&fixture()).unwrap();
    for key in ["base_url", "assets", "date"] {
        assert!(
            !raw[key].is_null(),
            "the fixture must carry `{key}`, or it is not testing the shared manifest"
        );
    }

    // Parsing succeeded above with all of them present; assert the updater's own
    // view is unaffected by them.
    let release = parsed();
    assert_eq!(
        release.notes.as_deref(),
        Some("feat(updater): check for updates from inside Astral")
    );
}

/// The manifest as it is served **today**, recorded so the regression has a
/// name.
///
/// This is the document currently at
/// `https://downloads.perseusoft.tech/astral-releases/latest.json`, with only
/// the version changed. It is not that the updater finds no update in it — it
/// cannot read it at all. Worth knowing precisely, because "no update
/// available" and "the endpoint is unparseable" look identical from the outside
/// and only one of them is fixed by waiting for the next release.
#[test]
fn the_manifest_shipped_before_this_change_does_not_even_parse() {
    const AS_PUBLISHED: &str = r#"{
      "version": "v0.1.5",
      "date": "2026-09-30T10:00:00Z",
      "notes": "a release",
      "base_url": "https://downloads.perseusoft.tech/astral-releases/v0.1.5",
      "assets": {
        "macos_arm": "Astral_v0.1.5_aarch64.dmg",
        "windows": "Astral_v0.1.5_windows.msi"
      }
    }"#;

    let err = serde_json::from_str::<RemoteRelease>(AS_PUBLISHED)
        .expect_err("a manifest with no `platforms` must not parse");
    assert!(
        err.to_string().contains("`url` field was not set"),
        "expected the Dynamic-shape fallback to demand a top-level `url`, got: {err}"
    );
}
