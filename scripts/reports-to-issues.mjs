#!/usr/bin/env node
// Turn new error-report fingerprints from the production gateway into GitHub
// issues (#176): one issue per fingerprint, deduplicated, capped.
//
//   GATEWAY_REPORTS_ADMIN_TOKEN=... node scripts/reports-to-issues.mjs
//
// Environment:
//   GATEWAY_REPORTS_ADMIN_TOKEN  operator token (required; never printed)
//   GATEWAY_URL                  default https://astral-gateway.perseusoft.tech (https only;
//                                http only for localhost / 127.0.0.1, like scripts/reports.sh)
//   GITHUB_REPOSITORY            default Perseusoft/astral
//   REPORTS_SINCE_HOURS          look-back window, default 48
//   MAX_NEW_ISSUES (5), MAX_COMMENTS (10)   per-run caps
//   MAX_NEW_ISSUES_PER_DAY (15)  new report issues in any 24 h, counted from GitHub
//   MIN_INSTALLS (2)             a NEW issue needs this many distinct installs, or
//                                one report from a released app_version (flood guard)
//   DRY_RUN=1                    print what would happen, make no gh mutation
//
// Plain Node 20, no dependencies. `gh` is called with argv arrays, never a shell.
// Every report field is untrusted text: it is sanitized before it reaches an issue.
// The core is pure and exported; main() only runs when the file is executed directly.

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export const LABEL_ORIGIN = "origen: informe";
export const DEFAULT_LABELS = [LABEL_ORIGIN, "estado: propuesto", "area: developer"];
export const FIELD_CAP = 2048;
export const BODY_CAP = 20000;
export const TITLE_CAP = 90;
export const FETCH_LIMIT = 500;
export const LOOKUP_CEILING = 5000;
const KINDS = ["crash", "abnormal_exit", "error", "mcp", "manual"];
const OSES = ["macos", "windows", "linux"];
const ARCHES = ["aarch64", "x86_64"];
const FINGERPRINT_RE = /^[0-9a-f]{64}$/;

// ---------------------------------------------------------------- sanitizing

// C0 (except \n and \t), DEL, C1, zero-width and bidi controls, BOM.
const CONTROL_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const ZWSP = "\u200B";

/**
 * Make untrusted text safe to put in an issue: strip control characters, cap
 * the length, defuse code fences, HTML (so no field can forge a marker comment),
 * @mentions and #123 / GH-123 auto-links.
 */
export function sanitize(value, cap = FIELD_CAP) {
  let s = typeof value === "string" ? value : value == null ? "" : String(value);
  s = s.replace(/\r\n?/g, "\n").replace(CONTROL_RE, "");
  let truncated = false;
  if (s.length > cap) {
    s = s.slice(0, cap);
    truncated = true;
  }
  s = s
    .replace(/`{3,}/g, "\u02BC\u02BC\u02BC")
    .replace(/~{3,}/g, "\u02BC\u02BC\u02BC")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203A")
    .replace(/@/g, `@${ZWSP}`)
    .replace(/#(?=\d)/g, `#${ZWSP}`)
    .replace(/\b(GH-)(?=\d)/gi, `$1${ZWSP}`);
  return truncated ? `${s}...[truncated]` : s;
}

/** One-line variant for titles and table cells. */
export function sanitizeLine(value, cap = TITLE_CAP) {
  const s = sanitize(value, cap * 2).replace(/\s+/g, " ").trim();
  return s.length > cap ? `${s.slice(0, cap - 3)}...` : s;
}

const pick = (v, allowed, fallback = "unknown") => (allowed.includes(v) ? v : fallback);
const safeVersion = (v) => (typeof v === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(v) ? v : "unknown");

/**
 * A report's app_version is attacker-chosen. It counts only when it is valid
 * semver and not newer than the latest released version (null = unknown, so
 * nothing counts). Anything else is "unknown".
 */
export function trustedVersion(v, released) {
  if (typeof v !== "string" || !/^[0-9A-Za-z.+-]{1,32}$/.test(v) || !parseSemver(v)) return "unknown";
  const c = compareSemver(v, released);
  return c === -1 || c === 0 ? v : "unknown";
}

/** Latest released version, read from the checked-out workspace `Cargo.toml`. */
export function readReleasedVersion(cargoTomlText) {
  const section = /\[workspace\.package\]([\s\S]*?)(?:\n\[|$)/.exec(cargoTomlText);
  const m = section && /^version\s*=\s*"([^"]+)"/m.exec(section[1]);
  return m && parseSemver(m[1]) ? m[1] : null;
}

