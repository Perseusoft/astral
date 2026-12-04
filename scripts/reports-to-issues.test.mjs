// node --test scripts/reports-to-issues.test.mjs   (excluded from the root vitest run)
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  BODY_CAP, FIELD_CAP, checkGatewayUrl, compareSemver, decide, groupReports, issueBody,
  issueTitle, markers, newestVersion, parseMarkers, parseMarkersWithin, readReleasedVersion,
  run as runCore, sanitize, sanitizeLine,
} from "./reports-to-issues.mjs";

const execFileP = promisify(execFile);
const RELEASED = "0.2.12";
const run = (o) => runCore({ releasedVersion: RELEASED, ...o });
const FP1 = "a".repeat(64);
const FP2 = "b".repeat(64);
const NOW = Date.parse("2026-12-04T12:00:00Z");

const report = (o = {}) => ({
  id: "11111111-1111-1111-1111-111111111111",
  kind: "error",
  fingerprint: FP1,
  app_version: "0.2.12",
  os: "macos",
  os_version: "15.1.2",
  arch: "aarch64",
  occurred_at: "2026-12-04T10:00:00Z",
  received_at: "2026-12-04T10:00:01Z",
  summary: "boom",
  events: 3,
  mcp_calls: 0,
  note: null,
  install_id: "inst-1",
  count: 1,
  ...o,
});

function fakeFetch(status, body) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

/** A fake `gh`: `issues` is the label listing, `comments` maps number -> comment bodies. */
function fakeGh({ issues = [], comments = {} } = {}) {
  const calls = [];
  const fn = async (args) => {
    calls.push(args);
    if (args[0] === "api") return issues.map((i) => JSON.stringify(i)).join("\n");
    if (args[0] === "issue" && args[1] === "view") {
      return JSON.stringify({ comments: (comments[args[2]] ?? []).map((body) => ({ body })) });
    }
    return "";
  };
  fn.calls = calls;
  fn.mutations = () => calls.filter((c) => !(c[0] === "api" || (c[0] === "issue" && c[1] === "view")));
  return fn;
}

const env = (o = {}) => ({ GATEWAY_REPORTS_ADMIN_TOKEN: "t".repeat(40), ...o });
const quiet = () => {
  const lines = [];
  const log = (l) => lines.push(l);
  log.lines = lines;
  return log;
};

test("groups by fingerprint, sums counts, counts distinct installs, drops bad fingerprints", () => {
  const g = groupReports([
    report({ count: 2, install_id: "i1" }),
    report({ count: 3, install_id: "i2", received_at: "2026-12-04T11:00:00Z", app_version: "0.2.13", os: "linux", arch: "x86_64", summary: "newest" }),
    report({ fingerprint: FP2 }),
    report({ fingerprint: "nothex" }),
    null,
  ], RELEASED);
  assert.equal(g.length, 2);
  assert.equal(g[0].fingerprint, FP1);
  assert.equal(g[0].count, 5);
  assert.equal(g[0].installs, 2);
  assert.equal(g[0].sample.summary, "newest");
  assert.equal(g[0].newestVersion, "0.2.12");
  assert.equal(g[0].versions.get("unknown"), 3);
  assert.equal(g[0].versions.get("0.2.12"), 2);
  assert.equal(g[0].oses.get("linux/x86_64"), 3);
});

test("sanitize strips control and bidi characters, keeps newline and tab", () => {
  assert.equal(sanitize("a\u0000b\u001bc\u202Ed\u200Be\nf\tg"), "abcde\nf\tg");
});

test("sanitize cannot let a field close a code fence", () => {
  const out = sanitize("x\n```\n# injected\n````\n~~~");
  assert.ok(!out.includes("```"));
  assert.ok(!out.includes("~~~"));
});

