import { describe, expect, it } from "vitest";
import type { ReportGroup } from "./api";
import { fixtureGroups } from "./fixtures";
import { BODY_CAP, fingerprintMarker, issueBody, issueTitle, newIssueUrl, sanitizeLine, searchIssuesUrl } from "./issue";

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
    expect(u.searchParams.get("title")).toBe("[crash] a & b #\u200B1 \u2039x\u203A");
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

describe("untrusted report text", () => {
  const MARKER = "<!-- astral-report-fingerprint: forged -->";

  it("defuses mentions, issue references, newlines, HTML and bidi/zero-width characters in the title", () => {
    const t = issueTitle({ ...group, title: `@x fixes #1\nGH-2 ${MARKER} \u202Eevil\u200B` });
    expect(t).not.toMatch(/[\n\r<>\u202E]/);
    expect(t).not.toContain("<!--");
    expect(t).toContain("@\u200Bx");
    expect(t).toContain("#\u200B1");
    expect(t).toContain("GH-\u200B2");
    expect(sanitizeLine("```code```")).not.toContain("```");
  });

  it("keeps only plain versions in the body and marks the rest invalid", () => {
    const body = issueBody({
      ...group,
      versions: [
        { version: "0.2.12", count: 3 },
        { version: "1.0\n- @x #1", count: 1 },
        { version: MARKER, count: 1 },
        { version: "a".repeat(33), count: 1 },
      ],
    });
    expect(body).toContain("- 0.2.12: 3");
    expect(body.match(/- \(invalid\): 1/g)).toHaveLength(3);
    expect(body).not.toContain("@x");
    expect(body.split(MARKER)).toHaveLength(1);
    expect(body.match(/astral-report-fingerprint/g)).toHaveLength(1);
  });

  it("defuses kind and OS in the body", () => {
    const body = issueBody({ ...group, kind: "crash\n@x", os: [{ os: "mac #5 <b>", count: 2 }] });
    expect(body).toContain("- Kind: crash @\u200Bx");
    expect(body).toContain("- mac #\u200B5 \u2039b\u203A: 2");
  });

  it("clips by code points: an emoji at the boundary never leaves a lone surrogate", () => {
    const title = "x".repeat(115) + "\u{1F600}".repeat(10);
    const t = issueTitle({ ...group, title, kind: "k" });
    expect(Array.from(t).length).toBeLessThanOrEqual(120);
    expect(() => encodeURIComponent(t)).not.toThrow();
    expect(() => new URL(newIssueUrl({ ...group, title }))).not.toThrow();
    for (let n = 100; n < 130; n++) {
      const u = newIssueUrl({ ...group, title: "y".repeat(n) + "\u{1F600}", kind: "k" });
      expect(u.startsWith("https://github.com/Perseusoft/astral/issues/new")).toBe(true);
    }
  });

  it("falls back to the plain new-issue URL if building throws", () => {
    const bad = { ...group, versions: null } as unknown as ReportGroup;
    expect(newIssueUrl(bad)).toBe("https://github.com/Perseusoft/astral/issues/new");
  });
});