// ------------------------------------------------------------------ versions

export function parseSemver(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v ?? ""));
  if (!m) return null;
  return { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? null };
}

/** -1, 0, 1; null when either side is not a semver. A pre-release sorts below its release. */
export function compareSemver(a, b) {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] < y.n[i] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}

export function newestVersion(versions) {
  let best = null;
  for (const v of versions) {
    if (!parseSemver(v)) continue;
    if (best === null || compareSemver(v, best) === 1) best = v;
  }
  return best;
}

// ------------------------------------------------------------------- markers

const FP_MARKER = /<!-- astral-report-fingerprint: ([0-9a-f]{64}) -->/g;
const COUNT_MARKER = /<!-- astral-report-count: (\d{1,9}) -->/g;
const VERSION_MARKER = /<!-- astral-report-version: ([0-9A-Za-z.+-]{1,32}) -->/g;

export const markers = (fp, count, version) =>
  [
    `<!-- astral-report-fingerprint: ${fp} -->`,
    `<!-- astral-report-count: ${count} -->`,
    version ? `<!-- astral-report-version: ${version} -->` : null,
  ]
    .filter(Boolean)
    .join("\n");

/** Reads the markers out of one or more texts (an issue body and its comments). */
export function parseMarkers(...texts) {
  return collectMarkers(texts, () => true);
}

/** Like parseMarkers, but ignores a version marker newer than `released` (or any, when unknown). */
export function parseMarkersWithin(released, ...texts) {
  return collectMarkers(texts, (v) => trustedVersion(v, released) !== "unknown");
}

function collectMarkers(texts, acceptVersion) {
  const out = { fingerprints: [], count: 0, version: null };
  for (const t of texts) {
    if (typeof t !== "string") continue;
    for (const m of t.matchAll(FP_MARKER)) out.fingerprints.push(m[1]);
    for (const m of t.matchAll(COUNT_MARKER)) out.count = Math.max(out.count, Number(m[1]));
    for (const m of t.matchAll(VERSION_MARKER)) {
      if (!acceptVersion(m[1])) continue;
      if (out.version === null || compareSemver(m[1], out.version) === 1) out.version = m[1];
    }
  }
  return out;
}

// ------------------------------------------------------------------ grouping

function tally(map, key, n) {
  map.set(key, (map.get(key) ?? 0) + n);
}

/**
 * Group the reports of the window by fingerprint. `count` sums the gateway's
 * per-record counters; `installs` counts distinct install ids (never printed).
 */
export function groupReports(reports, released = null) {
  const groups = new Map();
  for (const r of reports) {
    if (!r || typeof r.fingerprint !== "string" || !FINGERPRINT_RE.test(r.fingerprint)) continue;
    const n = Number.isInteger(r.count) && r.count > 0 ? r.count : 1;
    const ts = typeof r.received_at === "string" ? r.received_at : typeof r.occurred_at === "string" ? r.occurred_at : "";
    let g = groups.get(r.fingerprint);
    if (!g) {
      g = {
        fingerprint: r.fingerprint,
        kind: pick(r.kind, KINDS),
        count: 0,
        installs: new Set(),
        first: ts,
        last: ts,
        versions: new Map(),
        knownRelease: false,
        oses: new Map(),
        sample: r,
        sampleTs: ts,
      };
      groups.set(r.fingerprint, g);
    }
    g.count += n;
    if (typeof r.install_id === "string") g.installs.add(r.install_id);
    if (ts && (!g.first || ts < g.first)) g.first = ts;
    if (ts && ts > g.last) {
      g.last = ts;
      g.sample = r; // newest report is the sample
      g.sampleTs = ts;
    }
    const tv = trustedVersion(r.app_version, released);
    if (tv !== "unknown") g.knownRelease = true;
    tally(g.versions, tv, n);
    tally(g.oses, `${pick(r.os, OSES)}/${pick(r.arch, ARCHES)}`, n);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, installs: g.installs.size, newestVersion: newestVersion([...g.versions.keys()]) }))
    .sort((a, b) => b.installs - a.installs || b.count - a.count || (a.fingerprint < b.fingerprint ? -1 : 1));
}

// ----------------------------------------------------------------- rendering

const countsLine = (map) =>
  [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([k, v]) => `${sanitizeLine(k, 40)} (${v})`)
    .join(", ");

export function issueTitle(g) {
  const summary = typeof g.sample?.summary === "string" ? g.sample.summary : "";
  const t = sanitizeLine(summary, TITLE_CAP) || "(no summary)";
  return `[report] ${g.kind}: ${t}`;
}

