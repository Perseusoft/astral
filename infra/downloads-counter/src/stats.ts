import type { D1Like } from "./env";

/** Where the stats live. Handled before the origin is ever asked, so no R2 object can shadow it. */
export const STATS_PATH = "/astral-releases/_stats";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

function json(status: number, body: unknown): Response {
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

function bearer(header: string | null): string {
  const m = /^Bearer\s+(.+)$/i.exec(header ?? "");
  return m ? m[1].trim() : "";
}

export async function handleStats(
  request: Request,
  db: D1Like,
  secret: string | undefined,
): Promise<Response> {
  if (!secret) return json(404, { error: "not found" });
  if (request.method !== "GET") return json(405, { error: "method not allowed" });
  if (!(await tokensMatch(bearer(request.headers.get("authorization")), secret))) {
    return json(401, { error: "unauthorized" });
  }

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
        "GROUP BY version, kind ORDER BY version DESC, kind",
      ),
      run<{ day: string; kind: string; hits: number }>(
        "SELECT day, kind, SUM(hits) AS hits FROM daily_counts",
        "GROUP BY day, kind ORDER BY day DESC, kind",
      ),
    ]);
    return json(200, { from, to, by_platform: byPlatform, by_version: byVersion, by_day: byDay });
  } catch {
    return json(500, { error: "stats unavailable" });
  }
}
