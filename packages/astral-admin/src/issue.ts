import type { ReportGroup } from "./api";

export const REPO = "Perseusoft/astral";
export const BODY_CAP = 6000;
const URL_CAP = 8000;

export function fingerprintMarker(fp: string): string {
  return `<!-- astral-report-fingerprint: ${fp} -->`;
}

function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 3))}...`;
}

/** Markdown body for an issue about one group. Never longer than BODY_CAP. */
export function issueBody(g: ReportGroup, cap = BODY_CAP): string {
  const lines = [
    fingerprintMarker(g.fingerprint),
    "",
    `Error report group from the Astral admin panel.`,
    "",
    `- Kind: ${g.kind}`,
    `- Reports: ${g.count} from ${g.installs} install(s)`,
    `- Fingerprint: \`${g.fingerprint}\``,
    `- Sample report id: \`${g.sample_id}\``,
    "",
    "Versions:",
    ...g.versions.map((v) => `- ${v.version}: ${v.count}`),
    "",
    "OS:",
    ...g.os.map((o) => `- ${o.os}: ${o.count}`),
  ];
  return clip(lines.join("\n"), cap);
}

export function issueTitle(g: ReportGroup): string {
  return clip(`[${g.kind}] ${g.title.replace(/\s+/g, " ").trim()}`, 120);
}

/** A prefilled "new issue" URL. Shrinks the body until the encoded URL is short enough. */
export function newIssueUrl(g: ReportGroup): string {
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