export function labelsFor(_g) {
  // Everything lands in area: developer for now; a kind can map elsewhere later.
  return DEFAULT_LABELS;
}

function sampleBlock(r) {
  const lines = [
    `id: ${sanitizeLine(r.id, 64)}`,
    `kind: ${pick(r.kind, KINDS)}`,
    `app_version: ${safeVersion(r.app_version)}`,
    `os: ${pick(r.os, OSES)}  arch: ${pick(r.arch, ARCHES)}`,
    `occurred_at: ${sanitizeLine(r.occurred_at, 40)}`,
    `summary: ${sanitize(r.summary)}`,
  ];
  if (typeof r.note === "string" && r.note) lines.push(`note: ${sanitize(r.note)}`);
  if (Array.isArray(r.events)) {
    // The list route returns only the number of events; the full report has them.
    lines.push(`events: ${Number.isInteger(r.events) ? r.events : r.events.length}`);
  }
  if (Number.isInteger(r.mcp_calls)) lines.push(`mcp_calls: ${r.mcp_calls}`);
  return lines.join("\n");
}

function cap(s, max) {
  return s.length > max ? `${s.slice(0, Math.max(0, max - 20))}\n...[truncated]` : s;
}

export function issueBody(g) {
  const mk = markers(g.fingerprint, g.count, g.newestVersion);
  const content = [
    "Opened automatically from the error reports the gateway received (#176).",
    "",
    `- Kind: \`${g.kind}\``,
    `- Fingerprint: \`${g.fingerprint}\``,
    `- Reports in the window: ${g.count}`,
    `- Distinct installs: ${g.installs}`,
    `- First seen: ${sanitizeLine(g.first, 40)}`,
    `- Last seen: ${sanitizeLine(g.last, 40)}`,
    `- Versions: ${countsLine(g.versions)}`,
    `- OS / arch: ${countsLine(g.oses)}`,
    "",
    "Sample report (redacted by the gateway; untrusted text):",
    "",
    "```text",
    sampleBlock(g.sample),
    "```",
    "",
    "Read the full report with `scripts/reports.sh show <id>`.",
  ].join("\n");
  return `${cap(content, BODY_CAP - mk.length - 2)}\n\n${mk}\n`;
}

export function commentBody(g, previousCount) {
  const mk = markers(g.fingerprint, g.count, g.newestVersion);
  const content = [
    `More reports of this fingerprint: ${g.count} in the window (was ${previousCount}).`,
    "",
    `- Distinct installs: ${g.installs}`,
    `- Last seen: ${sanitizeLine(g.last, 40)}`,
    `- Versions: ${countsLine(g.versions)}`,
    `- OS / arch: ${countsLine(g.oses)}`,
  ].join("\n");
  return `${cap(content, BODY_CAP - mk.length - 2)}\n\n${mk}\n`;
}

// ------------------------------------------------------------------ decision

/**
 * Pure decision table.
 *   no issue                      -> create
 *   open,   count grew            -> comment
 *   open,   count same or lower   -> skip
 *   closed, newer app_version     -> reopen
 *   closed, otherwise             -> skip
 * `existing` is {state, markers} where markers come from parseMarkers over the
 * issue body and its comments (highest count, highest version seen so far).
 */
export function decide(group, existing, released) {
  if (!existing) return { action: "create" };
  const state = String(existing.state).toLowerCase();
  const m = existing.markers;
  if (state === "open") {
    return group.count > m.count
      ? { action: "comment", previousCount: m.count }
      : { action: "skip", reason: "no new reports since the last update" };
  }
  // Reopen only on a version that is released (not forged) and newer than the recorded one.
  const real = group.newestVersion && released && compareSemver(group.newestVersion, released) !== 1;
  if (m.version && real && compareSemver(group.newestVersion, m.version) === 1) {
    return { action: "reopen", previousCount: m.count };
  }
  return { action: "skip", reason: "closed and no newer app version" };
}

// -------------------------------------------------------------------- gateway

export function checkGatewayUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("GATEWAY_URL is not a valid URL");
  }
  const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  if (u.protocol !== "https:" && !local) {
    throw new Error("refusing GATEWAY_URL: use https (http only for localhost or 127.0.0.1)");
  }
  return u;
}

