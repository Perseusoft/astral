import { describe, expect, it } from "vitest";
import type { ReportGroup } from "./api";
import { fixtureGroups } from "./fixtures";
import { BODY_CAP, fingerprintMarker, issueBody, newIssueUrl, searchIssuesUrl } from "./issue";

const group = fixtureGroups.groups[0];

describe("issue url", () => {
  it("carries the fingerprint marker, counts, versions and OS", () => {
    const body = issueBody(group);
    expect(body.startsWith(fingerprintMarker(group.fingerprint))).toBe(true);
    expect(body).toContain("14 from 6 install(s)");
    expect(body).toContain("0.2.12: 10");
    expect(body).toContain("macos: 9");
  });

  it("url-encodes title, body and the label", () => {
    const u = new URL(newIssueUrl({ ...group, title: "a & b #1 <x>" }));
    expect(u.origin + u.pathname).toBe("https://github.com/Perseusoft/astral/issues/new");
    expect(u.searchParams.get("title")).toBe("[crash] a & b #1 <x>");
    expect(u.searchParams.get("labels")).toBe("origen: informe");
    expect(u.searchParams.get("body")).toContain(fingerprintMarker(group.fingerprint));
    expect(newIssueUrl(group)).not.toMatch(/[ <>]/);
  });

  it("caps the body and keeps the marker", () => {
    const big: ReportGroup = { ...group, versions: Array.from({ length: 2000 }, (_, i) => ({ version: `v${i}`, count: i })) };
    expect(issueBody(big).length).toBeLessThanOrEqual(BODY_CAP);
    const url = newIssueUrl(big);
    expect(url.length).toBeLessThanOrEqual(8000);
    expect(new URL(url).searchParams.get("body")).toContain(fingerprintMarker(big.fingerprint));
  });

  it("searches issues by fingerprint", () => {
    const u = new URL(searchIssuesUrl("abc"));
    expect(u.pathname).toBe("/Perseusoft/astral/issues");
    expect(u.searchParams.get("q")).toBe('is:issue "abc"');
  });
});
