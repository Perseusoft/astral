/**
 * astral-report/1 — strict validation of an error report (#94).
 *
 * Hand-written rather than a typebox route schema: the contract answers 400
 * (not Elysia's 422) for every violation, rejects unknown keys at every level,
 * and the body must be checked against a byte cap before it is parsed.
 */

export const REPORT_SCHEMA = "astral-report/1";
export const MAX_REPORT_BYTES = 262_144;
export const KINDS = ["crash", "abnormal_exit", "error", "mcp", "manual"] as const;
export type ReportKind = (typeof KINDS)[number];

export interface ReportEvent {
  ts: string;
  level: "ERROR" | "WARN" | "INFO";
  target: string;
  message: string;
}
export interface ReportMcp {
  clients: string[];
  calls: { ts: string; tool: string; outcome: "ok" | "error" | "denied"; ms: number }[];
}
export interface Report {
  schema: typeof REPORT_SCHEMA;
  kind: ReportKind;
  fingerprint: string;
  app_version: string;
  os: "macos" | "windows" | "linux";
  os_version: string;
  arch: "aarch64" | "x86_64";
  session_id: string;
  occurred_at: string;
  summary: string;
  events: ReportEvent[];
  mcp: ReportMcp | null;
  note: string | null;
}

export type Parsed = { ok: true; report: Report } | { ok: false; error: string };

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function noExtraKeys(o: Obj, allowed: readonly string[], where: string): string | null {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) return `${where}: unknown key`;
  return null;
}
function str(v: unknown, where: string, max: number, min = 0): string | null {
  if (typeof v !== "string") return `${where}: must be a string`;
  if (v.length < min || v.length > max) return `${where}: length must be ${min}..${max}`;
  return null;
}
function oneOf(v: unknown, where: string, set: readonly string[]): string | null {
  return typeof v === "string" && set.includes(v) ? null : `${where}: invalid value`;
}
function time(v: unknown, where: string): string | null {
  if (typeof v !== "string" || !RFC3339.test(v) || Number.isNaN(Date.parse(v))) {
    return `${where}: must be an RFC3339 timestamp`;
  }
  return null;
}

export function parseReport(raw: string): Parsed {
  if (Buffer.byteLength(raw, "utf8") > MAX_REPORT_BYTES) return { ok: false, error: "too large" };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ok: false, error: "body is not valid JSON" };
  }
  if (!isObj(v)) return { ok: false, error: "body must be a JSON object" };


  let e =
    noExtraKeys(v, [
      "schema", "kind", "fingerprint", "app_version", "os", "os_version", "arch",
      "session_id", "occurred_at", "summary", "events", "mcp", "note",
    ], "report") ??
    (v.schema === REPORT_SCHEMA ? null : "schema: must be astral-report/1") ??
    oneOf(v.kind, "kind", KINDS) ??
    (typeof v.fingerprint === "string" && FINGERPRINT.test(v.fingerprint)
      ? null
      : "fingerprint: must be 64 lowercase hex characters") ??
    str(v.app_version, "app_version", 32, 1) ??
    oneOf(v.os, "os", ["macos", "windows", "linux"]) ??
    str(v.os_version, "os_version", 64) ??
    oneOf(v.arch, "arch", ["aarch64", "x86_64"]) ??
    str(v.session_id, "session_id", 64, 1) ??
    time(v.occurred_at, "occurred_at") ??
    str(v.summary, "summary", 500);
  if (e) return { ok: false, error: e };

  if (!Array.isArray(v.events)) return { ok: false, error: "events: must be an array" };
  if (v.events.length > 500) return { ok: false, error: "events: at most 500 items" };
  for (const ev of v.events) {
    if (!isObj(ev)) return { ok: false, error: "events: items must be objects" };
    e =
      noExtraKeys(ev, ["ts", "level", "target", "message"], "events[]") ??
      time(ev.ts, "events[].ts") ??
      oneOf(ev.level, "events[].level", ["ERROR", "WARN", "INFO"]) ??
      str(ev.target, "events[].target", 128) ??
      str(ev.message, "events[].message", 2000);
    if (e) return { ok: false, error: e };
  }

  if (v.mcp !== null && v.mcp !== undefined) {
    const m = v.mcp;
    if (!isObj(m)) return { ok: false, error: "mcp: must be an object or null" };
    e = noExtraKeys(m, ["clients", "calls"], "mcp");
    if (e) return { ok: false, error: e };
    if (!Array.isArray(m.clients) || m.clients.length > 16) {
      return { ok: false, error: "mcp.clients: must be an array of at most 16" };
    }
    for (const c of m.clients) {
      e = str(c, "mcp.clients[]", 64);
      if (e) return { ok: false, error: e };
    }
    if (!Array.isArray(m.calls) || m.calls.length > 300) {
      return { ok: false, error: "mcp.calls: must be an array of at most 300" };
    }
    for (const c of m.calls) {
      if (!isObj(c)) return { ok: false, error: "mcp.calls: items must be objects" };
      e =
        noExtraKeys(c, ["ts", "tool", "outcome", "ms"], "mcp.calls[]") ??
        time(c.ts, "mcp.calls[].ts") ??
        str(c.tool, "mcp.calls[].tool", 64) ??
        oneOf(c.outcome, "mcp.calls[].outcome", ["ok", "error", "denied"]) ??
        (Number.isInteger(c.ms) && (c.ms as number) >= 0 && (c.ms as number) <= 86_400_000
          ? null
          : "mcp.calls[].ms: must be a non-negative integer");
      if (e) return { ok: false, error: e };
    }
  }

  if (v.note !== null && v.note !== undefined) {
    e = str(v.note, "note", 2000);
    if (e) return { ok: false, error: e };
  }

  return {
    ok: true,
    report: { ...(v as unknown as Report), mcp: (v.mcp as ReportMcp | null | undefined) ?? null, note: (v.note as string | null | undefined) ?? null },
  };
}

/**
 * Server-side backstop for the desktop's own redaction: key-shaped strings are
 * replaced before anything is stored. The matched value is never logged.
 */
const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bgsk_[A-Za-z0-9]{8,}/g,
  /\bxai-[A-Za-z0-9]{8,}/g,
  /\bAIza[A-Za-z0-9_-]{8,}/g,
  /\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  /\b(key|token|secret|password)=[^\s&"']+/gi,
  /\b[0-9a-fA-F]{32,}\b/g,
  /[A-Za-z0-9+_-]{32,}={0,2}/g,
];

export function redactText(s: string): string {
  let out = s;
  for (const re of SECRET_PATTERNS) out = out.replace(re, "[redacted]");
  return out;
}

export function redactReport(r: Report): Report {
  return {
    ...r,
    summary: redactText(r.summary),
    events: r.events.map((e) => ({ ...e, message: redactText(e.message) })),
    note: r.note === null ? null : redactText(r.note),
  };
}
