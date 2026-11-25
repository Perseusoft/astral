#!/usr/bin/env python3
"""Judge a release manifest (latest.json) the way the release workflow does.

Usage: validate-release-manifest.py <latest.json> [--partial linux]

Shared by release.yml (job `upload`, all four platforms) and the
`release-dry-run` job in ci.yml (`--partial linux`: only the ubuntu leg is
built there, so only the Linux targets are required). Everything else is judged
identically. Parsed with python, not jq, on purpose: the writer must not also
be the judge. The file lives in the repository, so the check is reviewed in the
same diff as the writer (scripts/ci/build-release-manifest.sh).
"""
import datetime
import json
import sys

raw = open(sys.argv[1], "rb").read()
try:
    doc = json.loads(raw.decode("utf-8"))
except Exception as exc:
    print(f"::error::release manifest is not valid JSON: {exc}")
    print(raw.decode("utf-8", "replace"))
    sys.exit(1)

problems = []
version = doc.get("version")
if not isinstance(version, str) or not version.strip():
    problems.append("version is missing or empty")
base_url = doc.get("base_url")
if not isinstance(base_url, str) or not base_url.startswith("https://"):
    problems.append(f"base_url is not an https URL: {base_url!r}")
base_url_str = base_url if isinstance(base_url, str) else ""
base_url_str = base_url_str.rstrip("/")
notes = doc.get("notes")
# Multi-line is expected now: `notes` is the CHANGELOG section. It must
# still be a non-empty string — the updater hands it to the UI as-is —
# and bounded, so a runaway extraction (a missing next heading) cannot
# put the whole file in every client's update check. The extraction
# stops at the next `## ` heading, so a second version heading inside
# `notes` is the runaway itself; the size bound is only a backstop.
# It was 8000 until 0.2.1, whose section (the unpublished 0.2.0's
# features plus its own fix) is about 9000 characters: a legitimate
# section must never fail the release.
if not isinstance(notes, str) or not notes.strip():
    problems.append(f"notes is not a non-empty string: {notes!r}")
elif any(line.startswith("## ") for line in notes.splitlines()):
    problems.append("notes contains another version's `## ` heading; the CHANGELOG extraction ran past its section")
elif len(notes) > 32000:
    problems.append(f"notes is {len(notes)} characters; the CHANGELOG extraction ran past its section")
assets = doc.get("assets")
if not isinstance(assets, dict) or not assets:
    problems.append("assets is missing or empty")
else:
    for key, value in assets.items():
        # The client builds `base_url + "/" + assets[key]`, so an asset
        # has to be a bare filename or the URL it builds is wrong.
        if not isinstance(value, str) or not value.strip() or "/" in value:
            problems.append(f"asset {key!r} is not a bare filename: {value!r}")

# ── The updater's half of the same document ──────────────────────
#
# This is the gate that keeps ONE manifest honest. Without it the
# download half can keep passing while the updater half is missing,
# empty, or pointing at an artifact the upload step never produced —
# and the symptom on a user's machine is silence: an updater that
# errors on the endpoint reports nothing and never updates again.
#
# Strict on purpose. A release that cannot be updated *from* is worse
# than a release that is a day late, because every copy installed from
# it is stranded until the next one.

# The targets `Updater::get_urls` resolves for the installers we
# actually distribute, and the artifact each one must name.
#
# The suffixes are the new thing, and they close a hole this release
# opened. Tauri 2 signs installers in place, so `platforms` now points
# at the installers themselves rather than at per-platform archives —
# which means two entries can be swapped and still look plausible. The
# plugin sniffs the bytes, so a .deb URL sitting under
# `linux-x86_64-appimage` would reach `install_appimage`, fail
# `is_gz`, and write a Debian package over the user's running
# AppImage. Nothing downstream would catch it.
REQUIRED_TARGETS = {
    "darwin-aarch64": ".app.tar.gz",
    "darwin-x86_64": ".app.tar.gz",
    # MSI installs resolve `windows-x86_64-msi` first and fall back to
    # the bare key; both are published and both name the MSI.
    "windows-x86_64": ".msi",
    "windows-x86_64-msi": ".msi",
    "linux-x86_64-appimage": ".AppImage",
    # A .deb install reports `deb` from the bundle-type string the
    # bundler patches into its own copy of the binary, resolves this
    # key, and installs through `dpkg -i` behind a polkit prompt.
    "linux-x86_64-deb": ".deb",
}
# Published when the Windows build produced an NSIS installer. Not
# required: we distribute the MSI, and a missing NSIS entry only means
# a hand-installed NSIS build cannot self-update.
OPTIONAL_TARGETS = {"windows-x86_64-nsis": "-setup.exe"}
ALL_TARGETS = {**REQUIRED_TARGETS, **OPTIONAL_TARGETS}

