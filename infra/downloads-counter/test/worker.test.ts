import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { classify } from "../src/classify";
import type { D1Like, D1Statement, Env } from "../src/env";

const HOSTS = ["https://downloads.astrallab.dev", "https://downloads.perseusoft.tech"] as const;
const BASE = `${HOSTS[0]}/astral-releases`;
const LEGACY_BASE = `${HOSTS[1]}/astral-releases`;
const TOKEN = "test-token-not-a-secret-0123456789abcdef";

/** In-memory D1 stand-in: understands the upsert and the three stats selects. */
function fakeDb(opts: { failRun?: boolean; failAll?: boolean } = {}) {
  const rows = new Map<string, { day: string; kind: string; platform: string; version: string; hits: number }>();
  const statements: string[] = [];
  const db: D1Like = {
    prepare(sql: string): D1Statement {
      statements.push(sql);
      let values: unknown[] = [];
      const st: D1Statement = {
        bind(...v: unknown[]) {
          values = v;
          return st;
        },
        async run() {
          if (opts.failRun) throw new Error("D1 down");
          const [day, kind, platform, version] = values as string[];
          const key = [day, kind, platform, version].join("|");
          const row = rows.get(key) ?? { day, kind, platform, version, hits: 0 };
          row.hits += 1;
          rows.set(key, row);
          return {};
        },
        async all<T>() {
          if (opts.failAll) throw new Error("D1 down");
          const group = /GROUP BY (\w+), kind/.exec(sql)![1] as "platform" | "version" | "day";
          const from = sql.includes("day >= ?") ? (values[0] as string) : null;
          const to = sql.includes("day <= ?") ? (values[values.length - 1] as string) : null;
          const sums = new Map<string, Record<string, unknown>>();
          for (const r of rows.values()) {
            if ((from && r.day < from) || (to && r.day > to)) continue;
            const k = `${r[group]}|${r.kind}`;
            const cur = sums.get(k) ?? { [group]: r[group], kind: r.kind, hits: 0 };
            cur.hits = (cur.hits as number) + r.hits;
            sums.set(k, cur);
          }
          return { results: [...sums.values()] as T[] };
        },
      };
      return st;
    },
  };
  return { db, rows, statements };
}

function ctxCollector() {
  const pending: Promise<unknown>[] = [];
  return { ctx: { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => {} }, settle: () => Promise.all(pending) };
}

function mockOrigin(response: Response) {
  const fn = vi.fn(async (_req: Request) => response);
  vi.stubGlobal("fetch", fn);
  return fn;
}

async function call(
  url: string,
  init: RequestInit & { env?: Partial<Env> } = {},
  originResponse = new Response("bytes", { status: 200 }),
  db = fakeDb(),
) {
  const origin = mockOrigin(originResponse);
  const { env: extra, ...rest } = init;
  const request = new Request(url, rest);
  const { ctx, settle } = ctxCollector();
  const res = await worker.fetch(request, { DB: db.db, ...extra }, ctx);
  await settle();
  return { res, origin, request, db };
}

afterEach(() => vi.unstubAllGlobals());

describe("pass-through", () => {
  it("returns the origin response object itself, untouched, for 200", async () => {
    const origin = new Response("installer", { status: 200, headers: { etag: '"abc"', "access-control-allow-origin": "*" } });
    const { res, origin: fetchMock, request } = await call(`${BASE}/v0.2.10/Astral_v0.2.10_linux.deb`, {}, origin);
    expect(res).toBe(origin);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(request);
    expect(await res.text()).toBe("installer");
  });

  for (const status of [206, 304, 404, 500]) {
    it(`passes ${status} through unchanged`, async () => {
      const origin = new Response(status === 304 ? null : "x", { status, headers: { "content-range": "bytes 0-0/10" } });
      const { res } = await call(`${BASE}/v0.2.10/Astral_v0.2.10_linux.deb`, { headers: { range: "bytes=0-0" } }, origin);
      expect(res).toBe(origin);
    });
  }

  it("passes HEAD through", async () => {
    const origin = new Response(null, { status: 200, headers: { "content-length": "5" } });
    const { res } = await call(`${BASE}/v0.2.10/Astral_v0.2.10_linux.deb`, { method: "HEAD" }, origin);
    expect(res).toBe(origin);
  });
});

