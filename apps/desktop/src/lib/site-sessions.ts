/**
 * Whether the user has a session on a site — and the four different ways that
 * answer can be "I do not know".
 *
 * ## The contract, as Rust actually shipped it
 *
 * `commands/web_session.rs` landed on `feat/streaming-webview` and it is a
 * **query-by-domain** command, not an enumeration:
 *
 * ```
 * browser_session_probe(domains: string[]) -> SessionProbeReport
 * ```
 *
 * One [`SiteSession`] per domain asked for, in the order asked, snake_case on
 * the wire — matching `PageLoadedPayload` and every other Tauri payload in that
 * crate. Nothing is returned for a domain nobody asked about, which is the
 * single most important difference from the shape this module was first written
 * against and the reason it was rewritten rather than renamed.
 *
 * It reads which domains hold WebKit data records, and where a *known* auth
 * cookie **name** exists — Crunchyroll's `etp_rt` is the one and only entry —
 * it can say more. **No cookie value is ever read, returned or logged**, and
 * nothing in this module would have anywhere to put one if it were.
 *
 * ## What changed from the first draft of this file, and why
 *
 * The first version called a command named `site_sessions` with **no
 * arguments** and read the result as an enumeration of every domain holding
 * data. Its own header warned that this would be "wrong the moment it becomes a
 * query-by-domain API". It is now that API, so three things moved:
 *
 *  1. **The absence inference is gone.** A domain missing from an enumeration
 *     holds no data. A domain missing from an answer to a question that *named
 *     it* is a broken answer, and it now reads as `not-probed` — an error with
 *     a sentence — rather than as the cheerful `never-opened` it used to be.
 *  2. **The verdict is driven by `evidence`, not re-derived from the booleans.**
 *     Rust names the rule it applied. Re-deriving it here from `has_data` and
 *     `signed_in` is a second copy of a three-state rule, and the two copies
 *     would drift in exactly the direction that turns a `null` into a `false`.
 *  3. **`hasData` is `boolean | null`.** Widened for the same reason `signedIn`
 *     always was: a non-macOS build cannot look, and reporting "could not look"
 *     as `false` claims a check that never ran.
 *
 * ## Why `signedIn` and `hasData` are `boolean | null` and not `boolean`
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
 * leaves data records**, and this is measured rather than assumed: the Rust
 * agent probed the eight services before and after merely *opening* them, with
 * no sign-ins at all, and every one moved from `no_data` to `data_records_only`.
 * Being looked at is indistinguishable from being used, at level 1. So
 * `hasData: true` proves presence and proves nothing whatsoever about a session.
 *
 * ## The six verdicts, because there are six different facts
 *
 *  • `signed-in`        — a known auth cookie **name** is present. The only
 *                         positive claim this module can ever make.
 *  • `seen-cannot-tell` — data records exist, Astral *does* know an auth cookie
 *                         name for this service, and did not find it. That is
 *                         not proof of being signed out — services rename
 *                         cookies — so it is its own word.
 *  • `cannot-check`     — data records exist and Astral knows **no** cookie
 *                         name for this service, so `signedIn` can never be
 *                         `true` here however signed in the user is. A
 *                         different sentence from the one above: "no way to
 *                         tell", not "looked and could not tell". Seven of the
 *                         eight services are this, by design — see
 *                         `KNOWN_AUTH_COOKIES`, which has one entry because a
 *                         guessed cookie name is a false positive with nothing
 *                         behind it.
 *  • `signed-out`       — `evidence: no_data`: the domain holds no stateful
 *                         storage at all. A session cookie would have to live
 *                         somewhere and there is nowhere, so this is the one
 *                         sound negative — and, given the measurement above, it
 *                         also means the site has not been opened in Astral.
 *  • `no-information`   — the platform cannot be asked (`unsupported_platform`),
 *                         the store did not answer (`lookup_failed`), or the
 *                         command is missing / answered with a disagreeing
 *                         shape. Astral has no session signal at all and the
 *                         row says so rather than picking one of the five above.
 *  • `not-probed`       — a domain was asked about and the report came back
 *                         without it. A contract break, named.
 *
 * Note what is **not** here: `never-opened`. It was the verdict the absence
 * inference produced, and the only other route to it — `hasData: false` with
 * `signedIn: null` — is a combination Rust never emits. Its one real fact ("no
 * storage for this site") is now part of what `signed-out` says, because
 * `evidence: no_data` is both facts at once and there is no honest way to
 * render it as one of them and not the other.
 *
 * ## How failure behaves
 *
 * The same way `components/video/embed-providers.ts` fails. A *missing* command
 * degrades silently to `no-information` (which the UI states in words), while a
 * command that answers with a *disagreeing shape* throws a sentence naming the
 * mismatch — "probe 2 has `signed_in: \"yes\"`, which is neither a boolean nor
 * null", not `undefined is not an object`.
 */

