import type { D1Like } from "./env";

/** Where the stats live. Handled before the origin is ever asked, so no R2 object can shadow it. */
export const STATS_PATH = "/astral-releases/_stats";

/** A shorter STATS_TOKEN is treated as not configured: the endpoint stays off. */
export const MIN_TOKEN_LENGTH = 32;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const HEADERS = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
};

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

/** True when the path is the stats path, however it is spelled (%5F, trailing slash). */
export function isStatsPath(pathname: string): boolean {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    // keep the raw path
  }
  return p.replace(/\/+$/, "") === STATS_PATH;
}

/** Constant-time comparison: both sides hashed to a fixed length, then XOR-folded. */
export async function tokensMatch(given: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function semverKey(version: string): number[] | null {
  const m = /^v(\d+)\.(\d+)\.(\d+)/.exec(version);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Oldest to newest by semver (v0.2.9 before v0.2.10); "-" and "other" last. */
export function sortByVersion<T extends { version: string; kind: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const ka = semverKey(a.version);
    const kb = semverKey(b.version);
    if (ka && kb) {
      for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
      return a.version.localeCompare(b.version) || a.kind.localeCompare(b.kind);
    }
    if (ka) return -1;
    if (kb) return 1;
    return a.version.localeCompare(b.version) || a.kind.localeCompare(b.kind);
  });
}

function bearer(header: string | null): string {
  const m = /^Bearer\s+(.+)$/i.exec(header ?? "");
  return m ? m[1].trim() : "";
}

export async function handleStats(
  request: Request,
  db: D1Like,
  secret: string | undefined,
): Promise<Response> {
  if (!secret || secret.length < MIN_TOKEN_LENGTH) return json(404, { error: "not found" });
  if (request.method !== "GET") return json(405, { error: "method not allowed" });
  if (!(await tokensMatch(bearer(request.headers.get("authorization")), secret))) {
    return json(401, { error: "unauthorized" });
  }

  return statsResponse(request, db);
}

/** The stats JSON for `?from&to`. Callers must have authenticated the request already. */
export async function statsResponse(request: Request, db: D1Like): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const from = params.get("from");
  const to = params.get("to");
  if ((from !== null && !DAY.test(from)) || (to !== null && !DAY.test(to))) {
    return json(400, { error: "from and to must be YYYY-MM-DD" });
  }

  const where: string[] = [];
  const binds: string[] = [];
  if (from) {
    where.push("day >= ?");
    binds.push(from);
  }
  if (to) {
    where.push("day <= ?");
    binds.push(to);
  }
  const clause = where.length ? ` WHERE ${where.join(" AND ")}` : "";

  const run = async <T>(select: string, tail: string): Promise<T[]> =>
    (await db.prepare(`${select}${clause} ${tail}`).bind(...binds).all<T>()).results;

  try {
    const [byPlatform, byVersion, byDay] = await Promise.all([
      run<{ platform: string; kind: string; hits: number }>(
        "SELECT platform, kind, SUM(hits) AS hits FROM daily_counts",
        "GROUP BY platform, kind ORDER BY platform, kind",
      ),
      run<{ version: string; kind: string; hits: number }>(
        "SELECT version, kind, SUM(hits) AS hits FROM daily_counts",
        "GROUP BY version, kind",
      ),
      run<{ day: string; kind: string; hits: number }>(
        "SELECT day, kind, SUM(hits) AS hits FROM daily_counts",
        "GROUP BY day, kind ORDER BY day DESC, kind",
      ),
    ]);
    return json(200, { from, to, by_platform: byPlatform, by_version: sortByVersion(byVersion), by_day: byDay });
  } catch {
    return json(500, { error: "stats unavailable" });
  }
}
