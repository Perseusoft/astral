import type { ReportGroup } from "./api";

export const REPO = "Perseusoft/astral";
export const BODY_CAP = 6000;
const URL_CAP = 8000;

export function fingerprintMarker(fp: string): string {
  return `<!-- astral-report-fingerprint: ${fp} -->`;
}

/** Clips by code points, so a surrogate pair is never cut in half (encodeURIComponent throws on a lone one). */
function clip(s: string, max: number): string {
  const cps = Array.from(s);
  return cps.length <= max ? s : `${cps.slice(0, Math.max(0, max - 3)).join("")}...`;
}

// C0, DEL, C1, zero-width and bidi controls, BOM (newlines included: these are one-line fields).
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const ZWSP = "\u200B";

/**
 * Untrusted report text (title, kind, OS) as one safe line: no control or bidi
 * characters, no HTML (so no field can forge the fingerprint marker comment),
 * no code fences, and @mentions and #123 references defused. Same approach as
 * scripts/reports-to-issues.mjs, duplicated on purpose (no cross-package import).
 */
export function sanitizeLine(value: unknown, cap = 120): string {
  const s = (typeof value === "string" ? value : String(value ?? ""))
    .replace(CONTROL_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/`{3,}/g, "\u02BC\u02BC\u02BC")
    .replace(/~{3,}/g, "\u02BC\u02BC\u02BC")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203A")
    .replace(/@/g, `@${ZWSP}`)
    .replace(/#(?=\d)/g, `#${ZWSP}`)
    .replace(/\b(GH-)(?=\d)/gi, `$1${ZWSP}`);
  return clip(s, cap);
}

const VERSION_RE = /^[0-9A-Za-z.+-]{1,32}$/;
const safeVersion = (v: unknown): string => (typeof v === "string" && VERSION_RE.test(v) ? v : "(invalid)");
const FINGERPRINT_RE = /^[0-9A-Za-z_-]{1,64}$/;
const safeFingerprint = (v: unknown): string => (typeof v === "string" && FINGERPRINT_RE.test(v) ? v : "invalid");

/** Markdown body for an issue about one group. Never longer than BODY_CAP. */
export function issueBody(g: ReportGroup, cap = BODY_CAP): string {
  const lines = [
    fingerprintMarker(safeFingerprint(g.fingerprint)),
    "",
    `Error report group from the Astral admin panel.`,
    "",
    `- Kind: ${sanitizeLine(g.kind, 40)}`,
    `- Reports: ${g.count} from ${g.installs} install(s)`,
    `- Fingerprint: \`${safeFingerprint(g.fingerprint)}\``,
    `- Sample report id: \`${safeFingerprint(g.sample_id)}\``,
    "",
    "Versions:",
    ...g.versions.map((v) => `- ${safeVersion(v.version)}: ${Number(v.count) || 0}`),
    "",
    "OS:",
    ...g.os.map((o) => `- ${sanitizeLine(o.os, 40)}: ${Number(o.count) || 0}`),
  ];
  return clip(lines.join("\n"), cap);
}

export function issueTitle(g: ReportGroup): string {
  // Each part is sanitized once; sanitizing the joined string again would undo the defusing.
  return clip(`[${sanitizeLine(g.kind, 40)}] ${sanitizeLine(g.title, 120)}`, 120);
}

/** Used if building the prefilled URL ever throws: the plain new-issue page, no content. */
const FALLBACK_URL = `https://github.com/${REPO}/issues/new`;

/** A prefilled "new issue" URL. Shrinks the body until the encoded URL is short enough. */
export function newIssueUrl(g: ReportGroup): string {
  try {
    return buildIssueUrl(g);
  } catch {
    return FALLBACK_URL;
  }
}

function buildIssueUrl(g: ReportGroup): string {
  const build = (body: string) =>
    `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(issueTitle(g))}` +
    `&body=${encodeURIComponent(body)}&labels=${encodeURIComponent("origen: informe")}`;
  let cap = BODY_CAP;
  let url = build(issueBody(g, cap));
  while (url.length > URL_CAP && cap > 200) {
    cap = Math.floor(cap * 0.8);
    url = build(issueBody(g, cap));
  }
  return url;
}

/** GitHub issue search for a fingerprint (open or closed). */
export function searchIssuesUrl(fingerprint: string): string {
  return `https://github.com/${REPO}/issues?q=${encodeURIComponent(`is:issue "${fingerprint}"`)}`;
}