import { browserSessionProbe } from './commands';

/**
 * The Tauri command that reports session presence, per domain asked for.
 *
 * The `invoke` itself is `browserSessionProbe` in `lib/commands.ts`, where
 * every other browser command is registered. This module owns the *contract*
 * — the parsing, the refusals and the verdict — and nothing else in the app
 * reads the raw payload.
 */
export const SESSION_PROBE_COMMAND = 'browser_session_probe';

/**
 * Why `signedIn` says what it says — Rust's own name for the rule it applied.
 *
 * These five strings are `SessionEvidence` in `commands/web_session.rs` under
 * `#[serde(rename_all = "snake_case")]`. The verdict is derived from this and
 * not from the booleans, so this list and that enum must stay in step; an
 * unrecognised value is refused by [`parseSiteSession`] rather than guessed at.
 */
export const SESSION_EVIDENCE = [
  'known_auth_cookie',
  'no_data',
  'data_records_only',
  'unsupported_platform',
  'lookup_failed',
] as const;

export type SessionEvidence = (typeof SESSION_EVIDENCE)[number];

/** One domain's answer, exactly as the contract words it. */
export interface SiteSession {
  /** Lower-cased, `www.` stripped — the key the caller looks up by. */
  domain: string;
  /**
   * Whether this domain holds stateful WebKit data records.
   *
   * `null` is **"could not look"** — a non-macOS build, or a store that did not
   * answer. Not `false`. See the module header.
   */
  hasData: boolean | null;
  /** `null` means Astral cannot conclude a session state for this domain. */
  signedIn: boolean | null;
  /** Which rule produced the two fields above. The verdict is read off this. */
  evidence: SessionEvidence;
  /**
   * WebKit's data-type *names* for what this domain holds (`cookies`,
   * `localStorage`, `mediaKeys`, …). Names only — no contents, no sizes.
   */
  dataTypes: readonly string[];
  /**
   * Whether Rust's cookie table has an entry for this domain at all.
   *
   * `false` means `signedIn` can never be `true` for this row however signed in
   * the user is. That is a different situation from "we checked and found
   * nothing", and it gets a different sentence — see `cannot-check`.
   */
  authCookieKnown: boolean;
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
 * normal state on a platform whose data store Astral cannot read, and the
 * honest thing to render is "Astral cannot report sign-in state", which is
 * exactly what `no-information` says.
 */
export type SiteSessionReport =
  | {
      available: true;
      byDomain: ReadonlyMap<string, SiteSession>;
      /** Epoch ms. A snapshot: a sign-in in another tab is not pushed here. */
      probedAtMs: number;
      /** Which WebKit store answered — `default`, or `unavailable`. */
      store: string;
      /** Whether level 2 (cookie names) ran at all. */
      cookieNamesRead: boolean;
    }
  | { available: false; reason: string };

/** The six words a row may say about a session. See the module header. */
export type SiteSessionVerdict =
  | 'signed-in'
  | 'seen-cannot-tell'
  | 'cannot-check'
  | 'signed-out'
  | 'no-information'
  | 'not-probed';

/* ────────────────────────────────────────────────────────────────────
 * Parsing
 * ──────────────────────────────────────────────────────────────────── */

/** `WWW.Netflix.com` → `netflix.com`. The same normalisation `siteHost` does. */
export function normalizeSessionDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^www\./, '');
}

