/**
 * Whether the user has a session on a site — and the three ways that answer
 * can be "I do not know".
 *
 * ## The contract
 *
 * A Rust command reports, per domain:
 *
 * ```
 * { domain: string, hasData: boolean, signedIn: boolean | null }
 * ```
 *
 * It reads which domains hold WebKit data records, and where a *known* auth
 * cookie name exists — Crunchyroll's `etp_rt` is the one it knows — it can say
 * more. **No cookie value is ever read, returned or logged**, and nothing in
 * this module would have anywhere to put one if it were: the only fields that
 * exist here are a domain and two booleans.
 *
 * ## Why `signedIn` is `boolean | null` and not `boolean`
 *
 * Because the three states are not two, and this project has already paid for
 * collapsing a three-state answer into a two-state one. `mind.rs:817-830` is
 * the record: "nothing is registered" and "I reached nothing" shared one
 * representation, so a user whose network had eaten every probe got a cheerful
 * chat reply. `connector-catalog.ts` carries `reached: boolean | null` for the
 * same reason and `lib/connectors.ts` renders all three branches. This is that
 * shape again, and it is the house pattern now.
 *
 * The specific trap here is that **visiting a site once without signing in
 * leaves data records**. So `hasData: true` proves presence and proves nothing
 * about a session. Rendering it as "signed in" would tell a logged-out user
 * they are logged in; rendering it as "signed out" would tell a logged-in user
 * to go and sign in again. Neither is allowed, and `SiteSessionVerdict` has a
 * word of its own for it.
 *
 * ## Five verdicts, because there are five different facts
 *
 *  • `signed-in`      — a known auth cookie is present. The only positive claim.
 *  • `seen-cannot-tell` — data records exist, no known auth cookie name applies.
 *                       "You have been here; Astral cannot tell if you are
 *                       signed in." Never upgraded, never downgraded.
 *  • `signed-out`     — the command said `signedIn: false`: genuinely nothing.
 *  • `never-opened`   — no data records at all and nothing to read a cookie
 *                       from. A statement about storage, not about an account.
 *  • `no-information` — the command is not there, or would not answer. Astral
 *                       has no session signal whatsoever, and the row says so
 *                       rather than picking one of the four above.
 *
 * ## Why the command may not exist
 *
 * It is being built in parallel on `feat/streaming-webview` and is not in this
 * tree. Everything below is therefore written against the contract and fails
 * the way `components/video/embed-providers.ts` fails: a *missing* command
 * degrades silently to `no-information` (which the UI states in words), while
 * a command that answers with a *disagreeing shape* throws a sentence naming
 * the mismatch — "entry 2 has `signedIn: "yes"`, which is neither a boolean nor
 * null", not `undefined is not an object`.
 */

import { invoke } from '@tauri-apps/api/core';

/** The Tauri command expected to report session presence. */
export const SITE_SESSIONS_COMMAND = 'site_sessions';

/** One domain's answer, exactly as the contract words it. */
export interface SiteSession {
  /** Lower-cased, `www.` stripped — the key the caller looks up by. */
  domain: string;
  /** Whether this domain holds any WebKit data records at all. */
  hasData: boolean;
  /** `null` means no known auth cookie name applies to this domain. */
  signedIn: boolean | null;
}

/** Thrown when the report cannot be trusted. Carries a sentence for the UI. */
export class SiteSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SiteSessionError';
  }
}

/**
 * What the app knows about sessions right now.
 *
 * `available: false` is not an error state the user must act on — it is the
 * normal state in a build whose Rust side has not landed, and the honest thing
 * to render is "Astral cannot report sign-in state on this build", which is
 * exactly what `no-information` says.
 */
export type SiteSessionReport =
  | { available: true; byDomain: ReadonlyMap<string, SiteSession> }
  | { available: false; reason: string };

/** The five words a row may say about a session. See the module header. */
export type SiteSessionVerdict =
  | 'signed-in'
  | 'seen-cannot-tell'
  | 'signed-out'
  | 'never-opened'
  | 'no-information';

/* ────────────────────────────────────────────────────────────────────
 * Parsing
 * ──────────────────────────────────────────────────────────────────── */

/** `WWW.Netflix.com` → `netflix.com`. The same normalisation `siteHost` does. */
export function normalizeSessionDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, '');
}

