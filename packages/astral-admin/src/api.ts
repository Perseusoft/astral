/**
 * Typed client for the admin API served by the local server (server.mjs).
 * Same origin: the browser never holds a token. The server adds the gateway
 * operator token on the /gw/* routes and the stats token on /stats.
 */

export type StatKind = "download" | "update" | "check" | "manifest";
export type Platform =
  | "macos-arm64"
  | "macos-x64"
  | "windows-msi"
  | "windows-nsis"
  | "linux-appimage"
  | "linux-deb"
  | "unknown"
  | "-";

/** A timestamp is unix ms when a number, an ISO string when a string. */
export type Ts = number | string;

export interface PlatformRow { platform: Platform | string; kind: StatKind; hits: number }
export interface VersionRow { version: string; kind: StatKind; hits: number }
export interface DayRow { day: string; kind: StatKind; hits: number }
export interface Stats {
  from: string | null;
  to: string | null;
  by_platform: PlatformRow[];
  by_version: VersionRow[];
  by_day: DayRow[];
}

export interface ReportGroup {
  fingerprint: string;
  kind: string;
  title: string;
  count: number;
  installs: number;
  first_ts: Ts;
  last_ts: Ts;
  versions: { version: string; count: number }[];
  os: { os: string; count: number }[];
  sample_id: string;
}
export interface ReportGroups { groups: ReportGroup[]; truncated: boolean }

/** A redacted astral-report/1; rendered generically, so the shape is open. */
export type ReportDetail = Record<string, unknown>;

export interface InstallsSummary {
  total: number;
  active_7d: number;
  active_30d: number;
  revoked: number;
  by_version: { version: string; active_30d: number }[];
  by_os: { os: string; active_30d: number }[];
  generated_ts: Ts;
}

export type InstallStatus = "active" | "revoked" | "all";
export interface InstallItem {
  install_id: string;
  created_at: Ts;
  last_seen_at: Ts;
  app_version: string | null;
  os: string | null;
  revoked: boolean;
}
export interface InstallList { items: InstallItem[]; next_cursor: string | null }

export interface HealthCheck {
  name: string;
  url: string;
  ok: boolean;
  status: number;
  ms: number;
  detail?: string;
}
export interface Health { ts: Ts; checks: HealthCheck[] }

export type ApiErrorKind = "session" | "locked" | "not-configured" | "no-admin-token" | "gateway-token" | "other";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const MSG_SESSION = "The local admin server refused the request, reload the page";
export const MSG_LOCKED = "Open the panel with the link printed in the terminal";
export const MSG_GATEWAY_TOKEN = "The stored gateway admin token does not match the gateway's GATEWAY_ADMIN_TOKEN";
export const MSG_NO_ADMIN_TOKEN = "This gateway does not have GATEWAY_ADMIN_TOKEN configured";

const BASE = "/api";

async function errorFor(path: string, res: Response): Promise<ApiError> {
  if (res.status === 401) return new ApiError(MSG_LOCKED, "locked", 401);
  if (res.status === 403) return new ApiError(MSG_SESSION, "session", 403);
  let detail = "";
  let code = "";
  let hint = "";
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown; hint?: unknown };
    if (typeof body.error === "string") code = body.error;
    if (typeof body.hint === "string") hint = body.hint;
    detail = typeof body.message === "string" ? body.message : code;
  } catch {
    // not JSON: fall back to the status text
  }
  if (res.status === 503 && code === "not_configured") {
    return new ApiError(`Not configured: ${hint || "the local admin server has no token for this section"}`, "not-configured", 503);
  }
  if (res.status === 404 && path.startsWith("/gw/") && code !== "unknown_install") {
    return new ApiError(MSG_NO_ADMIN_TOKEN, "no-admin-token", 404);
  }
  if (code === "gateway_rejected_token") return new ApiError(MSG_GATEWAY_TOKEN, "gateway-token", res.status);
  if (code === "unknown_install") return new ApiError("Unknown install", "other", res.status);
  return new ApiError(`${detail || res.statusText || "Request failed"} (HTTP ${res.status})`, "other", res.status);
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { ...init, credentials: "same-origin" });
  } catch {
    throw new ApiError("Could not reach the server", "other", 0);
  }
  if (!res.ok) throw await errorFor(path, res);
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError("The server answered with something that is not JSON", "other", res.status);
  }
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

function post<T>(path: string, body: unknown): Promise<T> {
  return send<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json", "X-Astral-Admin": "1" },
    body: JSON.stringify(body),
  });
}

export const api = {
  stats: (from?: string, to?: string) => send<Stats>(`/stats${qs({ from, to })}`, {}),
  reportGroups: (since?: string, kind?: string, limit?: number) =>
    send<ReportGroups>(`/gw/admin/reports/groups${qs({ since, kind, limit })}`, {}),
  report: (id: string) => send<ReportDetail>(`/gw/admin/reports/${encodeURIComponent(id)}`, {}),
  installsSummary: () => send<InstallsSummary>("/gw/admin/installs/summary", {}),
  installs: (status: InstallStatus, limit?: number, cursor?: string | null) =>
    send<InstallList>(`/gw/admin/installs${qs({ status, limit, cursor })}`, {}),
  revokeInstall: (installId: string, reason?: string) =>
    post<{ install_id: string; revoked: true }>("/gw/install/revoke", { install_id: installId, reason }),
  restoreInstall: (installId: string) =>
    post<{ install_id: string; revoked: false }>("/gw/install/restore", { install_id: installId }),
  health: () => send<Health>("/health", {}),
};