/** Returns {disabled: true} on 404, {reports} otherwise. The token never appears in an error. */
export async function fetchReports({ baseUrl, token, sinceDay, kind, limit = FETCH_LIMIT, fetchFn = fetch }) {
  const u = new URL("/v1/reports", baseUrl);
  u.searchParams.set("since", sinceDay);
  u.searchParams.set("limit", String(limit));
  if (kind) u.searchParams.set("kind", kind);
  const res = await fetchFn(u.toString(), {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 404) return { disabled: true, reports: [] };
  if (!res.ok) throw new Error(`gateway answered HTTP ${res.status} for GET /v1/reports`);
  const body = await res.json();
  if (!body || !Array.isArray(body.reports)) throw new Error("gateway answered an unexpected shape");
  return { disabled: false, reports: body.reports };
}

// ------------------------------------------------------------------------ run

const intEnv = (v, d) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isInteger(n) && n >= 0 ? n : d;
};

/**
 * @param {object} o
 * @param {Record<string,string|undefined>} o.env
 * @param {typeof fetch} [o.fetchFn]
 * @param {(args: string[]) => Promise<string>} o.gh  runs `gh` with an argv array, returns stdout
 * @param {() => number} [o.now]
 * @param {(line: string) => void} [o.log]
 */
export async function run({ env, fetchFn = fetch, gh, now = Date.now, log = console.log, releasedVersion = null }) {
  const token = (env.GATEWAY_REPORTS_ADMIN_TOKEN ?? "").trim();
  if (!token) throw new Error("set GATEWAY_REPORTS_ADMIN_TOKEN in the environment");
  const baseUrl = checkGatewayUrl(env.GATEWAY_URL || "https://astral-gateway.perseusoft.tech").toString();
  const repo = env.GITHUB_REPOSITORY || "Perseusoft/astral";
  const dry = env.DRY_RUN === "1" || env.DRY_RUN === "true";
  const sinceHours = intEnv(env.REPORTS_SINCE_HOURS, 48) || 48;
  const maxNew = intEnv(env.MAX_NEW_ISSUES, 5);
  const maxComments = intEnv(env.MAX_COMMENTS, 10);
  const maxPerDay = intEnv(env.MAX_NEW_ISSUES_PER_DAY, 15);
  const minInstalls = intEnv(env.MIN_INSTALLS, 2);
  const released = releasedVersion && parseSemver(releasedVersion) ? releasedVersion : null;
  if (!released) log("warning: latest released version unknown; no report version is trusted (no reopen)");

  const cutoff = now() - sinceHours * 3600_000;
  const sinceDay = new Date(cutoff).toISOString().slice(0, 10);
  const stats = { created: 0, commented: 0, reopened: 0, skipped: 0, capped: 0, disabled: false, groups: 0 };

  const got = await fetchReports({ baseUrl, token, sinceDay, fetchFn });
  if (got.disabled) {
    log("notice: report reading is disabled on the gateway (HTTP 404); nothing to do");
    stats.disabled = true;
    return stats;
  }
  if (got.reports.length >= FETCH_LIMIT) {
    // The API has no pagination: narrow the window per kind so one noisy kind cannot hide the rest.
    log(`warning: the gateway returned ${FETCH_LIMIT} reports (its maximum); fetching each kind separately`);
    const byId = new Map();
    for (const kind of KINDS) {
      const part = await fetchReports({ baseUrl, token, sinceDay, kind, fetchFn });
      if (part.reports.length >= FETCH_LIMIT) {
        log(`warning: kind ${kind} alone reached ${FETCH_LIMIT} reports; older ones in the window may be missing`);
      }
      for (const r of part.reports) byId.set(r?.id ?? Symbol(), r);
    }
    for (const r of got.reports) if (typeof r?.id === "string" && !byId.has(r.id)) byId.set(r.id, r);
    got.reports = [...byId.values()];
  }
  // `since` has day granularity; narrow it to the real window here.
  const inWindow = got.reports.filter((r) => {
    const t = Date.parse(r?.received_at ?? r?.occurred_at ?? "");
    return Number.isNaN(t) || t >= cutoff;
  });
  const groups = groupReports(inWindow, released);
  stats.groups = groups.length;
  log(`${inWindow.length} reports in the last ${sinceHours} h, ${groups.length} fingerprints${dry ? " (dry run)" : ""}`);
  if (groups.length === 0) return stats;

  // One listing of every report issue, matched by marker locally: deterministic
  // and free of search-index lag (a search could miss an issue made an hour ago).
  const listed = parseLines(await gh(listArgs(repo)));
  let lookupComplete = true;
  if (listed.length > LOOKUP_CEILING) {
    lookupComplete = false;
    log(`warning: more than ${LOOKUP_CEILING} report issues; opening no new issue this run`);
  }
  const dayAgo = now() - 24 * 3600_000;
  const createdLastDay = listed.filter((i) => Date.parse(i.created_at ?? "") >= dayAgo).length;
  const newBudget = lookupComplete ? Math.max(0, Math.min(maxNew, maxPerDay - createdLastDay)) : 0;
  const byFingerprint = new Map();
  for (const issue of listed) {
    for (const fp of new Set(parseMarkers(issue.body).fingerprints)) {
      if (!byFingerprint.has(fp)) byFingerprint.set(fp, issue);
    }
  }

  let labelReady = false;
  const ensureLabel = async () => {
    if (labelReady || dry) return;
    await gh(["label", "create", LABEL_ORIGIN, "--repo", repo, "--force", "--color", "5319e7", "--description", "Opened from error reports sent by installs"]);
    labelReady = true;
  };

  for (const g of groups) {
    const issue = byFingerprint.get(g.fingerprint);
    let existing = null;
    if (issue) {
      const view = JSON.parse((await gh(["issue", "view", String(issue.number), "--repo", repo, "--json", "comments"])) || "{}");
      const commentTexts = (view.comments ?? []).map((c) => c.body);
      existing = { state: issue.state, markers: parseMarkersWithin(released, issue.body, ...commentTexts) };
    }
    const d = decide(g, existing, released);
    const tag = `${g.kind} ${g.fingerprint.slice(0, 12)} x${g.count}`;

    if (d.action === "skip") {
      stats.skipped++;
      log(`skip ${tag}: ${d.reason}`);
      continue;
    }
    if (d.action === "create") {
      if (g.installs < minInstalls && !g.knownRelease) {
        stats.skipped++;
        log(`skip ${tag}: needs ${minInstalls} distinct installs or a released app version`);
        continue;
      }
      if (stats.created >= newBudget) {
        stats.capped++;
        log(`skip ${tag}: new-issue cap reached (${maxNew} per run, ${maxPerDay} per day, ${createdLastDay} in the last 24 h)`);
        continue;
      }
      const title = issueTitle(g);
      log(`${dry ? "would create" : "create"} issue "${title}" (${tag})`);
      if (!dry) {
        await ensureLabel();
        const args = ["issue", "create", "--repo", repo, "--title", title, "--body", issueBody(g)];
        for (const l of labelsFor(g)) args.push("--label", l);
        await gh(args);
      }
      stats.created++;
      continue;
    }
    // comment or reopen: both post one comment
    if (stats.commented + stats.reopened >= maxComments) {
      stats.capped++;
      log(`skip ${tag}: comment cap (${maxComments}) reached`);
      continue;
    }
    const body = commentBody(g, d.previousCount);
    if (d.action === "comment") {
      log(`${dry ? "would comment on" : "comment on"} #${issue.number} (${tag}, was ${d.previousCount})`);
      if (!dry) await gh(["issue", "comment", String(issue.number), "--repo", repo, "--body", body]);
      stats.commented++;
    } else {
      log(`${dry ? "would reopen" : "reopen"} #${issue.number} (${tag}, newer version ${g.newestVersion})`);
      if (!dry) await gh(["issue", "reopen", String(issue.number), "--repo", repo, "--comment", body]);
      stats.reopened++;
    }
  }
  log(`done: ${stats.created} created, ${stats.commented} commented, ${stats.reopened} reopened, ${stats.skipped} unchanged, ${stats.capped} held back by caps`);
  return stats;
}

// ----------------------------------------------------------------------- main

// Every report issue, paged by gh itself (no 1000 limit), one JSON object per line.
const LIST_JQ = ".[] | select(.pull_request | not) | {number, state, body, created_at}";
export const listArgs = (repo) => [
  "api", "-X", "GET", `repos/${repo}/issues`, "--paginate",
  "-f", `labels=${LABEL_ORIGIN}`, "-f", "state=all", "-f", "per_page=100", "--jq", LIST_JQ,
];
const parseLines = (out) =>
  String(out ?? "").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

async function realGh(args) {
  const { stdout } = await execFileP("gh", args, { maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let releasedVersion = null;
  try {
    releasedVersion = readReleasedVersion(readFileSync(new URL("../Cargo.toml", import.meta.url), "utf8"));
  } catch {
    // run() warns and trusts no report version.
  }
  run({ env: process.env, gh: realGh, releasedVersion }).catch((err) => {
    // Never print more than the message: no request headers, no token.
    console.error(`error: ${err instanceof Error ? err.message : "failed"}`);
    process.exit(1);
  });
}