/**
 * Read one record, refusing anything that is not the contract.
 *
 * `signedIn` absent is `null` — "nobody said" is a value the contract has, and
 * a Rust side that has not grown the field yet is reporting presence honestly
 * rather than breaking. `signedIn` present *and of the wrong type* is a
 * contract break and is named: a string `"true"` read as truthy is precisely
 * how a logged-out user gets told they are signed in.
 *
 * `hasData` has no such tolerance. It is the field the whole report is for, and
 * a record without it carries no information at all.
 */
export function parseSiteSession(raw: unknown, index: number): SiteSession {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SiteSessionError(
      `\`${SITE_SESSIONS_COMMAND}\` entry ${index} is ${
        raw === null ? 'null' : Array.isArray(raw) ? 'an array' : typeof raw
      }, not an object — the contract is ` +
        `{ domain: string, hasData: boolean, signedIn: boolean | null }`,
    );
  }
  const row = raw as Record<string, unknown>;

  const rawDomain = row.domain;
  if (typeof rawDomain !== 'string' || !rawDomain.trim()) {
    throw new SiteSessionError(
      `\`${SITE_SESSIONS_COMMAND}\` entry ${index} has no \`domain\` — ` +
        `found keys: ${Object.keys(row).join(', ') || '(none)'}`,
    );
  }

  // snake_case as well, for the same reason `connector-catalog.ts` reads both:
  // serde's `rename_all = "camelCase"` is one attribute away and every other
  // Tauri payload in this repo is snake_case.
  const rawHasData = row.hasData ?? row.has_data;
  if (typeof rawHasData !== 'boolean') {
    throw new SiteSessionError(
      `\`${SITE_SESSIONS_COMMAND}\` entry ${index} (${rawDomain.trim()}) has ` +
        `\`hasData\` = ${JSON.stringify(rawHasData)}, which is not a boolean — ` +
        `without it there is nothing to report about this domain`,
    );
  }

  const rawSignedIn = row.signedIn ?? row.signed_in ?? null;
  if (rawSignedIn !== null && typeof rawSignedIn !== 'boolean') {
    throw new SiteSessionError(
      `\`${SITE_SESSIONS_COMMAND}\` entry ${index} (${rawDomain.trim()}) has ` +
        `\`signedIn\` = ${JSON.stringify(rawSignedIn)}, which is neither a boolean nor null — ` +
        `a session state Astral cannot read must arrive as null, never as a word`,
    );
  }

  return {
    domain: normalizeSessionDomain(rawDomain),
    hasData: rawHasData,
    signedIn: rawSignedIn,
  };
}

/**
 * Read the whole report.
 *
 * An empty list is accepted and means "no domain holds data records", which is
 * a true and renderable state. A non-list is not: that is a contract break and
 * it gets named rather than degraded, because a degraded shape error would
 * render as five rows reading "never opened" about accounts the user has.
 */
export function parseSiteSessions(raw: unknown): ReadonlyMap<string, SiteSession> {
  // A Rust command that grows a wrapper struct is a likely, benign evolution.
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { sessions?: unknown }).sessions)
      ? (raw as { sessions: unknown[] }).sessions
      : null;

  if (!list) {
    throw new SiteSessionError(
      `\`${SITE_SESSIONS_COMMAND}\` returned ${describeShape(raw)}, expected an array of ` +
        `{ domain, hasData, signedIn } records`,
    );
  }

  const byDomain = new Map<string, SiteSession>();
  list.forEach((entry, index) => {
    const session = parseSiteSession(entry, index);
    const existing = byDomain.get(session.domain);
    if (existing && existing.signedIn !== session.signedIn) {
      // Two records for one domain that *disagree* is the one duplicate worth
      // shouting about: silently keeping either one picks a session state by
      // array order.
      throw new SiteSessionError(
        `\`${SITE_SESSIONS_COMMAND}\` reports ${session.domain} twice with different ` +
          `\`signedIn\` values (${JSON.stringify(existing.signedIn)} then ` +
          `${JSON.stringify(session.signedIn)}) — the domain is the key and must be unique`,
      );
    }
    byDomain.set(session.domain, session);
  });
  return byDomain;
}