describe("counting rules", () => {
  const deb = `${BASE}/v0.2.10/Astral_v0.2.10_linux.deb`;

  it("counts a GET 200 and increments on repeat (upsert)", async () => {
    const db = fakeDb();
    await call(deb, {}, new Response("a"), db);
    await call(deb, {}, new Response("a"), db);
    const rows = [...db.rows.values()];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "download", platform: "linux-deb", version: "v0.2.10", hits: 2 });
    expect(db.statements[0]).toContain("ON CONFLICT");
  });

  it("counts a 206 only for an open-ended or large first range, never later chunks or probes", async () => {
    const db = fakeDb();
    const r206 = () => new Response("a", { status: 206 });
    await call(deb, { headers: { range: "bytes=0-" } }, r206(), db); // counted
    await call(deb, { headers: { range: "bytes=0-1048575" } }, r206(), db); // counted (1 MiB)
    await call(deb, { headers: { range: "bytes=0-99" } }, r206(), db); // probe
    await call(deb, { headers: { range: "bytes=0-1023" } }, r206(), db); // probe
    await call(deb, { headers: { range: "bytes=1024-" } }, r206(), db); // later chunk
    await call(deb, { headers: { range: "bytes=-500" } }, r206(), db); // suffix
    expect([...db.rows.values()].map((r) => r.hits)).toEqual([2]);
  });

  it("ignores HEAD, 304, 404 and 500", async () => {
    const db = fakeDb();
    await call(deb, { method: "HEAD" }, new Response(null, { status: 200 }), db);
    await call(deb, {}, new Response(null, { status: 304 }), db);
    await call(deb, {}, new Response("x", { status: 404 }), db);
    await call(deb, {}, new Response("x", { status: 500 }), db);
    expect(db.rows.size).toBe(0);
  });

  it("stores only day, kind, platform, version: no IP, no user agent", async () => {
    const db = fakeDb();
    await call(deb, { headers: { "user-agent": "Mozilla/5.0 secret-ua", "cf-connecting-ip": "203.0.113.9" } }, new Response("a"), db);
    const stored = JSON.stringify([...db.rows.values()]);
    expect(stored).not.toContain("Mozilla");
    expect(stored).not.toContain("203.0.113.9");
    expect(Object.keys([...db.rows.values()][0]).sort()).toEqual(["day", "hits", "kind", "platform", "version"]);
  });
});