/** Read `has_data` / `signed_in`, refusing everything that is not the contract. */
function readTriState(
  row: Record<string, unknown>,
  snake: string,
  camel: string,
  index: number,
  domain: string,
): boolean | null {
  const raw = row[camel] ?? row[snake] ?? null;
  if (raw !== null && typeof raw !== 'boolean') {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` probe ${index} (${domain}) has ` +
        `\`${snake}\` = ${JSON.stringify(raw)}, which is neither a boolean nor null — ` +
        `a state Astral cannot read must arrive as null, never as a word. A string ` +
        `"false" read as truthy is how a signed-out user gets told they are signed in.`,
    );
  }
  return raw;
}

/**
 * Read one probe, refusing anything that is not the contract.
 *
 * Both `has_data` and `signed_in` absent read as `null` — "nobody said" is a
 * value the contract has, and `null` is the one value that makes no claim.
 * Present *and of the wrong type* is a contract break and is named: a string
 * `"true"` read as truthy is precisely how a logged-out user gets told they are
 * signed in, and a string `"false"` is truthy too.
 *
 * `evidence` has no such tolerance. It is the field the verdict is now derived
 * from, so a probe without a recognised one carries no renderable answer, and
 * re-deriving the rule from the two booleans is exactly the second copy this
 * rewrite removed.
 */
export function parseSiteSession(raw: unknown, index: number): SiteSession {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` probe ${index} is ${
        raw === null ? 'null' : Array.isArray(raw) ? 'an array' : typeof raw
      }, not an object — the contract is ` +
        `{ domain, has_data, signed_in, evidence, data_types, auth_cookie_known }`,
    );
  }
  const row = raw as Record<string, unknown>;

  const rawDomain = row.domain;
  if (typeof rawDomain !== 'string' || !rawDomain.trim()) {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` probe ${index} has no \`domain\` — ` +
        `found keys: ${Object.keys(row).join(', ') || '(none)'}`,
    );
  }
  const domain = normalizeSessionDomain(rawDomain);

  const rawEvidence = row.evidence;
  if (typeof rawEvidence !== 'string' || !isEvidence(rawEvidence)) {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` probe ${index} (${domain}) has ` +
        `\`evidence\` = ${JSON.stringify(rawEvidence)}, which is not one of ` +
        `${SESSION_EVIDENCE.join(', ')} — the verdict is read off this field, and ` +
        `guessing it back out of has_data/signed_in is the derived second copy ` +
        `this contract exists to remove`,
    );
  }

  const hasData = readTriState(row, 'has_data', 'hasData', index, domain);
  const signedIn = readTriState(row, 'signed_in', 'signedIn', index, domain);

  // `evidence` and the two tri-states are three views of one decision. When
  // they disagree, one side of the IPC boundary has changed and the other has
  // not, and the drift is always in the direction that turns a `null` into a
  // claim. Named here rather than silently preferred one way or the other.
  const expected = EXPECTED_BY_EVIDENCE[rawEvidence];
  if (hasData !== expected.hasData || signedIn !== expected.signedIn) {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` probe ${index} (${domain}) says ` +
        `\`evidence: ${rawEvidence}\` with has_data=${JSON.stringify(hasData)} and ` +
        `signed_in=${JSON.stringify(signedIn)}, but that evidence means ` +
        `has_data=${JSON.stringify(expected.hasData)} and ` +
        `signed_in=${JSON.stringify(expected.signedIn)} — ` +
        `the frontend and \`commands/web_session.rs\` disagree about the rule`,
    );
  }

  return {
    domain,
    hasData,
    signedIn,
    evidence: rawEvidence,
    dataTypes: readDataTypes(row, index, domain),
    authCookieKnown: row.auth_cookie_known === true || row.authCookieKnown === true,
  };
}

function isEvidence(value: string): value is SessionEvidence {
  return (SESSION_EVIDENCE as readonly string[]).includes(value);
}

/** What each evidence value commits Rust to, per `web_session.rs`'s own docs. */
const EXPECTED_BY_EVIDENCE: Record<
  SessionEvidence,
  { hasData: boolean | null; signedIn: boolean | null }
> = {
  known_auth_cookie: { hasData: true, signedIn: true },
  no_data: { hasData: false, signedIn: false },
  data_records_only: { hasData: true, signedIn: null },
  unsupported_platform: { hasData: null, signedIn: null },
  lookup_failed: { hasData: null, signedIn: null },
};