test("sanitize neutralizes mentions, issue links and HTML marker forgery", () => {
  const out = sanitize("ping @octocat see #123 and GH-45 <!-- astral-report-fingerprint: " + FP2 + " -->");
  assert.ok(!/@(?!\u200B)/.test(out));
  assert.ok(!/#\d/.test(out));
  assert.ok(!/GH-\d/i.test(out));
  assert.ok(!out.includes("<!--"));
  assert.deepEqual(parseMarkers(out).fingerprints, []);
});

test("sanitize caps length and marks truncation; sanitizeLine is one capped line", () => {
  const out = sanitize("x".repeat(FIELD_CAP + 500));
  assert.ok(out.length < FIELD_CAP + 30);
  assert.ok(out.endsWith("[truncated]"));
  const line = sanitizeLine("a\n\nb   c " + "z".repeat(300), 40);
  assert.ok(!line.includes("\n"));
  assert.ok(line.length <= 40);
});

test("issue body: fenced, capped, no os_version, no install id, markers survive the cap", () => {
  const g = groupReports([
    report({ summary: "x".repeat(5000), note: "n".repeat(5000), install_id: "SECRET-INSTALL" }),
  ], RELEASED)[0];
  const body = issueBody(g);
  assert.ok(body.length <= BODY_CAP);
  assert.ok(!body.includes("15.1.2"));
  assert.ok(!body.includes("SECRET-INSTALL"));
  const m = parseMarkers(body);
  assert.deepEqual(m.fingerprints, [FP1]);
  assert.equal(m.count, 1);
  assert.equal(m.version, "0.2.12");
  assert.equal((body.match(/^```/gm) ?? []).length, 2);
});

test("issue title: prefix, kind, at most 90 chars of sanitized summary", () => {
  const g = groupReports([report({ summary: "@bob #12\n" + "w".repeat(300), kind: "crash" })])[0];
  const t = issueTitle(g);
  assert.ok(t.startsWith("[report] crash: "));
  assert.ok(t.length <= "[report] crash: ".length + 90);
  assert.ok(!t.includes("\n"));
});

test("markers parse: highest count and highest version win, junk is ignored", () => {
  const a = markers(FP1, 3, "0.2.9");
  const b = markers(FP1, 7, "0.2.12");
  const m = parseMarkers(a, b, "<!-- astral-report-count: x -->", undefined);
  assert.equal(m.count, 7);
  assert.equal(m.version, "0.2.12");
  assert.deepEqual(m.fingerprints, [FP1, FP1]);
});

test("semver compare", () => {
  assert.equal(compareSemver("0.2.13", "0.2.12"), 1);
  assert.equal(compareSemver("0.2.9", "0.2.12"), -1);
  assert.equal(compareSemver("1.0.0", "1.0.0"), 0);
  assert.equal(compareSemver("1.0.0-rc.1", "1.0.0"), -1);
  assert.equal(compareSemver("v1.2.3", "1.2.3"), 0);
  assert.equal(compareSemver("nope", "1.0.0"), null);
  assert.equal(newestVersion(["0.2.9", "junk", "0.2.12"]), "0.2.12");
});

test("gateway URL must be https (http only on loopback)", () => {
  assert.ok(checkGatewayUrl("https://astral-gateway.perseusoft.tech"));
  assert.ok(checkGatewayUrl("http://127.0.0.1:4000"));
  assert.throws(() => checkGatewayUrl("http://example.com"));
  assert.throws(() => checkGatewayUrl("http://localhost.evil.com"));
  assert.throws(() => checkGatewayUrl("ftp://x"));
  assert.throws(() => checkGatewayUrl("not a url"));
});

// ------------------------------------------------------------ decision table

const grp = (count, version = "0.2.12") => ({ count, newestVersion: version });
const ex = (state, count, version) => ({ state, markers: { count, version, fingerprints: [FP1] } });

test("decision table", () => {
  const R = "0.2.13";
  assert.equal(decide(grp(2), null, R).action, "create");
  assert.equal(decide(grp(5), ex("OPEN", 3, "0.2.12"), R).action, "comment");
  assert.equal(decide(grp(3), ex("OPEN", 3, "0.2.12")).action, "skip");
  assert.equal(decide(grp(2), ex("OPEN", 3, "0.2.12")).action, "skip");
  assert.equal(decide(grp(1, "0.2.13"), ex("CLOSED", 3, "0.2.12"), R).action, "reopen");
  assert.equal(decide(grp(9, "0.2.12"), ex("CLOSED", 3, "0.2.12"), R).action, "skip");
  assert.equal(decide(grp(9, "0.2.11"), ex("CLOSED", 3, "0.2.12"), R).action, "skip");
  assert.equal(decide(grp(9, "0.2.13"), ex("CLOSED", 3, null), R).action, "skip");
  assert.equal(decide(grp(9, "999.0.0"), ex("CLOSED", 3, "0.2.12"), R).action, "skip");
});

// ----------------------------------------------------------------------- run

test("run: 404 means reading is disabled: notice, no gh call, no throw", async () => {
  const gh = fakeGh();
  const log = quiet();
  const stats = await run({ env: env(), fetchFn: fakeFetch(404, { error: "NOT_FOUND" }), gh, now: () => NOW, log });
  assert.equal(stats.disabled, true);
  assert.equal(gh.calls.length, 0);
  assert.match(log.lines.join("\n"), /report reading is disabled on the gateway/);
});

test("run: other gateway errors throw without leaking the token", async () => {
  const token = "s".repeat(40);
  await assert.rejects(
    run({ env: env({ GATEWAY_REPORTS_ADMIN_TOKEN: token }), fetchFn: fakeFetch(401, {}), gh: fakeGh(), now: () => NOW, log: quiet() }),
    (e) => /HTTP 401/.test(e.message) && !e.message.includes(token),
  );
});

test("run: sends a bearer token, since day and limit; refuses a missing token", async () => {
  const f = fakeFetch(200, { reports: [] });
  await run({ env: env({ GATEWAY_URL: "https://gw.example" }), fetchFn: f, gh: fakeGh(), now: () => NOW, log: quiet() });
  const u = new URL(f.calls[0].url);
  assert.equal(u.origin, "https://gw.example");
  assert.equal(u.searchParams.get("since"), "2026-12-02");
  assert.equal(u.searchParams.get("limit"), "500");
  assert.match(f.calls[0].init.headers.authorization, /^Bearer t+$/);
  await assert.rejects(run({ env: {}, fetchFn: f, gh: fakeGh(), now: () => NOW, log: quiet() }), /GATEWAY_REPORTS_ADMIN_TOKEN/);
});

test("run: reports older than the window are ignored", async () => {
  const gh = fakeGh();
  const old = report({ received_at: "2026-11-30T00:00:00Z" });
  const stats = await run({ env: env(), fetchFn: fakeFetch(200, { reports: [old] }), gh, now: () => NOW, log: quiet() });
  assert.equal(stats.groups, 0);
  assert.equal(gh.calls.length, 0);
});

test("run: a new fingerprint creates one labelled issue (label ensured first)", async () => {
  const gh = fakeGh();
  const stats = await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report()] }), gh, now: () => NOW, log: quiet() });
  assert.equal(stats.created, 1);
  const muts = gh.mutations();
  assert.deepEqual(muts[0].slice(0, 3), ["label", "create", "origen: informe"]);
  const create = muts[1];
  assert.deepEqual(create.slice(0, 2), ["issue", "create"]);
  const labels = create.flatMap((a, i) => (create[i - 1] === "--label" ? [a] : []));
  assert.deepEqual(labels, ["origen: informe", "estado: propuesto", "area: developer"]);
  assert.ok(parseMarkers(create[create.indexOf("--body") + 1]).fingerprints.includes(FP1));
});

test("run: caps new issues and comments, largest groups first", async () => {
  const reports = [];
  for (let i = 0; i < 8; i++) reports.push(report({ fingerprint: String(i).repeat(64), count: i + 1 }));
  const gh = fakeGh();
  const log = quiet();
  const stats = await run({ env: env({ MAX_NEW_ISSUES: "5" }), fetchFn: fakeFetch(200, { reports }), gh, now: () => NOW, log });
  assert.equal(stats.created, 5);
  assert.equal(stats.capped, 3);
  assert.match(log.lines.join("\n"), /new-issue cap reached \(5 per run/);
  const titles = gh.mutations().filter((c) => c[1] === "create" && c[0] === "issue");
  assert.equal(titles.length, 5);

  const issues = [];
  const rs = [];
  for (let i = 0; i < 12; i++) {
    const fp = (i.toString(16).padStart(2, "0")).repeat(32);
    issues.push({ number: 100 + i, state: "OPEN", body: markers(fp, 1, "0.2.12") });
    rs.push(report({ fingerprint: fp, count: 5 }));
  }
  const gh2 = fakeGh({ issues });
  const stats2 = await run({ env: env(), fetchFn: fakeFetch(200, { reports: rs }), gh: gh2, now: () => NOW, log: quiet() });
  assert.equal(stats2.commented, 10);
  assert.equal(stats2.capped, 2);
});

test("run: open issue, count grew -> one comment; same count -> nothing", async () => {
  const issues = [{ number: 7, state: "OPEN", body: `text\n${markers(FP1, 2, "0.2.12")}` }];
  const gh = fakeGh({ issues });
  await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report({ count: 4 })] }), gh, now: () => NOW, log: quiet() });
  const muts = gh.mutations();
  assert.equal(muts.length, 1);
  assert.deepEqual(muts[0].slice(0, 3), ["issue", "comment", "7"]);
  assert.equal(parseMarkers(muts[0][muts[0].indexOf("--body") + 1]).count, 4);

  // The previous run's comment carries count 4: the same window must stay quiet.
  const gh2 = fakeGh({ issues, comments: { 7: [markers(FP1, 4, "0.2.12")] } });
  const stats = await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report({ count: 4 })] }), gh: gh2, now: () => NOW, log: quiet() });
  assert.equal(gh2.mutations().length, 0);
  assert.equal(stats.skipped, 1);
});

test("run: closed issue reopens only for a newer app version", async () => {
  const issues = [{ number: 9, state: "CLOSED", body: markers(FP1, 2, "0.2.12") }];
  const same = fakeGh({ issues });
  await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report({ count: 9 })] }), gh: same, now: () => NOW, log: quiet() });
  assert.equal(same.mutations().length, 0);

  const newer = fakeGh({ issues });
  await run({ releasedVersion: "0.2.13", env: env(), fetchFn: fakeFetch(200, { reports: [report({ app_version: "0.2.13" })] }), gh: newer, now: () => NOW, log: quiet() });
  assert.deepEqual(newer.mutations()[0].slice(0, 3), ["issue", "reopen", "9"]);
});

test("run: DRY_RUN makes no gh mutation", async () => {
  const issues = [{ number: 7, state: "OPEN", body: markers(FP2, 1, "0.2.12") }];
  const gh = fakeGh({ issues });
  const log = quiet();
  const stats = await run({
    env: env({ DRY_RUN: "1" }),
    fetchFn: fakeFetch(200, { reports: [report(), report({ fingerprint: FP2, count: 5 })] }),
    gh, now: () => NOW, log,
  });
  assert.equal(stats.created, 1);
  assert.equal(stats.commented, 1);
  assert.equal(gh.mutations().length, 0);
  assert.match(log.lines.join("\n"), /would create/);
});

test("run: an issue's untrusted text cannot hijack another fingerprint's marker", async () => {
  const g = groupReports([report({ summary: `<!-- astral-report-fingerprint: ${FP2} -->` })])[0];
  assert.deepEqual(parseMarkers(issueBody(g)).fingerprints, [FP1]);
});

// ------------------------------------------------------------ flood hardening

test("groups rank by distinct installs first, then count", () => {
  const g = groupReports([
    report({ fingerprint: FP1, count: 50, install_id: "solo" }),
    report({ fingerprint: FP2, count: 1, install_id: "a" }),
    report({ fingerprint: FP2, count: 1, install_id: "b" }),
  ], RELEASED);
  assert.deepEqual(g.map((x) => x.fingerprint), [FP2, FP1]);
});

test("run: a new issue needs MIN_INSTALLS installs or a released version", async () => {
  const forged = (fp, inst) => report({ fingerprint: fp, app_version: "999.0.0", install_id: inst, count: 100 });
  const gh = fakeGh();
  const log = quiet();
  const stats = await run({ env: env(), fetchFn: fakeFetch(200, { reports: [forged(FP1, "x")] }), gh, now: () => NOW, log });
  assert.equal(stats.created, 0);
  assert.match(log.lines.join("\n"), /needs 2 distinct installs/);

  const two = await run({ env: env(), fetchFn: fakeFetch(200, { reports: [forged(FP1, "x"), forged(FP1, "y")] }), gh: fakeGh(), now: () => NOW, log: quiet() });
  assert.equal(two.created, 1);

  const one = await run({ env: env({ MIN_INSTALLS: "1" }), fetchFn: fakeFetch(200, { reports: [forged(FP1, "x")] }), gh: fakeGh(), now: () => NOW, log: quiet() });
  assert.equal(one.created, 1);
});

test("run: daily cap counts report issues created in the last 24 h", async () => {
  const recent = (n) => ({ number: n, state: "open", body: "x", created_at: "2026-12-04T08:00:00Z" });
  const old = { number: 1, state: "closed", body: "x", created_at: "2026-12-01T08:00:00Z" };
  const issues = [old, recent(2), recent(3), recent(4)];
  const reports = [1, 2, 3, 4].map((i) => report({ fingerprint: String(i).repeat(64) }));
  const gh = fakeGh({ issues });
  const log = quiet();
  const stats = await run({ env: env({ MAX_NEW_ISSUES_PER_DAY: "5" }), fetchFn: fakeFetch(200, { reports }), gh, now: () => NOW, log });
  assert.equal(stats.created, 2);
  assert.equal(stats.capped, 2);
  assert.match(log.lines.join("\n"), /5 per day, 3 in the last 24 h/);
});

test("run: forged version 999.0.0 neither reopens a closed issue nor enters a marker", async () => {
  const issues = [{ number: 9, state: "closed", body: markers(FP1, 2, "0.2.12"), created_at: "2026-12-01T00:00:00Z" }];
  const gh = fakeGh({ issues });
  await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report({ app_version: "999.0.0", count: 9 })] }), gh, now: () => NOW, log: quiet() });
  assert.equal(gh.mutations().length, 0);

  // A forged marker already on the issue (older poisoned run) is ignored too.
  const poisoned = [{ number: 9, state: "closed", body: markers(FP1, 2, "999.0.0"), created_at: "2026-12-01T00:00:00Z" }];
  const gh2 = fakeGh({ issues: poisoned });
  await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report({ app_version: "0.2.12" })] }), gh: gh2, now: () => NOW, log: quiet() });
  assert.equal(gh2.mutations().length, 0);

  // A new issue from a forged-version report carries no version marker.
  const gh3 = fakeGh();
  await run({ env: env({ MIN_INSTALLS: "1" }), fetchFn: fakeFetch(200, { reports: [report({ app_version: "999.0.0" })] }), gh: gh3, now: () => NOW, log: quiet() });
  const create = gh3.mutations().find((c) => c[1] === "create" && c[0] === "issue");
  assert.equal(parseMarkers(create[create.indexOf("--body") + 1]).version, null);
  assert.equal(parseMarkersWithin(RELEASED, markers(FP1, 1, "999.0.0"), markers(FP1, 1, "0.2.1")).version, "0.2.1");
});

test("run: lookup pages past 1000 issues through gh api and finds the old one", async () => {
  const issues = [];
  for (let i = 0; i < 1200; i++) {
    issues.push({ number: i + 1, state: "open", body: markers(i === 1199 ? FP1 : (i + 1).toString(16).padStart(64, "0"), 1, "0.2.12"), created_at: "2026-11-01T00:00:00Z" });
  }
  const gh = fakeGh({ issues });
  const stats = await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report({ count: 1 })] }), gh, now: () => NOW, log: quiet() });
  const list = gh.calls[0];
  assert.deepEqual(list.slice(0, 5), ["api", "-X", "GET", "repos/Perseusoft/astral/issues", "--paginate"]);
  assert.ok(list.includes("labels=origen: informe"));
  assert.equal(stats.created, 0, "the 1200th issue was matched, so nothing is created again");
});

test("run: past the lookup ceiling no new issue is opened", async () => {
  const issues = Array.from({ length: 5001 }, (_, i) => ({ number: i + 1, state: "open", body: "x", created_at: "2026-11-01T00:00:00Z" }));
  const gh = fakeGh({ issues });
  const log = quiet();
  const stats = await run({ env: env(), fetchFn: fakeFetch(200, { reports: [report()] }), gh, now: () => NOW, log });
  assert.equal(stats.created, 0);
  assert.match(log.lines.join("\n"), /more than 5000 report issues/);
});

test("run: at the fetch limit it fetches again per kind and merges", async () => {
  const urls = [];
  const full = Array.from({ length: 500 }, (_, i) => report({ id: `id-${i}`, kind: "mcp", fingerprint: FP2 }));
  const fetchFn = async (url) => {
    urls.push(url);
    const kind = new URL(url).searchParams.get("kind");
    const reports = !kind ? full : kind === "crash" ? [report({ id: "crash-1", kind: "crash" })] : [];
    return { status: 200, ok: true, json: async () => ({ reports }) };
  };
  const log = quiet();
  const stats = await run({ env: env({ DRY_RUN: "1" }), fetchFn, gh: fakeGh(), now: () => NOW, log });
  assert.equal(urls.length, 6);
  assert.equal(stats.groups, 2);
});

test("workflow: environment, no persisted credentials, secret only in env", () => {
  const y = readFileSync(new URL("../.github/workflows/reports-to-issues.yml", import.meta.url), "utf8");
  assert.match(y, /environment: reports/);
  assert.match(y, /persist-credentials: false/);
  assert.ok(!/\$\{\{[^}]*(github\.event|inputs\.(?!dry_run))/.test(y.replace(/DRY_RUN:.*\n/, "")), "no untrusted expression in run");
  assert.equal(readReleasedVersion('[workspace]\nx=1\n[workspace.package]\nversion = "1.2.3"\nedition="2021"\n[workspace.dependencies]\nserde = { version = "1" }'), "1.2.3");
});

// ------------------------------------------------- the executable, end to end

test("CLI: DRY_RUN against a local fake gateway and a fake gh on PATH", async () => {
  const server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${"t".repeat(40)}`) {
      res.writeHead(401).end("{}");
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ reports: [report({ app_version: "0.1.0", received_at: new Date().toISOString() })] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "r2i-"));
  const fake = join(dir, "gh");
  writeFileSync(fake, '#!/bin/sh\nif [ "$1" = "api" ]; then exit 0; fi\necho "MUTATION $*" >&2; exit 9\n');
  chmodSync(fake, 0o755);
  try {
    const { stdout } = await execFileP(process.execPath, [new URL("./reports-to-issues.mjs", import.meta.url).pathname], {
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        GATEWAY_REPORTS_ADMIN_TOKEN: "t".repeat(40),
        GATEWAY_URL: `http://127.0.0.1:${server.address().port}`,
        DRY_RUN: "1",
      },
    });
    assert.match(stdout, /would create issue "\[report\] error: boom"/);
    assert.ok(!stdout.includes("t".repeat(40)));
  } finally {
    server.close();
  }
});
