// Minimal Cloudflare types, so this folder needs no @cloudflare/workers-types.

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
}

/** Workers static assets binding (the built Vue admin panel). */
export interface AssetsLike {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DB: D1Like;
  /** Static assets of the admin panel. Missing (SPA not built): the panel answers 503. */
  ASSETS?: AssetsLike;
  /** Worker secret, same value as the gateway's GATEWAY_ADMIN_TOKEN (>= 32 chars). Unset: the /gw proxy answers 503. */
  GATEWAY_ADMIN_TOKEN?: string;
  /** Gateway origin, https only. Default https://astral-gateway.perseusoft.tech. */
  GATEWAY_URL?: string;
  /** Sentinel health URL, https only. Empty: that health check is skipped. */
  SENTINEL_HEALTH_URL?: string;
  /** Worker secret. Unset: the stats endpoint answers 404. */
  STATS_TOKEN?: string;
  /** Cloudflare Access (admin pages). Unset: the panel host answers 404. */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** Comma-separated allowlist of emails, optional. */
  ADMIN_EMAILS?: string;
}

export interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}