function describeShape(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'an array';
  // `a object` is what the obvious one-liner prints, and the one place this
  // string is ever read is an error box a human is trying to parse quickly.
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

/* ────────────────────────────────────────────────────────────────────
 * The verdict
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One domain's verdict, read out of a report that may not exist.
 *
 * The ordering of the branches is the design. `signedIn === true` is the only
 * route to a positive claim; `signedIn === null` can never reach one, whatever
 * `hasData` says; and an unavailable report short-circuits everything, because
 * "Astral has no way to tell" outranks every guess that could be made without
 * it.
 *
 * A domain **absent** from an available report reads as `never-opened`. That is
 * the contract's own reading — the command enumerates the domains that hold
 * data records, so a domain it does not mention holds none — and it is stated
 * here because it is the one inference in this file. If the command is ever
 * changed to answer only about domains it was asked for, this line is the one
 * that must change with it.
 */
export function sessionVerdict(
  report: SiteSessionReport | null,
  domain: string,
): SiteSessionVerdict {
  if (report === null || !report.available) return 'no-information';

  const session = report.byDomain.get(normalizeSessionDomain(domain));
  if (!session) return 'never-opened';

  if (session.signedIn === true) return 'signed-in';
  if (session.signedIn === false) return 'signed-out';
  // `signedIn === null` from here down: Astral cannot read this domain's
  // session. The only remaining question is whether the user has been here.
  return session.hasData ? 'seen-cannot-tell' : 'never-opened';
}

/** The i18n key for a verdict's short sentence. */
export function sessionKey(verdict: SiteSessionVerdict): string {
  return `connectors.session.${verdict.replace(/-/g, '_')}`;
}

/**
 * How confidently a verdict may be painted.
 *
 * Three tones, not five, because colour carries less than a sentence and a
 * palette with a shade per verdict teaches nothing. What a colour *must* do is
 * keep `seen-cannot-tell` away from the colour `signed-in` uses — which is the
 * entire failure this module exists to prevent, expressed in pixels.
 */
export type SessionTone = 'known' | 'uncertain' | 'none';

export function sessionTone(verdict: SiteSessionVerdict): SessionTone {
  switch (verdict) {
    case 'signed-in':
      return 'known';
    case 'seen-cannot-tell':
    case 'no-information':
      return 'uncertain';
    case 'signed-out':
    case 'never-opened':
      return 'none';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Fetching
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Does this rejection mean "no such command" rather than "the command failed"?
 *
 * Same text-matching as `connector-catalog.ts`'s, and deliberately a copy of
 * nothing: that module exports its own for its own two commands. Kept narrow
 * so a real backend failure never reads as a missing command and gets quietly
 * swallowed.
 */
export function looksLikeMissingSessionCommand(error: unknown): boolean {
  const text = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return (
    text.includes('not found') ||
    text.includes('not allowed') ||
    text.includes('unknown command') ||
    text.includes('command not') ||
    text.includes('is not a function')
  );
}

let reportPromise: Promise<SiteSessionReport> | null = null;

/**
 * The session report, fetched once per menu open.
 *
 * Never cached across opens — a session is exactly the kind of fact that
 * changes while the app runs, and the whole point of the row is to be right
 * about it now. `resetSiteSessions()` is what the menu's reopen calls.
 *
 * This resolves rather than rejects for a missing command, because a build
 * without the Rust side is not a failure the user can fix and a red error box
 * on every open would be noise. It *does* reject-into-`available: false` with
 * the parser's sentence for a shape mismatch, so the mismatch still reaches a
 * human in words — carried in `reason`, which the menu renders.
 */
export function siteSessions(): Promise<SiteSessionReport> {
  reportPromise ??= fetchSessions().catch((error: unknown) => {
    reportPromise = null;
    throw error;
  });
  return reportPromise;
}

async function fetchSessions(): Promise<SiteSessionReport> {
  try {
    const byDomain = parseSiteSessions(await invoke<unknown>(SITE_SESSIONS_COMMAND));
    return { available: true, byDomain };
  } catch (error: unknown) {
    if (error instanceof SiteSessionError) {
      // A command that answered with the wrong shape. Named, and still not
      // allowed to make the menu unusable: every row falls to `no-information`,
      // which is the truthful rendering of "the signal disagreed with itself".
      return { available: false, reason: error.message };
    }
    if (looksLikeMissingSessionCommand(error)) {
      return {
        available: false,
        reason:
          `\`${SITE_SESSIONS_COMMAND}\` is not registered in this build, ` +
          `so Astral has no way to report sign-in state.`,
      };
    }
    return {
      available: false,
      reason:
        `\`${SITE_SESSIONS_COMMAND}\` could not be read: ` +
        `${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Test seam, and the hook the menu's reopen calls. */
export function resetSiteSessions(): void {
  reportPromise = null;
}
