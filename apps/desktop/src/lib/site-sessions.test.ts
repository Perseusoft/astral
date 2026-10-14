/**
 * The session signal, which is the part of this menu that can lie.
 *
 * Four properties carry the whole file.
 *
 * **Three states must not become two.** `signedIn: null` means Astral cannot
 * read this domain's session, and it arrives alongside `hasData: true` for
 * every site the user has merely *visited* — measured, not assumed: probing the
 * eight services before and after simply opening them, with no sign-ins at all,
 * moved every one from `no_data` to `data_records_only`. Rendering that as
 * signed in would tell a logged-out user they are logged in; rendering it as
 * signed out would tell a logged-in user to sign in again. `mind.rs:817-830` is
 * this project's record of what it costs when two opposite facts share one
 * representation.
 *
 * **The verdict is read off `evidence`, never re-derived.** Rust names the rule
 * it applied. One test per evidence value, asserting the verdict *and* that its
 * copy is distinct, because the five rules are the contract and a sixth
 * inference drawn here would be the second copy that drifts.
 *
 * **Absence is a defect, not a fact about the user's machine.** The command is
 * query-by-domain. A requested domain missing from the answer is the answer
 * being wrong, and it must not read as "you have never opened this".
 *
 * **A disagreeing shape fails with a sentence that names the mismatch.** A
 * missing command degrades to "no information", which the UI states in words; a
 * command that answers with `signed_in: "yes"` is a contract break, and a
 * string read as truthy is precisely how the first property gets violated
 * silently.
 */

import { describe, expect, it } from 'vitest';
import en from '../i18n/en';
import es from '../i18n/es';
import {
  SESSION_EVIDENCE,
  SESSION_PROBE_COMMAND,
  SiteSessionError,
  looksLikeMissingSessionCommand,
  normalizeSessionDomain,
  parseSessionProbeReport,
  parseSiteSession,
  sessionDetailKey,
  sessionKey,
  sessionTone,
  sessionVerdict,
  type SessionEvidence,
  type SiteSession,
  type SiteSessionReport,
  type SiteSessionVerdict,
} from './site-sessions';

/** Every verdict the module can produce. Kept exhaustive by `sessionTone`. */
const ALL_VERDICTS: readonly SiteSessionVerdict[] = [
  'signed-in',
  'seen-cannot-tell',
  'cannot-check',
  'signed-out',
  'no-information',
  'not-probed',
];

/** One probe, as Rust would serialise it, with the evidence's own two states. */
function probe(
  domain: string,
  evidence: SessionEvidence,
  options: { authCookieKnown?: boolean; dataTypes?: string[] } = {},
): Record<string, unknown> {
  const states: Record<SessionEvidence, { has_data: boolean | null; signed_in: boolean | null }> = {
    known_auth_cookie: { has_data: true, signed_in: true },
    no_data: { has_data: false, signed_in: false },
    data_records_only: { has_data: true, signed_in: null },
    unsupported_platform: { has_data: null, signed_in: null },
    lookup_failed: { has_data: null, signed_in: null },
  };
  return {
    domain,
    ...states[evidence],
    evidence,
    data_types: options.dataTypes ?? (states[evidence].has_data ? ['cookies'] : []),
    auth_cookie_known: options.authCookieKnown ?? evidence === 'known_auth_cookie',
  };
}

/** A whole report, the way `browser_session_probe` returns one. */
function report(probes: Record<string, unknown>[]): SiteSessionReport & { available: true } {
  return parseSessionProbeReport({
    probes,
    probed_at_ms: 1_760_000_000_000,
    store: 'default',
    cookie_names_read: true,
  });
}

/* ────────────────────────────────────────────────────────────────────
 * The five evidence values, one at a time
 * ──────────────────────────────────────────────────────────────────── */

