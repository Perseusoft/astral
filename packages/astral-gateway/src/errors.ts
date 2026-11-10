/**
 * Public error shaping.
 *
 * Error text can carry upstream provider bodies, resolver output, file paths or
 * stack-adjacent detail. Clients get a fixed code/message; the detail goes to
 * the server log. 4xx errors raised by our own handlers (auth, signature, rate
 * limit) already use fixed strings and keep their message, so response shapes
 * existing clients parse do not change.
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

  // An upstream provider's status + body relayed as our own error
  // (`[groq] 401: {...}`): never forward it.
  if (error instanceof Error && /^\[[\w-]+\] \d{3}/.test(error.message)) {
    console.error("[gateway] upstream error:", error);
    return { status: 502, body: { error: "Upstream request failed" } };
  }

  if (out >= 500) {
    console.error("[gateway] internal error:", error);
    return {
      status: out,
      body: { error: out === 503 ? "Service temporarily unavailable" : "Internal Server Error" },
    };
  }
  const message = error instanceof Error ? error.message : undefined;
  return { status: out, body: { error: message || "Request failed" } };
}

/** Fixed reasons for the readability route (HTTP 200 with `success: false`). */
export const READABILITY_ERRORS = {
  failed: "Failed to extract article",
} as const;
