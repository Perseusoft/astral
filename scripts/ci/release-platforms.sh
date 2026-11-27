#!/usr/bin/env bash
# The updater's half of the release: from the signed artifacts, build the
# `platforms` block of latest.json (target key -> { url, signature }).
#
#   release-platforms.sh <artifacts-dir> <version> <out-platforms.json>
#
# Shared by release.yml (job `upload`, UPLOAD=1: each artifact is also put in R2
# and proven there with head-object before it may be named) and the
# `release-dry-run` job in ci.yml (UPLOAD unset: nothing leaves the runner).
# The classification and the target keys are identical in both, which is the
# point of the script: the dry run cannot drift from the release.
#
# With UPLOAD=1 the caller supplies AWS_* credentials, R2_ENDPOINT and R2_BUCKET.
#
# ## What Tauri 2 actually hands us
#
# `bundle.createUpdaterArtifacts: true` **signs the installers in place**. It is
# not the `"v1Compatible"` mode, which wraps each one in a `.tar.gz`/`.zip`
# first; that mode exists to migrate off Tauri 1 and this project has never
# been on it. So:
#
#   macOS    Astral.app.tar.gz            + .sig   (the one archive)
#   Linux    Astral_X_amd64.AppImage      + .sig
#            Astral_X_amd64.deb           + .sig
#            Astral-X.x86_64.rpm          + .sig   (signed, not shipped)
#   Windows  Astral_X_x64_en-US.msi       + .sig
#            Astral_X_x64-setup.exe       + .sig
#
# The plugin accepts every one of those. It sniffs the bytes rather than
# trusting a name: `Update::extract` on Windows tries `infer::archive::is_zip`,
# then `is_exe`/`is_msi`; `install_appimage` on Linux tries
# `infer::archive::is_gz` and otherwise writes the bytes straight over the
# running AppImage. The archive branches are the compatibility ones.
#
# ## Why the loop reads signatures, not archives
#
# "No signature, no entry" is structural: the iteration is over `*.sig`, so an
# unsigned artifact cannot produce a `platforms` entry at all. The validator's
# required-target list (validate-release-manifest.py) is what turns that
# absence into a failed release.
set -euo pipefail

ART="${1:?usage: release-platforms.sh <artifacts-dir> <version> <out-platforms.json>}"
VERSION="${2:?version}"
OUT="${3:?output file}"
ART="${ART%/}"
UPLOAD="${UPLOAD:-0}"

DEST="astral-releases/${VERSION}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=release-host.sh
source "${here}/release-host.sh"
BASE="${RELEASE_HOST}/${DEST}"

echo '{}' > "$OUT"

