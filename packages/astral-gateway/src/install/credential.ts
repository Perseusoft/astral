/**
 * Turning a presented header into "may this install spend money?".
 *
 * WHERE THE EXEMPT SET LIVES: not here. Which routes require a credential is
 * decided by `OPEN_PATHS` / `requiresInstallCredential` in
 * `middleware/quota.ts`, deliberately the same predicate that decides which
 * routes are metered — "may spend money" and "must say who you are" have to be
 * one set of routes. So grepping this directory for `/v1/mark/resolve` finds
 * nothing and proves nothing; `tests/v1-open-paths.test.ts` is the guard.
 *
 * Two questions, asked in this order:
 *   1. Did this gateway mint that token, and is it still inside its lifetime?
 *      (`install/token.ts` — signature, issuer, type, expiry.)
 *   2. Is the install it names still welcome? (`installs.revoked_at` — one
 *      indexed primary-key lookup per paid request.)
 *
 * The second question is the whole point. A credential that could not be
 * withdrawn would buy little over the per-IP limit it replaces: the operator
 * could see abuse but not stop it without lowering the ceiling for everyone.
 *
 * ── The refusal bodies are a contract ───────────────────────────────────
 *
 * The desktop client reads `error` and `retry` to decide what to do, so both
 * are written out here rather than composed ad hoc at each call site:
 *
 *   retry: "enrol" — discard the stored credential, enrol once, retry once.
 *   retry: "never" — this install is cut off. Do not loop. Tell the user and
 *                    offer BYOK, which does not touch the gateway at all.
 */

import { getMeteringStore } from "../metering/meter.js";
import { installSettings } from "./settings.js";
import {
  INSTALL_SIG_HEADER,
  canonicalString,
  isFresh,
  parseInstallSigHeader,
  pathAndQueryOf,
  readRawBody,
  sha256Hex,
  verifyEd25519,
} from "../middleware/gateway-sig.js";
import {
  ADMIN_TOKEN_HEADER,
  readInstallHeader,
  verifyInstallToken,
  type InstallRefusalReason,
} from "./token.js";

export const ENROLL_PATH = "/v1/install/enroll";
export const REFRESH_PATH = "/v1/install/refresh";
export const REVOKE_PATH = "/v1/install/revoke";
export const RECENT_PATH = "/v1/install/recent";

/** Header name as a client should spell it, for the hints in refusal bodies. */
const INSTALL_HEADER_PRETTY = "X-Astral-Install";

export type InstallOutcome =
  /** No credential was presented at all. */
  | { kind: "absent" }
  /** Minted here, unexpired, and not revoked. */
  | { kind: "valid"; installId: string; expiresAt: number; publicKey: string | null }
  /** The proof's timestamp is outside the accepted window. Carries the server clock. */
  | { kind: "skew"; serverTime: number }
  /** Something was presented and it is not usable. */
  | { kind: "invalid"; reason: InstallRefusalReason };

/**
 * Resolve the credential on a request. Never throws: an unreadable registry is
 * reported as a refusal, not a 500, because a 500 on every paid path is a worse
 * outage than asking clients to enrol again.
 */
export async function resolveInstallCredential(
  headers: Record<string, string | undefined>
): Promise<InstallOutcome> {
  const raw = readInstallHeader(headers);
  if (!raw) return { kind: "absent" };

  const checked = await verifyInstallToken(raw);
  if (!checked.ok) return { kind: "invalid", reason: checked.reason };

  let row;
  try {
    row = getMeteringStore().getInstall(checked.installId);
  } catch (e) {
    console.error("[install] registry lookup failed:", e);
    return { kind: "invalid", reason: "unknown" };
  }

  // A signature we minted for an id we have no record of. Happens for real when
  // the operator moves or wipes the metering database — which doubles as the
  // bluntest revocation there is — and the client's answer is the same either
  // way: enrol again.
  if (!row) return { kind: "invalid", reason: "unknown" };
  if (row.revoked_at !== null) return { kind: "invalid", reason: "revoked" };

  return {
    kind: "valid",
    installId: checked.installId,
    expiresAt: checked.expiresAt,
    publicKey: row.public_key ?? null,
  };
}

/**
 * Hold a valid credential to the install-proof rule (`GATEWAY_INSTALL_POP`).
 *
 * A bearer token alone is only a claim to be an install; the proof shows the
 * caller also holds the private key that install enrolled. A keyed install is
 * ALWAYS held to it, in every mode, because tolerating a missing proof for an
 * install that has a key would let a stolen token stand in for the install.
 * An install enrolled before keys existed passes unless the operator made the
 * proof `required`, which is what moves those installs to re-enrol.
 *
 * The proof's canonical string names the token's install id, so a token
 * presented with another install's proof cannot verify.
 */
