---
name: release
description: Cuts an Astral desktop release following RELEASE.md, from the CHANGELOG check to the published manifests. Use when the user says "cut a release", "release 0.x.y", "bump the version", "tag the release", "is the release ready", "verify the release" or "update the downloads after the release". Not for deploying the gateway, sentinel or landing by themselves, and not for publishing the VS Code extension.
---

# Astral Release

> **Execution model**: follow `CLAUDE.md` → "Orchestration Model"; here the orchestrator asks for approvals, runs the bump, the checks and the CI watch itself (they are commands, not design), and delegates the landing change to `typescript-pro` and the agents' what's-new text to `prompt-engineer`.

`RELEASE.md` is the source of truth. This skill is the order of operations and the stop points. Read `RELEASE.md` before starting; if it and this file disagree, `RELEASE.md` wins.

## Stop points (owner approval required)

Pushing a tag publishes installers to every user through the in-app updater. It cannot be undone. **Stop and ask the owner before each of these, every time**:

1. `git push` of the release commit;
2. `git tag vX.Y.Z` and `git push --tags`;
3. merging the landing change that turns downloads on.

Everything before step 5 below is local and reversible.

## Steps

### 1. Preconditions

- Work in the main checkout on a branch from `origin/main` (never a worktree; see CLAUDE.md → Working Rules).
- `CHANGELOG.md` → `## [Unreleased]` says, for users, what this release changes (`### Added` / `### Changed` / `### Fixed`). The bump refuses an empty section. These notes are shown inside the app, before and after updating.
- `gitleaks` is installed (`brew install gitleaks`).
- `Cargo.lock` is committed and current; the Tauri crates and the `@tauri-apps/*` npm packages agree in major.minor. `tauri build` refuses to bundle otherwise, and that is how v0.2.0 failed.

### 2. The gateway first

A desktop build released against a gateway that lacks a route it calls is broken for every user until they update. Check production:

```bash
node scripts/check-gateway-contract.mjs
```

If it fails: deploy the gateway (`.github/workflows/deploy-gateway.yml`, owner approval), confirm the route answers, then continue. Never the other way round.

### 3. Check and bump

```bash
cargo xtask preflight            # version sources agree + gitleaks (staged + commits since the last tag)
cargo xtask bump X.Y.Z --check   # dry run: lists every file it would change
cargo xtask bump X.Y.Z           # Cargo.toml, tauri.conf.json, prism snapshots, Cargo.lock, CHANGELOG
cargo xtask release-notes X.Y.Z  # the text that goes into latest.json `notes`
```

Never edit a version by hand: the workflow refuses a tag that does not match `tauri.conf.json` and `Cargo.toml`.

### 4. Verify the tree, then commit

```bash
cargo clippy --all -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names
cargo test --all
pnpm type-check && pnpm test
git diff --stat
git commit -am "chore: X.Y.Z — <one line>"
```

Report the commit and wait for approval.

### 5. Tag and push (approval required)

```bash
git tag vX.Y.Z && git push --tags
```

A tag with a hyphen (`vX.Y.Z-beta.1`) is published as a pre-release.

### 6. Watch the run

```bash
gh run list --workflow release.yml --limit 3
gh run watch <run-id>
gh run view <run-id> --log-failed
```

Jobs, in order: `gateway-contract`, `preflight`, `build` (macOS arm64 and x86_64, Ubuntu 22.04, Windows), `build-astral-test`, `upload-astral-test`, `upload`. What to read in the logs, from `RELEASE.md` → "Verifying a release end to end":

- **build**, *List produced bundles*: "Updater artifacts and signatures" non-empty on all four legs, and no `updater secret key ... does not match the public key` warning. If that warning is there, the release cannot be used as an update.
- **upload**, *Upload updater artifacts to R2*: six uploads, one `Skipping … .rpm` line, and *Verify the release manifest parses* prints seven `platforms` entries.
- The Windows leg of `build-astral-test` is `continue-on-error` (#34). If it fails, the manifest is published without `windows_x64`; report that, do not hide it.

### 7. Verify what was published

```bash
curl -s https://downloads.astrallab.dev/astral-releases/latest.json | jq 'keys, (.platforms | keys)'
curl -fsS https://downloads.astrallab.dev/astral-test/latest.json | jq .version
curl -fsSI https://downloads.astrallab.dev/astral-test/latest/astral-test-x86_64-unknown-linux-gnu.tar.gz | head -1
```

The first must show `assets` and `platforms` and the new version; the second the new version.

### 8. Update the landing downloads

The desktop rows read `astral-releases/latest.json` at run time and need no change. The `astral-test` rows are static: set `ASTRAL_TEST_PUBLISHED` in `apps/landing/src/data/downloads.ts` to the keys that `assets` has in `astral-test/latest.json` (leave out `windows_x64` if the release lacks it; that row stays "Coming soon"). Then:

```bash
pnpm vitest run apps/landing/src/data/downloads.test.ts
pnpm --filter @astral/landing build
```

A push to `main` under `apps/landing/**` deploys the landing (`deploy-landing.yml`), so merging this is a stop point.

### 9. Report

- The tag, the run URL and each job's result.
- The manifest checks from step 7, verbatim.
- What was **not** verified. The in-app update itself is only proven by updating an installed copy (`RELEASE.md`, steps 4 to 8 of "Verifying a release end to end"), per platform, by a person. Windows has no runtime environment: say "not verified on Windows".
- Update the release issue (`area: release`) with the same content.

## If something fails

- **Preflight or gitleaks fails**: fix the cause. Do not add to `.gitleaksignore` and do not skip the check without the owner's decision.
- **A build job fails after the tag is pushed**: do not move or delete the tag on your own. Report the failing step and let the owner choose between a fix and a new patch version; v0.2.1 exists because v0.2.0 failed in every build job.
- **`gateway-contract` fails in `upload`**: nothing has reached R2 yet. Deploy the gateway, then re-run the release.
