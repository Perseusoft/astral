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
/// `Updater::get_urls` looks for `{os}-{arch}-{bundle_type}` first and falls
/// back to `{os}-{arch}`, so a Windows MSI install tries `windows-x86_64-msi`
/// then `windows-x86_64`; both are published and both point at the MSI zip,
/// because the MSI is what we ship.
///
/// **`linux-x86_64` is deliberately absent.** A `.deb` install resolves
/// `linux-x86_64-deb`, misses, and falls back to the bare key. If that key
/// existed and named the AppImage, the updater would download ~100 MB and then
/// fail writing to a root-owned `/usr/bin`. Leaving it out turns that into a
/// clean `TargetsNotFound`, which `commands/update.rs` renders as "this install
/// is updated by your package manager".
const PUBLISHED_TARGETS: &[(&str, &str)] = &[
    ("darwin-aarch64", "Astral_v0.9.9_aarch64.app.tar.gz"),
    ("darwin-x86_64", "Astral_v0.9.9_x86_64.app.tar.gz"),
    ("windows-x86_64", "Astral_v0.9.9_windows.msi.zip"),
    ("windows-x86_64-msi", "Astral_v0.9.9_windows.msi.zip"),
    ("windows-x86_64-nsis", "Astral_v0.9.9_windows-setup.nsis.zip"),
    ("linux-x86_64-appimage", "Astral_v0.9.9_linux.AppImage.tar.gz"),
];

#[test]
fn every_published_target_resolves_to_its_artifact_and_a_signature() {
    let release = parsed();

    for (target, artifact) in PUBLISHED_TARGETS {
        let url = release
            .download_url(target)
            .unwrap_or_else(|e| panic!("no download URL for `{target}`: {e}"));
        assert!(
            url.as_str().ends_with(artifact),
            "`{target}` must resolve to {artifact}, not {url}"
        );
        assert_eq!(
            url.scheme(),
            "https",
            "`{target}` must be fetched over TLS: {url}"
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

/// See the comment on [`PUBLISHED_TARGETS`]. A bare `linux-x86_64` entry is a
/// silent trap for `.deb` installs, so its absence is asserted rather than left
/// to whoever next edits the workflow.
#[test]
fn there_is_no_bare_linux_target_for_a_deb_install_to_fall_back_to() {
    let release = parsed();
    assert!(
        release.download_url("linux-x86_64").is_err(),
        "`linux-x86_64` must not be published: a .deb install falls back to it after missing \
         `linux-x86_64-deb`, and would download an AppImage it cannot install over /usr/bin"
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
