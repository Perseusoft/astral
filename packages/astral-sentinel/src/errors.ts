/**
 * Public error shaping. 5xx responses carry a fixed message (the detail is
 * logged server-side only); validation failures return a fixed message instead
 * of the schema dump. 4xx errors raised by our own handlers use fixed strings
 * already (auth/scope), so their message is kept — the response shape stays
 * `{ error: string }` for existing clients.
 */
export function publicErrorBody(
  error: unknown,
  code: string | number | undefined,
  status: number | undefined,
  currentStatus?: number | string
): { status: number; body: { error: string } } {
  const current = typeof currentStatus === "number" ? currentStatus : undefined;
  let out = status ?? (current && current >= 400 ? current : undefined);

  if (code === "VALIDATION") return { status: 422, body: { error: "Invalid request" } };
  if (code === "NOT_FOUND") return { status: 404, body: { error: "Not found" } };
  if (code === "PARSE") return { status: 400, body: { error: "Invalid request" } };

  if (!out || out < 400) out = 500;

  if (out >= 500) {
    console.error("[sentinel] internal error:", error);
    return { status: out, body: { error: "Internal Server Error" } };
  }
  const message = error instanceof Error ? error.message : undefined;
  return { status: out, body: { error: message || "Request failed" } };
}