describe('every evidence value maps to one verdict, and the five are the contract', () => {
  it('known_auth_cookie is the only route to a positive claim', () => {
    const r = report([probe('crunchyroll.com', 'known_auth_cookie')]);
    expect(sessionVerdict(r, 'crunchyroll.com')).toBe('signed-in');
    expect(sessionTone('signed-in')).toBe('known');
  });

  /**
   * The central case, and the one `auth_cookie_known` splits. Rust knows
   * Crunchyroll's `etp_rt`, looked for it, and did not find it. That is not
   * proof of being signed out: services rename cookies, and a stale table must
   * degrade into ignorance rather than into a wrong answer.
   */
  it('data_records_only with a known cookie name reads as "looked and could not tell"', () => {
    const r = report([probe('crunchyroll.com', 'data_records_only', { authCookieKnown: true })]);
    const verdict = sessionVerdict(r, 'crunchyroll.com');
    expect(verdict).toBe('seen-cannot-tell');
    expect(verdict).not.toBe('signed-in');
    expect(verdict).not.toBe('signed-out');
  });

  /**
   * The distinction the frontend did not have, and the one that covers seven of
   * the eight services. `auth_cookie_known: false` means `signed_in` can never
   * be `true` for this row however signed in the user is — the cookie table has
   * exactly one entry on purpose, because a guessed cookie name is a false
   * positive with nothing behind it. So the honest sentence is "Astral has no
   * way to tell", which is *not* "Astral looked and could not tell".
   */
  it('data_records_only with no known cookie name reads as "no way to tell"', () => {
    const r = report([probe('netflix.com', 'data_records_only', { authCookieKnown: false })]);
    const verdict = sessionVerdict(r, 'netflix.com');
    expect(verdict).toBe('cannot-check');
    expect(verdict).not.toBe('seen-cannot-tell');
    expect(verdict).not.toBe('signed-in');
    expect(verdict).not.toBe('signed-out');
  });

  it('the two data_records_only sentences are different sentences', () => {
    for (const dict of [en, es]) {
      const looked = dict[sessionKey('seen-cannot-tell') as keyof typeof dict];
      const cannot = dict[sessionKey('cannot-check') as keyof typeof dict];
      expect(looked, 'seen-cannot-tell has no copy').toBeTruthy();
      expect(cannot, 'cannot-check has no copy').toBeTruthy();
      expect(cannot).not.toBe(looked);
    }
  });

  /**
   * The one sound negative. No stateful storage at all means a session cookie
   * would have to live somewhere and there is nowhere — and, given that merely
   * visiting a site moves it off `no_data`, it also means the site has not been
   * opened in Astral. Both facts, one sentence, because the evidence is both.
   */
  it('no_data is the one sound negative, and says why it is sound', () => {
    const r = report([probe('max.com', 'no_data')]);
    expect(sessionVerdict(r, 'max.com')).toBe('signed-out');
    expect(sessionTone('signed-out')).toBe('none');
    // The row carries the verdict; the detail carries the argument, which is
    // that a session has to live somewhere and there is nowhere.
    expect(en['connectors.session.signed_out']).toMatch(/nothing stored/i);
    expect(en[sessionDetailKey('signed-out') as keyof typeof en]).toMatch(/nowhere for a session/i);
    expect(es['connectors.session.signed_out']).toMatch(/no hay nada guardado/i);
    expect(es[sessionDetailKey('signed-out') as keyof typeof es]).toMatch(/no hay dónde/i);
  });

  /**
   * A non-macOS build cannot look. Reporting that as `false` would claim a
   * check that never ran, which is why `has_data` is `boolean | null` too.
   */
  it('unsupported_platform and lookup_failed both admit to nothing', () => {
    for (const evidence of ['unsupported_platform', 'lookup_failed'] as const) {
      const r = report([probe('netflix.com', evidence)]);
      expect(sessionVerdict(r, 'netflix.com'), evidence).toBe('no-information');
      const session: SiteSession | undefined = r.byDomain.get('netflix.com');
      expect(session?.hasData, `${evidence} must not claim has_data`).toBeNull();
      expect(session?.signedIn, `${evidence} must not claim signed_in`).toBeNull();
    }
  });

  it('covers every evidence value the contract has, so a new one is not forgotten', () => {
    for (const evidence of SESSION_EVIDENCE) {
      const r = report([probe('a.test', evidence)]);
      const verdict = sessionVerdict(r, 'a.test');
      expect(ALL_VERDICTS, `${evidence} produced ${verdict}`).toContain(verdict);
    }
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Absence, which used to be an inference
 * ──────────────────────────────────────────────────────────────────── */

describe('a query-by-domain answer that skips a domain is broken, not reassuring', () => {
  /**
   * This is the line the reconciliation turned around. The old module read a
   * missing domain as `never-opened` — a confident claim about the user's own
   * machine, made on the strength of a command that had never been asked about
   * it. The command is query-by-domain now, so absence is the answer being
   * wrong, and the row says so.
   */
  it('reads a requested domain missing from the report as a named defect', () => {
    const r = report([probe('netflix.com', 'data_records_only')]);
    const verdict = sessionVerdict(r, 'disneyplus.com');
    expect(verdict).toBe('not-probed');
    expect(verdict).not.toBe('signed-out');
    // And the copy says it is a defect in the probe rather than a fact about
    // the account, in both languages.
    expect(en[sessionKey('not-probed') as keyof typeof en]).toMatch(/answered without this site/i);
    expect(en[sessionDetailKey('not-probed') as keyof typeof en]).toMatch(/defect in the probe/i);
    expect(en[sessionDetailKey('not-probed') as keyof typeof en]).toMatch(/not a fact about your account/i);
    expect(es[sessionKey('not-probed') as keyof typeof es]).toMatch(/sin este sitio/i);
    expect(es[sessionDetailKey('not-probed') as keyof typeof es]).toMatch(/defecto de la sonda/i);
  });

  it('never-opened is gone, and no verdict means "nothing stored" on its own', () => {
    // `evidence: no_data` is both "no storage" and "not signed in", so there is
    // no honest way to render it as one and not the other. The storage half
    // lives in `signed_out`'s sentence.
    expect(ALL_VERDICTS).not.toContain('never-opened' as SiteSessionVerdict);
    expect(en).not.toHaveProperty('connectors.session.never_opened');
    expect(es).not.toHaveProperty('connectors.session.never_opened');
  });

  it('says nothing at all when there is no report', () => {
    expect(sessionVerdict(null, 'netflix.com')).toBe('no-information');
    expect(
      sessionVerdict({ available: false, reason: 'not registered' }, 'netflix.com'),
    ).toBe('no-information');
  });

  it('an unavailable report outranks every guess, whatever the domain', () => {
    for (const domain of ['netflix.com', 'max.com', 'tv.apple.com']) {
      expect(sessionVerdict({ available: false, reason: 'x' }, domain)).toBe('no-information');
    }
  });

  it('matches domains the way the visited-sites store normalises them', () => {
    const r = report([probe('netflix.com', 'known_auth_cookie')]);
    expect(sessionVerdict(r, 'WWW.Netflix.com')).toBe('signed-in');
    expect(sessionVerdict(r, '  netflix.com ')).toBe('signed-in');
    expect(normalizeSessionDomain('WWW.Max.COM')).toBe('max.com');
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Tone and copy
 * ──────────────────────────────────────────────────────────────────── */

describe('colour and copy, for all six verdicts', () => {
  it('never paints an unreadable session with the confirmed colour', () => {
    for (const verdict of ALL_VERDICTS) {
      if (verdict === 'signed-in') continue;
      expect(sessionTone(verdict), `${verdict} is painted as confirmed`).not.toBe('known');
    }
    expect(sessionTone('seen-cannot-tell')).toBe('uncertain');
    expect(sessionTone('cannot-check')).toBe('uncertain');
    expect(sessionTone('no-information')).toBe('uncertain');
    expect(sessionTone('not-probed')).toBe('uncertain');
  });

  it('gives each verdict its own key, and no two share one', () => {
    const keys = ALL_VERDICTS.map(sessionKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('connectors.session.seen_cannot_tell');
    expect(keys).toContain('connectors.session.cannot_check');
    expect(keys).toContain('connectors.session.not_probed');
  });

  /**
   * The row line stays a line.
   *
   * The first draft of this copy put the whole argument on the row — "…only
   * that the site stored data on your device, which opening it once does too"
   * — which wrapped to three lines on five of the eight services and rebuilt,
   * in different words, exactly the wall of repeated text the menu was being
   * cleaned up to remove. 70 characters is roughly what the row's text column
   * fits on one line at the caption size.
   */
  it('keeps every row sentence to one line, with the argument in the detail', () => {
    for (const [name, dict] of [
      ['en', en],
      ['es', es],
    ] as const) {
      for (const verdict of ALL_VERDICTS) {
        const short = dict[sessionKey(verdict) as keyof typeof dict] as string;
        const detail = dict[sessionDetailKey(verdict) as keyof typeof dict] as string;
        expect(short.length, `${name} ${verdict} is ${short.length} chars: "${short}"`)
          .toBeLessThanOrEqual(70);
        expect(detail, `${name} ${verdict} has no detail`).toBeTruthy();
        // Nothing is lost by moving it: the detail is where the reasoning went.
        expect(detail.length, `${name} ${verdict}'s detail is shorter than its row line`)
          .toBeGreaterThan(short.length);
      }
    }
  });

  /** Every verdict is translated, in both languages, and no two say the same. */
  it('translates all six into both languages, with no two identical', () => {
    for (const [name, dict] of [
      ['en', en],
      ['es', es],
    ] as const) {
      const sentences = ALL_VERDICTS.map((verdict) => {
        const key = sessionKey(verdict) as keyof typeof dict;
        const text = dict[key];
        expect(text, `${name} is missing ${key}`).toBeTruthy();
        return text;
      });
      expect(new Set(sentences).size, `${name} repeats a session sentence`).toBe(sentences.length);
    }
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Parsing
 * ──────────────────────────────────────────────────────────────────── */

describe('a probe is read as the contract or not at all', () => {
  it('reads the documented snake_case shape, which is what Rust sends', () => {
    expect(
      parseSiteSession(
        {
          domain: 'Crunchyroll.com',
          has_data: true,
          signed_in: true,
          evidence: 'known_auth_cookie',
          data_types: ['cookies', 'localStorage'],
          auth_cookie_known: true,
        },
        0,
      ),
    ).toEqual({
      domain: 'crunchyroll.com',
      hasData: true,
      signedIn: true,
      evidence: 'known_auth_cookie',
      dataTypes: ['cookies', 'localStorage'],
      authCookieKnown: true,
    });
  });

  it('accepts camelCase too, because serde is one attribute away from it', () => {
    expect(
      parseSiteSession(
        {
          domain: 'netflix.com',
          hasData: true,
          signedIn: null,
          evidence: 'data_records_only',
          dataTypes: ['cookies'],
          authCookieKnown: false,
        },
        0,
      ).evidence,
    ).toBe('data_records_only');
  });

  /**
   * `has_data` is `boolean | null` now, for the same reason `signed_in` always
   * was: a non-macOS build cannot look, and `false` would claim a check that
   * never ran.
   */
  it('carries has_data: null through as null, never as false', () => {
    const session = parseSiteSession(
      { domain: 'a.test', has_data: null, signed_in: null, evidence: 'unsupported_platform' },
      0,
    );
    expect(session.hasData).toBeNull();
    expect(session.hasData).not.toBe(false);
  });

  /**
   * The refusal that must survive every rename. A string `"false"` is truthy,
   * so a tolerant reader would report a signed-out user as signed in. Refused
   * by type, with the field and the value in the message.
   */
  it('refuses a signed_in that is not a boolean, and names it', () => {
    for (const bad of ['yes', 'false', 1, 0, {}]) {
      const run = () =>
        parseSiteSession(
          { domain: 'a.test', has_data: true, signed_in: bad, evidence: 'data_records_only' },
          2,
        );
      expect(run, JSON.stringify(bad)).toThrow(SiteSessionError);
      expect(run, JSON.stringify(bad)).toThrow(/signed_in/);
    }
    expect(() =>
      parseSiteSession(
        { domain: 'a.test', has_data: true, signed_in: 'yes', evidence: 'data_records_only' },
        2,
      ),
    ).toThrow(/neither a boolean nor null/);
  });

  it('refuses a has_data that is not a boolean either, for the same reason', () => {
    const run = () =>
      parseSiteSession(
        { domain: 'a.test', has_data: 'maybe', signed_in: null, evidence: 'data_records_only' },
        0,
      );
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/has_data/);
    expect(run).toThrow(/a\.test/);
  });

  /**
   * `evidence` is the field the verdict is read off, so an unrecognised value
   * cannot be guessed back out of the booleans — that is the derived second
   * copy the reconciliation removed. Named instead, listing what was expected.
   */
  it('refuses an evidence value it does not recognise, listing the five', () => {
    const run = () =>
      parseSiteSession(
        { domain: 'a.test', has_data: true, signed_in: null, evidence: 'probably_signed_in' },
        1,
      );
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/evidence/);
    expect(run).toThrow(/data_records_only/);
  });

  it('refuses a probe with no evidence at all', () => {
    expect(() => parseSiteSession({ domain: 'a.test', has_data: true, signed_in: null }, 0)).toThrow(
      /evidence/,
    );
  });

  /**
   * `evidence` and the two tri-states are three views of one decision, and when
   * they disagree one side of the IPC boundary has moved. The drift is always
   * in the direction that turns a `null` into a claim, so it is named rather
   * than silently resolved in either side's favour.
   */
  it('refuses an evidence that disagrees with the states it implies', () => {
    const run = () =>
      parseSiteSession(
        // "Signed in" with no data anywhere for the cookie to live in.
        { domain: 'a.test', has_data: false, signed_in: true, evidence: 'known_auth_cookie' },
        3,
      );
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/disagree/);

    // And the dangerous direction: `no_data` claiming a `null` session, which
    // would quietly become a "cannot tell" row for a domain holding nothing.
    expect(() =>
      parseSiteSession(
        { domain: 'a.test', has_data: false, signed_in: null, evidence: 'no_data' },
        4,
      ),
    ).toThrow(/disagree/);
  });

  it('refuses a probe with no domain, listing the keys it did find', () => {
    const run = () => parseSiteSession({ has_data: true, evidence: 'no_data' }, 1);
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/has_data/);
    expect(run).toThrow(/probe 1/);
  });

  /** The one field that could carry something other than a name across. */
  it('refuses a data_types entry that is not a name', () => {
    const run = () =>
      parseSiteSession(
        {
          domain: 'a.test',
          has_data: true,
          signed_in: null,
          evidence: 'data_records_only',
          data_types: ['cookies', { name: 'etp_rt', value: 'secret' }],
        },
        0,
      );
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/data_types|not a name/);
  });

  it('names the command in every complaint, so it can be grepped', () => {
    expect(() => parseSiteSession(null, 0)).toThrow(new RegExp(SESSION_PROBE_COMMAND));
    expect(() => parseSessionProbeReport('nope')).toThrow(new RegExp(SESSION_PROBE_COMMAND));
    expect(SESSION_PROBE_COMMAND).toBe('browser_session_probe');
  });
});

describe('the whole report', () => {
  it('reads the wrapper struct, keeping what the probe said about itself', () => {
    const r = parseSessionProbeReport({
      probes: [probe('a.test', 'data_records_only')],
      probed_at_ms: 42,
      store: 'default',
      cookie_names_read: true,
    });
    expect(r.byDomain.get('a.test')?.evidence).toBe('data_records_only');
    expect(r.probedAtMs).toBe(42);
    expect(r.store).toBe('default');
    expect(r.cookieNamesRead).toBe(true);
  });

  /** A store that did not answer says so, and every probe in it is unanswered. */
  it('carries store: unavailable through rather than reading it as empty', () => {
    const r = parseSessionProbeReport({
      probes: [probe('a.test', 'lookup_failed')],
      probed_at_ms: 1,
      store: 'unavailable',
      cookie_names_read: false,
    });
    expect(r.store).toBe('unavailable');
    expect(r.cookieNamesRead).toBe(false);
    expect(sessionVerdict(r, 'a.test')).toBe('no-information');
  });

  /** A Rust side that drops the wrapper is benign; nothing in a verdict reads it. */
  it('accepts a bare array of probes', () => {
    const r = parseSessionProbeReport([probe('a.test', 'no_data')]);
    expect(sessionVerdict(r, 'a.test')).toBe('signed-out');
    expect(r.probedAtMs).toBe(0);
  });

  /** Nothing was asked about — renderable, and not an error. */
  it('accepts an empty probe list', () => {
    expect(parseSessionProbeReport({ probes: [] }).byDomain.size).toBe(0);
  });

  it('refuses a shape that is not a probe list, and describes what came instead', () => {
    expect(() => parseSessionProbeReport(null)).toThrow(/null/);
    expect(() => parseSessionProbeReport({ sessions: [] })).toThrow(/an object/);
    expect(() => parseSessionProbeReport('[]')).toThrow(/a string/);
  });

  /**
   * Two probes for one domain that disagree would otherwise pick a session
   * state by array order, which is the quietest possible way to get this wrong.
   */
  it('refuses two probes for one domain that disagree', () => {
    const run = () =>
      parseSessionProbeReport([
        probe('a.test', 'known_auth_cookie'),
        probe('a.test', 'no_data'),
      ]);
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/twice/);
  });

  it('tolerates a duplicate that agrees with itself', () => {
    const r = parseSessionProbeReport([
      probe('a.test', 'data_records_only'),
      probe('www.a.test', 'data_records_only'),
    ]);
    expect(r.byDomain.size).toBe(1);
  });
});

describe('a missing command is not a failing one', () => {
  it('recognises the ways Tauri says "no such command"', () => {
    for (const text of [
      'Command browser_session_probe not found',
      'not allowed by ACL',
      'unknown command',
      'invoke is not a function',
    ]) {
      expect(looksLikeMissingSessionCommand(new Error(text))).toBe(true);
    }
  });

  /**
   * Kept narrow on purpose: a real backend failure that read as "missing" would
   * be swallowed into a calm "this build cannot report sign-in state" and never
   * reach anyone.
   */
  it('does not mistake a real failure for a missing command', () => {
    for (const text of ['WKWebsiteDataStore timed out', 'permission denied', 'panicked at store.rs']) {
      expect(looksLikeMissingSessionCommand(new Error(text))).toBe(false);
    }
  });
});