while IFS= read -r -d '' sig; do
  f="${sig%.sig}"

  # Which build matrix leg produced it: `<artifacts-dir>/<name>/...`.
  rel="${sig#"${ART}"/}"
  parent_dir="${rel%%/*}"

  # Classified before the artifact is required to exist, because the `.rpm.sig`
  # arrives on its own by design: `*.sig` is collected unfiltered and `*.rpm` is
  # not collected at all, so the signature for a package we do not distribute
  # has nothing beside it. Checking existence first would fail every release.
  case "$f" in
    *.app.tar.gz) kind="app" ;;
    *.AppImage)   kind="appimage" ;;
    *.deb)        kind="deb" ;;
    *.msi)        kind="msi" ;;
    *-setup.exe)  kind="nsis" ;;
    *.rpm)
      # Signed because `bundle.targets` is "all", but the installer loop does
      # not upload it and `assets` has no key for it, so no user can have an RPM
      # install of Astral. A `platforms` entry for it would be an offer nobody
      # can take.
      echo "Skipping ${f}: .rpm is built and signed but not distributed."
      continue
      ;;
    *)
      echo "::warning::ignoring unrecognised signed artifact ${f}"
      continue
      ;;
  esac

  # Now that it is an artifact we mean to publish, it has to be here. A
  # signature that outlived the file it signs would otherwise become a
  # `platforms` entry pointing at nothing we hold.
  if [ ! -f "$f" ]; then
    echo "::error::${sig} has no artifact beside it at ${f}. The upload-artifact patterns in the build job collected the signature and not the file it signs."
    exit 1
  fi

  # The updater target keys this artifact answers to, and the name it is
  # published under.
  #
  # `Updater::get_urls` tries `{os}-{arch}-{bundle_type}` and then
  # `{os}-{arch}`. `bundle_type()` reads a string the bundler patches into each
  # bundle's own copy of the executable, so a .deb install really does report
  # `deb` and resolve `linux-x86_64-deb`.
  #
  # There is still deliberately no bare `linux-x86_64`. Every Linux install we
  # ship resolves its own specific key, so the fallback is only ever reached by
  # something we did not publish (an RPM, an unknown arch). If it existed and
  # named the AppImage, the plugin would hand those bytes to `install_appimage`,
  # which writes them over `self.extract_path` (`/usr/bin/astral` for a package
  # install, which is root-owned). Absent, it fails before downloading.
  case "${parent_dir}:${kind}" in
    astral-macos-aarch64*:app)  dest_name="Astral_${VERSION}_aarch64.app.tar.gz"; targets="darwin-aarch64" ;;
    astral-macos-x86_64*:app)   dest_name="Astral_${VERSION}_x86_64.app.tar.gz";  targets="darwin-x86_64" ;;
    astral-linux*:appimage)     dest_name="Astral_${VERSION}_linux.AppImage";     targets="linux-x86_64-appimage" ;;
    astral-linux*:deb)          dest_name="Astral_${VERSION}_linux.deb";          targets="linux-x86_64-deb" ;;
    astral-windows*:msi)        dest_name="Astral_${VERSION}_windows.msi";        targets="windows-x86_64 windows-x86_64-msi" ;;
    astral-windows*:nsis)       dest_name="Astral_${VERSION}_windows-setup.exe";  targets="windows-x86_64-nsis" ;;
    *)
      echo "::warning::ignoring ${f}: no updater target for ${parent_dir}:${kind}"
      continue
      ;;
  esac

  if [ "$UPLOAD" = "1" ]; then
    # Uploaded unconditionally, even though the installer loop in release.yml
    # already placed the .msi, .AppImage and .deb under these exact names.
    # Re-putting identical bytes is idempotent and costs a few seconds; the
    # alternative is this step trusting the other one's naming, and a
    # `platforms` URL that is wrong in that way is a 404 delivered to every
    # client at once.
    echo "Uploading updater artifact: ${dest_name}"
    aws s3 cp "$f" "s3://${R2_BUCKET}/${DEST}/${dest_name}" \
      --endpoint-url "${R2_ENDPOINT}" \
      --content-type "application/octet-stream"

    # The `.sig` is published too. The manifest carries the signature inline,
    # so the updater never fetches this: it is there so a release can be
    # verified by hand by someone who does not trust the manifest.
    aws s3 cp "${sig}" "s3://${R2_BUCKET}/${DEST}/${dest_name}.sig" \
      --endpoint-url "${R2_ENDPOINT}" \
      --content-type "text/plain"

    # Prove the object is really there before naming it in a manifest every
    # installed copy will trust. `aws s3 cp` has been known to exit 0 through a
    # proxy that dropped the body, and the symptom of that is indistinguishable
    # from a wrong name.
    if ! aws s3api head-object \
         --bucket "${R2_BUCKET}" --key "${DEST}/${dest_name}" \
         --endpoint-url "${R2_ENDPOINT}" >/dev/null; then
      echo "::error::${DEST}/${dest_name} is not in the bucket after upload. Refusing to put it in the manifest."
      exit 1
    fi
  else
    echo "Dry run: would publish ${dest_name} (not uploaded)"
  fi

  for target in $targets; do
    # --rawfile, not $(cat): the signature goes into the JSON as data that jq
    # escapes, never as shell text that bash might expand.
    jq --arg t "$target" \
       --arg url "${BASE}/${dest_name}" \
       --rawfile sig "${sig}" \
       '.[$t] = { url: $url, signature: ($sig | gsub("\\s"; "")) }' \
       "$OUT" > "${OUT}.next"
    mv "${OUT}.next" "$OUT"
  done
done < <(find "$ART" -type f -name "*.sig" -print0)

echo "=== platforms block ==="
jq 'to_entries | map({ (.key): .value.url }) | add' "$OUT"