/**
 * The data-type names, which are the one place a value could sneak across.
 *
 * Refused if any entry is not a string, because a row rendering
 * `[object Object]` next to a session state is the kind of thing that gets
 * screenshotted. Absent reads as empty: `has_data` that is not `true` has
 * nothing to list, which is a real state and not a missing field.
 */
function readDataTypes(
  row: Record<string, unknown>,
  index: number,
  domain: string,
): readonly string[] {
  const raw = row.data_types ?? row.dataTypes ?? [];
  if (!Array.isArray(raw)) {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` probe ${index} (${domain}) has ` +
        `\`data_types\` = ${JSON.stringify(raw)}, which is not an array of names`,
    );
  }
  const bad = raw.find((entry) => typeof entry !== 'string');
  if (bad !== undefined) {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` probe ${index} (${domain}) lists a data type ` +
        `that is not a name: ${JSON.stringify(bad)} — this field carries WebKit's ` +
        `own type names and nothing else`,
    );
  }
  return raw as string[];
}

/**
 * Read the whole report.
 *
 * An empty `probes` list is accepted and means "nothing was asked about", which
 * is renderable. A non-list is not: that is a contract break and it gets named
 * rather than degraded, because a degraded shape error would render as eight
 * rows making confident claims about accounts the user has.
 *
 * A bare array is accepted as `probes` because a Rust side that drops its
 * wrapper struct is a benign evolution, and the only things lost with it are
 * `probedAtMs`, `store` and `cookieNamesRead` — none of which any verdict reads.
 */