export async function requireInstallProof(
  outcome: InstallOutcome,
  request: Request,
  nowMs: number = Date.now()
): Promise<InstallOutcome> {
  if (outcome.kind !== "valid") return outcome;
  const key = outcome.publicKey;
  if (!key && installSettings().pop !== "required") return outcome;

  const header = request.headers.get(INSTALL_SIG_HEADER);
  if (!header || !key) return { kind: "invalid", reason: "proof_missing" };
  const parsed = parseInstallSigHeader(header);
  if (!parsed) return { kind: "invalid", reason: "proof_mismatch" };
  if (!isFresh(parsed.tsMs, nowMs)) return { kind: "skew", serverTime: nowMs };

  const canonical = canonicalString({
    method: request.method,
    pathAndQuery: pathAndQueryOf(request),
    tsMs: parsed.tsMs,
    bodySha256: sha256Hex(await readRawBody(request)),
    installId: outcome.installId,
  });
  return verifyEd25519(key, canonical, parsed.signature)
    ? outcome
    : { kind: "invalid", reason: "proof_mismatch" };
}

/* ────────────────────────────────────────────────────────────────────────
 * Refusal bodies
 * ──────────────────────────────────────────────────────────────────────── */

export interface InstallRequiredBody {
  error: "install_required";
  message: string;
  retry: "enrol";
  enroll: { endpoint: string; header: string };
}

export interface InstallInvalidBody {
  error: "install_invalid";
  reason: InstallRefusalReason;
  message: string;
  retry: "enrol" | "never";
  enroll: { endpoint: string; header: string };
}

const ENROLL_HINT = { endpoint: ENROLL_PATH, header: INSTALL_HEADER_PRETTY } as const;

export function installRequiredBody(): InstallRequiredBody {
  return {
    error: "install_required",
    message:
      "This gateway serves paid requests only to Astral installs it has itself enrolled. " +
      `POST ${ENROLL_PATH} once, store the credential, and send it as ${INSTALL_HEADER_PRETTY}.`,
    retry: "enrol",
    enroll: ENROLL_HINT,
  };
}

const REASON_MESSAGE: Record<InstallRefusalReason, string> = {
  malformed: "That install credential is not a credential this gateway issued.",
  bad_signature: "That install credential did not verify.",
  expired: "That install credential has expired. Enrol again — it is one request.",
  wrong_type: "That token is not an install credential.",
  unknown: "This gateway has no record of that install. Enrol again.",
  revoked:
    "This install has been blocked by the operator. Add your own provider key in " +
    "Settings to keep working — it goes straight to the provider and never reaches us.",
  proof_missing: "This install must sign its requests with its own key. Enrol again.",
  proof_mismatch: "That install proof did not verify. Enrol again.",
};

export function installInvalidBody(reason: InstallRefusalReason): InstallInvalidBody {
  return {
    error: "install_invalid",
    reason,
    message: REASON_MESSAGE[reason],
    // Only revocation is a decision; everything else is a credential problem
    // that one enrolment fixes.
    retry: reason === "revoked" ? "never" : "enrol",
    enroll: ENROLL_HINT,
  };
}

/* ────────────────────────────────────────────────────────────────────────
 * Operator authentication
 * ──────────────────────────────────────────────────────────────────────── */

/**
 * Does this request carry the operator's admin token?
 *
 * Unlike `GATEWAY_API_KEY`, this secret lives only on the gateway host and in
 * whatever the operator types — it never ships in a client binary — so it is
 * real authentication rather than friction. With no token configured the answer
 * is always false and the admin routes are not mounted at all.
 */
export function isAdminRequest(headers: Record<string, string | undefined>): boolean {
  const expected = installSettings().adminToken;
  if (!expected) return false;
  const presented = headers[ADMIN_TOKEN_HEADER]?.trim() ?? bearer(headers);
  return presented !== undefined && timingSafeEqualString(presented, expected);
}

function bearer(headers: Record<string, string | undefined>): string | undefined {
  const authorization = headers["authorization"];
  if (!authorization?.startsWith("Bearer ")) return undefined;
  const value = authorization.slice(7).trim();
  return value || undefined;
}

/** Constant-time comparison, so the token cannot be probed a character at a time. */
function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