describe("classification", () => {
  const ok = new Response("a", { status: 200 });
  const table: [string, Record<string, string>, unknown][] = [
    [`${BASE}/v0.2.10/Astral_v0.2.10_aarch64.dmg`, {}, { kind: "download", platform: "macos-arm64", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_aarch64.dmg?src=web`, {}, { kind: "download", platform: "macos-arm64", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_x86_64.dmg?src=web`, {}, { kind: "download", platform: "macos-x64", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_aarch64.app.tar.gz?src=update`, {}, { kind: "update", platform: "macos-arm64", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_x86_64.app.tar.gz?src=update`, {}, { kind: "update", platform: "macos-x64", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_windows.msi`, {}, { kind: "download", platform: "windows-msi", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_windows-setup.exe?src=update`, {}, { kind: "update", platform: "windows-nsis", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_linux.AppImage?src=update`, {}, { kind: "update", platform: "linux-appimage", version: "v0.2.10" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_linux.deb?src=web`, {}, { kind: "download", platform: "linux-deb", version: "v0.2.10" }],
    [`${BASE}/v0%2E2%2E10/Astral_v0.2.10_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "v0.2.10" }],
    [`${BASE}/v%30.2.10/Astral_v0.2.10_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "v0.2.10" }],
    [`${BASE}/v0.2.10-rc.1/Astral_v0.2.10-rc.1_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "v0.2.10-rc.1" }],
    [`${BASE}/v0.2.10%0Ax/Astral_v0.2.10_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "other" }],
    [`${BASE}/v0.2.10-${"a".repeat(21)}/Astral_x_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "other" }],
    [`${BASE}/%ZZ/Astral_x_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "other" }],
    [`${BASE}/anything/Astral_x_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "other" }],
    [`${BASE}/v0.2.10/notes.txt`, {}, { kind: "download", platform: "unknown", version: "v0.2.10" }],
    [`${BASE}/latest.json`, { "user-agent": "tauri-plugin-updater/2.14.1" }, { kind: "check", platform: "-", version: "-" }],
    [`${BASE}/latest.json`, { "user-agent": "Mozilla/5.0 (Macintosh)" }, { kind: "manifest", platform: "-", version: "-" }],
    [`${BASE}/latest.json`, {}, { kind: "manifest", platform: "-", version: "-" }],
    [`${BASE}/v0.2.10/Astral_v0.2.10_linux.deb.sig`, {}, null],
    [`${BASE}/something-else`, {}, null],
    [`${LEGACY_BASE}/v0.2.10/Astral_v0.2.10_linux.deb`, {}, { kind: "download", platform: "linux-deb", version: "v0.2.10" }],
    [`${LEGACY_BASE}/latest.json`, { "user-agent": "tauri-plugin-updater/2.14.1" }, { kind: "check", platform: "-", version: "-" }],
    [`${HOSTS[0]}/astral-test/latest.json`, {}, null],
  ];
  for (const [url, headers, expected] of table) {
    it(`${url.replace("https://", "")} ${JSON.stringify(headers)}`, () => {
      expect(classify(new Request(url, { headers }), ok)).toEqual(expected);
    });
  }
});

describe("fail open", () => {
  it("asks Cloudflare to pass the request through if the script throws", async () => {
    const passThrough = vi.fn();
    mockOrigin(new Response("a"));
    await worker.fetch(new Request(`${BASE}/latest.json`), { DB: fakeDb().db }, { waitUntil() {}, passThroughOnException: passThrough });
    expect(passThrough).toHaveBeenCalledTimes(1);
  });

  it("returns the response and does not throw when D1 rejects", async () => {
    const origin = new Response("a");
    const { res } = await call(`${BASE}/v0.2.10/Astral_v0.2.10_linux.deb`, {}, origin, fakeDb({ failRun: true }));
    expect(res).toBe(origin);
  });

  it("returns the response when the binding is missing", async () => {
    const origin = new Response("a");
    const { res } = await call(`${BASE}/v0.2.10/Astral_v0.2.10_linux.deb`, { env: { DB: undefined as never } }, origin);
    expect(res).toBe(origin);
  });
});

describe("GET /_stats", () => {
  const stats = `${BASE}/_stats`;
  const auth = { authorization: `Bearer ${TOKEN}` };

  async function seeded() {
    const db = fakeDb();
    db.rows.set("a", { day: "2026-11-01", kind: "download", platform: "linux-deb", version: "v0.2.9", hits: 3 });
    db.rows.set("b", { day: "2026-11-02", kind: "update", platform: "macos-arm64", version: "v0.2.10", hits: 5 });
    return db;
  }

  it("is disabled with 404 when no secret is configured, even with a token", async () => {
    const { res, origin } = await call(stats, { headers: auth }, undefined, await seeded());
    expect(res.status).toBe(404);
    expect(origin).not.toHaveBeenCalled();
  });

  it("treats a STATS_TOKEN shorter than 32 characters as unset", async () => {
    const short = "short-token";
    const { res } = await call(stats, { headers: { authorization: `Bearer ${short}` }, env: { STATS_TOKEN: short } }, undefined, await seeded());
    expect(res.status).toBe(404);
  });

  it("orders versions by semver, not text", async () => {
    const db = fakeDb();
    for (const v of ["v0.2.10", "v0.2.9", "v0.10.0", "other", "-", "v0.2.1"]) {
      db.rows.set(v, { day: "2026-11-01", kind: "download", platform: "linux-deb", version: v, hits: 1 });
    }
    const { res } = await call(stats, { headers: auth, env: { STATS_TOKEN: TOKEN } }, undefined, db);
    expect((await res.json()).by_version.map((r: { version: string }) => r.version)).toEqual([
      "v0.2.1", "v0.2.9", "v0.2.10", "v0.10.0", "-", "other",
    ]);
  });

  it("answers 401 without or with a wrong token", async () => {
    for (const headers of [{}, { authorization: "Bearer nope" }, { authorization: TOKEN }]) {
      const { res } = await call(stats, { headers, env: { STATS_TOKEN: TOKEN } }, undefined, await seeded());
      expect(res.status).toBe(401);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("answers 200 with totals by platform, version and day, never proxied or cached", async () => {
    const { res, origin } = await call(stats, { headers: auth, env: { STATS_TOKEN: TOKEN } }, undefined, await seeded());
    expect(res.status).toBe(200);
    expect(origin).not.toHaveBeenCalled();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const body = await res.json();
    expect(body.by_platform).toEqual(
      expect.arrayContaining([
        { platform: "linux-deb", kind: "download", hits: 3 },
        { platform: "macos-arm64", kind: "update", hits: 5 },
      ]),
    );
    expect(body.by_version).toHaveLength(2);
    expect(body.by_day).toHaveLength(2);
  });

  it("filters by from and to, and rejects malformed dates", async () => {
    const env = { STATS_TOKEN: TOKEN };
    const ok = await call(`${stats}?from=2026-11-02&to=2026-11-30`, { headers: auth, env }, undefined, await seeded());
    expect((await ok.res.json()).by_day).toEqual([{ day: "2026-11-02", kind: "update", hits: 5 }]);
    const bad = await call(`${stats}?from=yesterday`, { headers: auth, env }, undefined, await seeded());
    expect(bad.res.status).toBe(400);
  });

  it("is never shadowed: encoded and trailing-slash spellings are the stats path too", async () => {
    for (const host of HOSTS) {
      for (const path of ["/astral-releases/%5Fstats", "/astral-releases/_stats/", "/astral-releases/%5fstats"]) {
        const { res, origin } = await call(`${host}${path}`, {}, undefined, await seeded());
        expect(res.status).toBe(404);
        expect(origin).not.toHaveBeenCalled();
      }
    }
  });

  it("does not count itself", async () => {
    const db = await seeded();
    await call(stats, { headers: auth, env: { STATS_TOKEN: TOKEN } }, undefined, db);
    expect(db.statements.some((s) => s.includes("INSERT"))).toBe(false);
  });

  it("answers 500 without leaking when D1 fails", async () => {
    const { res } = await call(stats, { headers: auth, env: { STATS_TOKEN: TOKEN } }, undefined, fakeDb({ failAll: true }));
    expect(res.status).toBe(500);
  });
});

describe("both download hosts (#154)", () => {
  for (const host of HOSTS) {
    it(`${host}: counts a download and passes the origin response through`, async () => {
      const origin = new Response("installer");
      const db = fakeDb();
      const { res } = await call(`${host}/astral-releases/v0.2.10/Astral_v0.2.10_linux.deb`, {}, origin, db);
      expect(res).toBe(origin);
      expect([...db.rows.values()]).toEqual([
        { day: expect.any(String), kind: "download", platform: "linux-deb", version: "v0.2.10", hits: 1 },
      ]);
    });

    it(`${host}: counts an updater check`, async () => {
      const db = fakeDb();
      await call(`${host}/astral-releases/latest.json`, { headers: { "user-agent": "tauri-plugin-updater/2.14.1" } }, undefined, db);
      expect([...db.rows.values()].map((r) => r.kind)).toEqual(["check"]);
    });

    it(`${host}: answers /_stats itself, with the token`, async () => {
      const { res, origin } = await call(`${host}/astral-releases/_stats`, { headers: { authorization: `Bearer ${TOKEN}` }, env: { STATS_TOKEN: TOKEN } });
      expect(res.status).toBe(200);
      expect(origin).not.toHaveBeenCalled();
    });
  }

  it("does not answer /_stats on a host that is not a downloads host", async () => {
    const origin = new Response("elsewhere", { status: 404 });
    vi.stubGlobal("fetch", vi.fn(async () => origin));
    const res = await worker.fetch(
      new Request("https://example.com/astral-releases/_stats", { headers: { authorization: `Bearer ${TOKEN}` } }),
      { DB: fakeDb().db, STATS_TOKEN: TOKEN },
      { waitUntil() {}, passThroughOnException() {} },
    );
    expect(res).toBe(origin);
  });
});

describe("hosts other than the downloads hosts (#176)", () => {
  it("passes an /api path on any other host to the origin: the Worker serves no API", async () => {
    const { res, origin } = await call("https://other.example.test/api/stats", {}, new Response("origin", { status: 200 }));
    expect(await res.text()).toBe("origin");
    expect(origin).toHaveBeenCalledOnce();
  });
});