# `--partial <os>`: a dry run that built one OS only. The manifest must still be
# complete for that OS; the other platforms' targets are simply not expected.
REQUIRED = REQUIRED_TARGETS
if "--partial" in sys.argv:
    _os = sys.argv[sys.argv.index("--partial") + 1]
    REQUIRED = {t: s for t, s in REQUIRED_TARGETS.items() if t.startswith(_os + "-")}
    if not REQUIRED:
        print(f"::error::--partial {_os!r} matches no required target")
        sys.exit(2)

pub_date = doc.get("pub_date")
if pub_date != doc.get("date"):
    problems.append(
        f"pub_date {pub_date!r} and date {doc.get('date')!r} must name the same instant"
    )
try:
    # What the updater does with it. A `pub_date` it cannot parse makes
    # it reject the entire manifest, not just the date.
    datetime.datetime.fromisoformat(str(pub_date).replace("Z", "+00:00"))
except Exception:
    problems.append(f"pub_date is not RFC 3339: {pub_date!r}")

platforms = doc.get("platforms")
if not isinstance(platforms, dict) or not platforms:
    problems.append(
        "platforms is missing or empty — the in-app updater cannot parse this "
        "manifest at all. It falls through to the single-platform shape and "
        "errors with 'the `url` field was not set on the updater response'."
    )
else:
    missing = sorted(set(REQUIRED) - set(platforms))
    if missing:
        problems.append(
            f"platforms is missing {missing} — those platforms would be stranded "
            "on their current version until the next release"
        )
    # Checked before the generic unknown-target message, which would
    # otherwise swallow the one case that has a specific explanation.
    if "linux-x86_64" in platforms:
        problems.append(
            "platforms must not carry a bare `linux-x86_64`: it is the fallback for "
            "installs we do not publish (an RPM, an unknown arch), and whatever it "
            "names gets written over the executable path — root-owned for a package "
            "install. Every Linux install we ship resolves its own specific key."
        )
    unknown = sorted(set(platforms) - set(ALL_TARGETS) - {"linux-x86_64"})
    if unknown:
        problems.append(f"platforms carries unrecognised target(s) {unknown}")
    for target, entry in platforms.items():
        if not isinstance(entry, dict):
            problems.append(f"platform {target!r} is not an object: {entry!r}")
            continue
        url = entry.get("url")
        if not isinstance(url, str) or not url.startswith(base_url_str + "/"):
            problems.append(
                f"platform {target!r} url must sit under {base_url_str!r}: {url!r}"
            )
        elif target in ALL_TARGETS and not url.split("?", 1)[0].endswith(ALL_TARGETS[target]):
            # The plugin decides how to install by sniffing the bytes,
            # not by reading this name — so a swapped pair installs
            # the wrong package type instead of failing.
            problems.append(
                f"platform {target!r} must name a {ALL_TARGETS[target]} artifact, "
                f"not {url.split('?', 1)[0].rsplit('/', 1)[-1]!r}"
            )
        elif not url.endswith("?src=update"):
            problems.append(
                f"platform {target!r} url must end with ?src=update (download counter, #124): {url!r}"
            )
        signature = entry.get("signature")
        if not isinstance(signature, str) or not signature.strip():
            problems.append(
                f"platform {target!r} has no signature — every client would download "
                "the update and then refuse it"
            )
        elif any(c.isspace() for c in signature):
            # The signature is the base64 of a .sig file. Whitespace in
            # it means the file was spliced in rather than read.
            problems.append(f"platform {target!r} signature contains whitespace")

if problems:
    for problem in problems:
        print(f"::error::release manifest: {problem}")
    sys.exit(1)

print("release manifest parses and carries every field the client needs:")
print(json.dumps(doc, indent=2, ensure_ascii=False))
