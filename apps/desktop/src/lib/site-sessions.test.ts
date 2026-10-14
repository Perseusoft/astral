/**
 * The session signal, which is the part of this menu that can lie.
 *
 * Two properties carry the whole file.
 *
 * **Three states must not become two.** `signedIn: null` means Astral cannot
 * read this domain's session, and it arrives alongside `hasData: true` for
 * every site the user has merely *visited* — because visiting once without
 * signing in leaves WebKit data records. Rendering that as signed in would tell
 * a logged-out user they are logged in; rendering it as signed out would tell a
 * logged-in user to sign in again. `mind.rs:817-830` is this project's record of
 * what it costs when two opposite facts share one representation.
 *
 * **A disagreeing shape fails with a sentence that names the mismatch.** The
 * command is being built in parallel and is not in this tree. A missing command
 * degrades to "no information", which the UI states in words; a command that
 * answers with `signedIn: "yes"` is a contract break, and a string read as
 * truthy is precisely how the first property above gets violated silently.
 */

import { describe, expect, it } from 'vitest';
import {
  SITE_SESSIONS_COMMAND,
  SiteSessionError,
  looksLikeMissingSessionCommand,
  normalizeSessionDomain,
  parseSiteSession,
  parseSiteSessions,
  sessionKey,
  sessionTone,
  sessionVerdict,
  type SiteSession,
  type SiteSessionReport,
} from './site-sessions';

function report(sessions: SiteSession[]): SiteSessionReport {
  return { available: true, byDomain: new Map(sessions.map((s) => [s.domain, s])) };
}

/* ────────────────────────────────────────────────────────────────────
 * The verdict
 * ──────────────────────────────────────────────────────────────────── */