export function parseSessionProbeReport(raw: unknown): SiteSessionReport & { available: true } {
  const envelope: Record<string, unknown> =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(envelope.probes)
      ? (envelope.probes as unknown[])
      : null;

  if (!list) {
    throw new SiteSessionError(
      `\`${SESSION_PROBE_COMMAND}\` returned ${describeShape(raw)}, expected ` +
        `{ probes: [...], probed_at_ms, store, cookie_names_read }`,
    );
  }

  const byDomain = new Map<string, SiteSession>();
  list.forEach((entry, index) => {
    const session = parseSiteSession(entry, index);
    const existing = byDomain.get(session.domain);
    if (existing && (existing.signedIn !== session.signedIn || existing.evidence !== session.evidence)) {
      // Two probes for one domain that *disagree* is the one duplicate worth
      // shouting about: silently keeping either one picks a session state by
      // array order.
      throw new SiteSessionError(
        `\`${SESSION_PROBE_COMMAND}\` reports ${session.domain} twice and disagrees with ` +
          `itself (${existing.evidence}/${JSON.stringify(existing.signedIn)} then ` +
          `${session.evidence}/${JSON.stringify(session.signedIn)}) — the domain is the key`,
      );
    }
    byDomain.set(session.domain, session);
  });

  const probedAtMs = envelope.probed_at_ms ?? envelope.probedAtMs;
  return {
    available: true,
    byDomain,
    probedAtMs: typeof probedAtMs === 'number' ? probedAtMs : 0,
    store: typeof envelope.store === 'string' ? envelope.store : 'unknown',
    cookieNamesRead:
      envelope.cookie_names_read === true || envelope.cookieNamesRead === true,
  };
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
 * `evidence` decides it, with one split: `data_records_only` is two different
 * sentences depending on whether Astral knows a cookie name for the service at
 * all, because "I looked and could not tell" and "I have no way to tell" are
 * not the same admission and the user can act on one of them.
 *
 * There is **no inference about absence** any more. The command answers per
 * domain asked, so a domain missing from the answer is the answer being wrong,
 * and it says so. That line is the one this file previously got wrong: it read
 * absence as `never-opened`, which was a confident claim about the user's own
 * machine made on the strength of a command that had not been asked.
 */
export function sessionVerdict(
  report: SiteSessionReport | null,
  domain: string,
): SiteSessionVerdict {
  if (report === null || !report.available) return 'no-information';

  const session = report.byDomain.get(normalizeSessionDomain(domain));
  if (!session) return 'not-probed';

  switch (session.evidence) {
    case 'known_auth_cookie':
      return 'signed-in';
    case 'no_data':
      return 'signed-out';
    case 'data_records_only':
      // The whole point of `auth_cookie_known`. For seven of the eight
      // services this is `false`, and the honest sentence there is "Astral has
      // no way to tell", not "Astral looked and could not tell".
      return session.authCookieKnown ? 'seen-cannot-tell' : 'cannot-check';
    case 'unsupported_platform':
    case 'lookup_failed':
      return 'no-information';
  }
}

/**
 * The i18n key for a verdict's short sentence — the one the row draws.
 *
 * Short deliberately. The first draft of this copy put the whole argument on
 * the row ("…only that the site stored data on your device, which opening it
 * once does too"), which wrapped to three lines on five of the eight services
 * and recreated, in different words, exactly the wall of repeated text this
 * menu was being cleaned up to remove. The argument did not get shorter; it
 * moved to [`sessionDetailKey`].
 */
export function sessionKey(verdict: SiteSessionVerdict): string {
  return `connectors.session.${verdict.replace(/-/g, '_')}`;
}

/**
 * The i18n key for the full explanation, rendered as the row's tooltip.
 *
 * Nothing is lost by moving it here and the honesty requirement is unchanged:
 * the short line never claims more than the verdict allows, and the reason is
 * one hover away rather than four lines down. `web_session.rs` asks for exactly
 * this on `auth_cookie_known` — "worth showing differently in a tooltip".
 */
export function sessionDetailKey(verdict: SiteSessionVerdict): string {
  return `${sessionKey(verdict)}.detail`;
}

/**
 * How confidently a verdict may be painted.
 *
 * Three tones, not six, because colour carries less than a sentence and a
 * palette with a shade per verdict teaches nothing. What a colour *must* do is
 * keep every "cannot tell" away from the colour `signed-in` uses — which is the
 * entire failure this module exists to prevent, expressed in pixels.
 */
export type SessionTone = 'known' | 'uncertain' | 'none';

export function sessionTone(verdict: SiteSessionVerdict): SessionTone {
  switch (verdict) {
    case 'signed-in':
      return 'known';
    case 'seen-cannot-tell':
    case 'cannot-check':
    case 'no-information':
    case 'not-probed':
      return 'uncertain';
    case 'signed-out':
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

/** The domain set a cached report answered, so a different question refetches. */
let cached: { key: string; promise: Promise<SiteSessionReport> } | null = null;

function cacheKey(domains: readonly string[]): string {
  return [...new Set(domains.map(normalizeSessionDomain))].sort().join(',');
}

/**
 * The session report for these domains, fetched once per menu open.
 *
 * Keyed by the domain set, which is what a query-by-domain command requires: a
 * promise cached under no key at all would answer a question about Netflix with
 * a report that had only been asked about Twitch, and every unasked row would
 * then read `not-probed`.
 *
 * Never cached across opens — a session is exactly the kind of fact that
 * changes while the app runs, and the whole point of the row is to be right
 * about it now. `resetSiteSessions()` is what the menu's reopen calls.
 *
 * This resolves rather than rejects for a missing command, because a build
 * without the Rust side is not a failure the user can fix and a red error box
 * on every open would be noise. It *does* resolve into `available: false` with
 * the parser's sentence for a shape mismatch, so the mismatch still reaches a
 * human in words — carried in `reason`, which the menu renders.
 */
export function siteSessions(domains: readonly string[]): Promise<SiteSessionReport> {
  const key = cacheKey(domains);
  if (cached?.key !== key) {
    cached = {
      key,
      promise: fetchSessions(domains).catch((error: unknown) => {
        cached = null;
        throw error;
      }),
    };
  }
  return cached.promise;
}

async function fetchSessions(domains: readonly string[]): Promise<SiteSessionReport> {
  try {
    // The domains go to Rust exactly as the caller named them. `normalize_domain`
    // on the other side accepts a URL, a host with a port, or a bare domain, and
    // echoes back the normalised form — which is what `byDomain` is keyed by.
    return parseSessionProbeReport(await browserSessionProbe(domains));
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
          `\`${SESSION_PROBE_COMMAND}\` is not registered in this build, ` +
          `so Astral has no way to report sign-in state.`,
      };
    }
    return {
      available: false,
      reason:
        `\`${SESSION_PROBE_COMMAND}\` could not be read: ` +
        `${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Test seam, and the hook the menu's reopen calls. */
export function resetSiteSessions(): void {
  cached = null;
}
