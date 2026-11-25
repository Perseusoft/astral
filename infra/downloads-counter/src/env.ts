// Minimal Cloudflare types, so this folder needs no @cloudflare/workers-types.

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
}

export interface Env {
  DB: D1Like;
  /** Worker secret. Unset: the stats endpoint answers 404. */
  STATS_TOKEN?: string;
  /** Cloudflare Access (admin pages). Unset: /admin answers 404. */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** Comma-separated allowlist of emails, optional. */
  ADMIN_EMAILS?: string;
}

export interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
