---
name: fable-sweep
description: Periodic deep clean-up review of Astral on Fable - code-reviewer-fable and security-auditor-fable over everything merged since the last sweep, one prioritised report, findings filed as GitHub issues, and the sweep marker moved forward. Use ONLY when the owner asks for it in this conversation - "Fable sweep", "run the Fable sweep", "limpieza con Fable", "revisión con Fable", or /fable-sweep. Never start it on your own, never as part of another task, and never to "be thorough". Not for reviewing one PR (code-reviewer) or auditing one area (security-auditor).
---

# Astral Fable Sweep

> **Execution model**: follow `CLAUDE.md` → "Orchestration Model"; here the two `*-fable` agents review, `runner` does the bookkeeping, and the orchestrator writes the report.

**Owner-invoked only.** If the owner did not ask for a Fable sweep in this conversation, stop and offer `code-reviewer` / `security-auditor` instead.

**Cost warning.** This is the most expensive thing the harness does. Each Fable agent reads widely beyond the diff; as a rough, unmeasured guide, expect a sweep to cost on the order of ten ordinary opus reviews, and a first sweep (no marker, range from the last release) more. Tell the owner the range size (step 1) and wait for "go" if it is above about 150 commits or 400 changed files.

## The marker: `.claude/fable-sweep.json`

```json
{
  "last_swept_commit": "<full sha on origin/main>",
  "swept_at": "YYYY-MM-DD",
  "report_issue": 123
}
```

A tracked file, not a git tag, because:

- it is committed and reviewed with the sweep's own branch, so the next sweep starts from what was merged;
- a tag only reaches other clones when pushed, and every push needs the owner's approval; a tag pushed by mistake into the `v*` namespace would start `release.yml`;
- it carries the report issue number, so the next sweep can link back.

If the file is missing, the range starts at the latest release tag: `git describe --tags --abbrev=0 --match 'v*' origin/main`.

## Steps

### 1. Range (`runner`)

Brief `runner` to run, in the main checkout, and return the output:

```bash
git fetch origin
cat .claude/fable-sweep.json 2>/dev/null || echo "no marker"
BASE=<last_swept_commit, or the latest v* tag if no marker>
git log --oneline "$BASE..origin/main" | wc -l
git diff --stat "$BASE..origin/main" | tail -1
git diff --name-only "$BASE..origin/main" | cut -d/ -f1-2 | sort | uniq -c | sort -rn | head -20
git rev-parse origin/main                                   # HEAD_SHA
git switch -c chore/fable-sweep-<date> origin/main          # after git status shows a clean tree
```

The agents review this checkout on that branch (never a worktree; CLAUDE.md → Working Rules). If the owner has uncommitted changes, ask before switching.

If the range is empty, report "nothing to sweep" and stop. Otherwise tell the owner the range (`BASE..HEAD_SHA`, commits, files, top areas) and apply the cost gate above.

### 2. Review (`code-reviewer-fable` and `security-auditor-fable`, in parallel)

The two are independent: launch them in one message. Brief each with:

- **Goal**: deep review of the commits in `BASE..HEAD_SHA` (exact shas), plus anything outside the range those changes depend on or put at risk; flag pre-existing problems found on the way, marked "outside range".
- **Where**: the main checkout on the sweep branch from step 1, at `HEAD_SHA` (read-only).
- **Known**: the open issues in their area, from `gh issue list -R Perseusoft/astral --state open --label "area: seguridad"` (security) or the full open list (code), so they do not re-report a tracked problem; they reference its number instead.
- **Report**: their agent file's report format, every finding with `path:line`, confirmed or suspected.

### 3. One report (orchestrator)

Merge the two reports into one, in English:

1. **Range**: `BASE..HEAD_SHA`, commit and file counts, what each agent covered and skipped.
2. **Do these first**: at most five items across both reports.
3. **Findings**, deduplicated (one entry when both agents report the same thing), ordered Critical / High / Medium / Low, each with `path:line`, impact, effort, confirmed or suspected, in range or outside range, and the existing issue number if one tracks it.
4. **Verdict on the owner's three security requirements**, from `security-auditor-fable`.
5. **Not covered**, including "not verified on Windows" (#34).

Check that every cited path exists (`scout`) before filing anything. Show the report to the owner.

### 4. Issues (`runner`, with the text written by the orchestrator)

Labels exist on `Perseusoft/astral`: `estado: propuesto`, and an area: `area: seguridad` (security findings), `area: release` (CI, release workflow, updater, versioning), `area: developer` (Developer mode, MCP, tests, engines). Other areas as fits: `area: plugins`, `area: streaming`.

- **One report issue**: title `Fable sweep YYYY-MM-DD (BASE_SHORT..HEAD_SHORT)`, body = the report, labels `estado: propuesto` plus every area it touches.
- **Critical and High findings**: if an open issue already tracks it, append a comment with the new evidence (`gh issue comment <n> -R Perseusoft/astral --body-file <file>`); otherwise create one issue per finding with `estado: propuesto` and its area, linking the report issue. Medium and Low stay in the report issue only.
- Bodies go through `--body-file`. Read each one once for anything secret-shaped before filing: quote locations, never values.

The repository is private, but issue text still never contains a secret.

### 5. Move the marker (`runner`)

On the sweep branch from step 1, write `.claude/fable-sweep.json` with `HEAD_SHA`, today's date and the report issue number, and commit locally: `chore(sweep): Fable sweep up to <HEAD_SHORT> (#<report issue>)`. Do not push; report the branch head. The marker counts once that commit is merged to `main`. If it is never merged, the next sweep re-covers the same range, which wastes tokens but loses nothing.

### 6. Report to the owner

The report issue URL, the issues created or commented on, the "Do these first" list, the branch head carrying the marker, and what was not covered.