describe('the verdict has five words because there are five facts', () => {
  it('says signed in only for an explicit true', () => {
    const r = report([{ domain: 'crunchyroll.com', hasData: true, signedIn: true }]);
    expect(sessionVerdict(r, 'crunchyroll.com')).toBe('signed-in');
    expect(sessionTone('signed-in')).toBe('known');
  });

  /**
   * The central case. `hasData: true` proves the user has been here and proves
   * nothing at all about a session, so the verdict is its own word and is
   * never either of the two it sits between.
   */
  it('refuses to turn "we have data" into a session claim', () => {
    const r = report([{ domain: 'netflix.com', hasData: true, signedIn: null }]);
    const verdict = sessionVerdict(r, 'netflix.com');
    expect(verdict).toBe('seen-cannot-tell');
    expect(verdict).not.toBe('signed-in');
    expect(verdict).not.toBe('signed-out');
  });

  it('never paints an unreadable session with the confirmed colour', () => {
    expect(sessionTone('seen-cannot-tell')).toBe('uncertain');
    expect(sessionTone('seen-cannot-tell')).not.toBe(sessionTone('signed-in'));
    expect(sessionTone('no-information')).toBe('uncertain');
    expect(sessionTone('no-information')).not.toBe(sessionTone('signed-in'));
  });

  it('says signed out only when the command said false', () => {
    const r = report([{ domain: 'netflix.com', hasData: true, signedIn: false }]);
    expect(sessionVerdict(r, 'netflix.com')).toBe('signed-out');
    expect(sessionTone('signed-out')).toBe('none');
  });

  it('calls a domain with no data never-opened, not signed-out', () => {
    const r = report([{ domain: 'netflix.com', hasData: false, signedIn: null }]);
    const verdict = sessionVerdict(r, 'netflix.com');
    expect(verdict).toBe('never-opened');
    // "You are not signed in" is a claim about an account; "nothing is stored"
    // is a claim about this machine. They are not the same sentence.
    expect(verdict).not.toBe('signed-out');
  });

  /**
   * The one inference in the module, pinned here so that changing the command
   * to answer only about domains it was asked for breaks this test rather than
   * the user's reading of their own menu.
   */
  it('treats a domain the report never mentions as never opened', () => {
    expect(sessionVerdict(report([]), 'disneyplus.com')).toBe('never-opened');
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
    const r = report([{ domain: 'netflix.com', hasData: true, signedIn: true }]);
    expect(sessionVerdict(r, 'WWW.Netflix.com')).toBe('signed-in');
    expect(sessionVerdict(r, '  netflix.com ')).toBe('signed-in');
    expect(normalizeSessionDomain('WWW.Max.COM')).toBe('max.com');
  });

  it('gives each verdict its own key, and no two share one', () => {
    const keys = (
      ['signed-in', 'seen-cannot-tell', 'signed-out', 'never-opened', 'no-information'] as const
    ).map(sessionKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('connectors.session.seen_cannot_tell');
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Parsing
 * ──────────────────────────────────────────────────────────────────── */

describe('a record is read as the contract or not at all', () => {
  it('reads the documented shape', () => {
    expect(parseSiteSession({ domain: 'Netflix.com', hasData: true, signedIn: null }, 0)).toEqual({
      domain: 'netflix.com',
      hasData: true,
      signedIn: null,
    });
  });

  it('accepts snake_case, because every other Tauri payload here is', () => {
    expect(
      parseSiteSession({ domain: 'max.com', has_data: true, signed_in: false }, 0),
    ).toEqual({ domain: 'max.com', hasData: true, signedIn: false });
  });

  /**
   * An absent `signedIn` is `null` — "nobody said" is a value the contract has,
   * and a Rust side that has not grown the field is reporting presence
   * honestly rather than breaking.
   */
  it('treats an absent signedIn as "cannot tell", not as false', () => {
    expect(parseSiteSession({ domain: 'a.test', hasData: true }, 0).signedIn).toBeNull();
  });

  /**
   * A string is the dangerous one: `"false"` is truthy, so a tolerant reader
   * would report a signed-out user as signed in. It is refused by type, and the
   * message says which field and what arrived.
   */
  it('refuses a signedIn that is not a boolean, and names it', () => {
    for (const bad of ['yes', 'false', 1, 0, {}]) {
      const run = () => parseSiteSession({ domain: 'a.test', hasData: true, signedIn: bad }, 2);
      expect(run).toThrow(SiteSessionError);
      expect(run).toThrow(/signedIn/);
    }
    expect(() =>
      parseSiteSession({ domain: 'a.test', hasData: true, signedIn: 'yes' }, 2),
    ).toThrow(/neither a boolean nor null/);
  });

  it('refuses a record with no domain, listing the keys it did find', () => {
    const run = () => parseSiteSession({ hasData: true }, 1);
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/hasData/);
    expect(run).toThrow(/entry 1/);
  });

  it('refuses a record with no usable hasData', () => {
    const run = () => parseSiteSession({ domain: 'a.test', hasData: 'maybe' }, 0);
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/hasData/);
    expect(run).toThrow(/a\.test/);
  });

  it('names the command in every complaint, so it can be grepped', () => {
    expect(() => parseSiteSession(null, 0)).toThrow(new RegExp(SITE_SESSIONS_COMMAND));
    expect(() => parseSiteSessions('nope')).toThrow(new RegExp(SITE_SESSIONS_COMMAND));
  });
});

describe('the whole report', () => {
  it('reads a bare array and a wrapped one', () => {
    const rows = [{ domain: 'a.test', hasData: true, signedIn: null }];
    expect(parseSiteSessions(rows).get('a.test')?.hasData).toBe(true);
    expect(parseSiteSessions({ sessions: rows }).get('a.test')?.hasData).toBe(true);
  });

  /** No domain holds data records — true, renderable, and not an error. */
  it('accepts an empty report', () => {
    expect(parseSiteSessions([]).size).toBe(0);
  });

  it('refuses a shape that is not a list, and describes what came instead', () => {
    expect(() => parseSiteSessions(null)).toThrow(/null/);
    expect(() => parseSiteSessions({ domains: [] })).toThrow(/an object/);
    expect(() => parseSiteSessions('[]')).toThrow(/a string/);
  });

  /**
   * Two records for one domain that disagree would otherwise pick a session
   * state by array order, which is the quietest possible way to get this wrong.
   */
  it('refuses two records for one domain that disagree', () => {
    const run = () =>
      parseSiteSessions([
        { domain: 'a.test', hasData: true, signedIn: true },
        { domain: 'a.test', hasData: true, signedIn: false },
      ]);
    expect(run).toThrow(SiteSessionError);
    expect(run).toThrow(/twice/);
  });

  it('tolerates a duplicate that agrees with itself', () => {
    const map = parseSiteSessions([
      { domain: 'a.test', hasData: true, signedIn: null },
      { domain: 'www.a.test', hasData: true, signedIn: null },
    ]);
    expect(map.size).toBe(1);
  });
});

describe('a missing command is not a failing one', () => {
  it('recognises the ways Tauri says "no such command"', () => {
    for (const text of [
      'Command site_sessions not found',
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
