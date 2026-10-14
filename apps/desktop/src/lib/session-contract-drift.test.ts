/**
 * `lib/site-sessions.ts` checked against the Rust it claims to speak to.
 *
 * ## Why this test exists
 *
 * Because the contract it is guarding is the one that had already drifted once,
 * and expensively. The frontend was written against a command called
 * `site_sessions` that took no arguments and enumerated every domain holding
 * data; what Rust shipped is `browser_session_probe(domains)`, query-by-domain,
 * with a named `evidence` field. Both sides compiled. The symptom would have
 * been a menu confidently telling the user they had never opened Netflix.
 *
 * Nothing in TypeScript can see across an IPC boundary, so the only thing that
 * can catch the next drift is reading the other side's source. `styles/
 * color-scheme.test.ts` set the precedent for a test that reads project files,
 * and `minitv-contract-drift.test.ts` for one that reads a *different layer's*
 * files for exactly this reason.
 *
 * ## What it asserts, and what it deliberately does not
 *
 * It asserts **names**: the command, its one argument, the six payload fields,
 * and the five `evidence` variants — the things a rename silently breaks. It
 * does not try to parse Rust or to re-derive the three-state rule; that rule is
 * tested on the Rust side in `web_session.rs`'s own tests and on this side in
 * `site-sessions.test.ts`, and a third copy here would be the duplication the
 * whole reconciliation removed.
 *
 * It is **inert and loud about it** if the Rust file is not in the tree, rather
 * than passing silently — a skipped guard that looks like a green one is how a
 * contract rots.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SESSION_EVIDENCE, SESSION_PROBE_COMMAND } from './site-sessions';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_SESSION_RS = join(HERE, '../../src-tauri/src/commands/web_session.rs');
const COMMANDS_TS = join(HERE, 'commands.ts');

const rust = existsSync(WEB_SESSION_RS) ? readFileSync(WEB_SESSION_RS, 'utf8') : null;

describe('the session probe contract, read off both sides', () => {
  it('has the Rust side in the tree at all', () => {
    expect(
      rust,
      `${WEB_SESSION_RS} is missing, so every assertion below would pass by ` +
        `asserting nothing. If the Rust command has moved, point this file at it.`,
    ).not.toBeNull();
  });

  /**
   * The command name is what Tauri routes on, and a rename on either side is a
   * rejection at runtime that nothing catches at build time.
   */
  it('names the same command on both sides', () => {
    expect(SESSION_PROBE_COMMAND).toBe('browser_session_probe');
    expect(rust).toMatch(/pub async fn browser_session_probe\s*\(/);
    // And the frontend's wrapper is where every other browser command lives.
    expect(readFileSync(COMMANDS_TS, 'utf8')).toMatch(/invoke<unknown>\('browser_session_probe'/);
  });

  /**
   * The argument, which is the whole difference between this command and the
   * one the frontend was first written against. `domains` is one word, so
   * Tauri's camelCase arg convention and Rust's snake_case agree on it — the
   * assertion is that the parameter exists and is a list, not that it is named
   * conveniently.
   */
  it('takes a list of domains, which is what makes it query-by-domain', () => {
    expect(rust).toMatch(/browser_session_probe\s*\(\s*app:\s*tauri::AppHandle\s*,\s*domains:\s*Vec<String>/s);
    expect(readFileSync(COMMANDS_TS, 'utf8')).toMatch(/\{\s*domains:\s*\[\.\.\.domains\]\s*\}/);
  });

  /**
   * The five evidence variants. `#[serde(rename_all = "snake_case")]` on the
   * enum is what makes the TS strings and the Rust identifiers line up, so the
   * attribute is asserted too — without it the wire format becomes PascalCase
   * and every probe fails the parser at once.
   */
  it('carries the same five evidence variants, snake_cased on the wire', () => {
    expect(rust).toMatch(/#\[serde\(rename_all = "snake_case"\)\]\s*pub enum SessionEvidence/);
    const variants = ['KnownAuthCookie', 'NoData', 'DataRecordsOnly', 'UnsupportedPlatform', 'LookupFailed'];
    for (const variant of variants) {
      expect(rust, `SessionEvidence::${variant} is gone from the Rust side`).toContain(variant);
    }
    // The TS list is the same five, in the same wire spelling.
    expect([...SESSION_EVIDENCE].sort()).toEqual(
      variants.map((v) => v.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()).sort(),
    );
    // And nothing was added on the Rust side that TS would refuse outright.
    const declared = [...(rust ?? '').matchAll(/^\s{4}(\w+),\s*$/gm)]
      .map((m) => m[1]!)
      .filter((name) => variants.includes(name));
    expect(new Set(declared).size).toBe(variants.length);
  });

  /**
   * The payload field names, which are snake_case because `SessionProbe` has no
   * `rename_all` and every other Tauri payload in that crate is snake_case. A
   * `rename_all = "camelCase"` added there would rename all six at once; the
   * parser reads both spellings, so the failure would be silent rather than
   * loud, which is exactly why it is asserted here.
   */
  it('declares the six probe fields the parser reads', () => {
    for (const field of [
      'pub domain: String',
      'pub has_data: Option<bool>',
      'pub signed_in: Option<bool>',
      'pub evidence: SessionEvidence',
      'pub data_types: Vec<String>',
      'pub auth_cookie_known: bool',
    ]) {
      expect(rust, `SessionProbe no longer declares \`${field}\``).toContain(field);
    }
  });

  /** And the report wrapper the frontend unwraps `probes` out of. */
  it('declares the report wrapper, including the fields nothing renders yet', () => {
    for (const field of [
      'pub probes: Vec<SessionProbe>',
      'pub probed_at_ms: u64',
      'pub store: String',
      'pub cookie_names_read: bool',
    ]) {
      expect(rust, `SessionProbeReport no longer declares \`${field}\``).toContain(field);
    }
  });

  /**
   * The tri-states stay tri-states.
   *
   * `Option<bool>` on both fields is the entire design: `None` is "could not
   * look" and `Some(false)` is "looked and found nothing", and a Rust-side
   * change to plain `bool` would collapse them into the two-state answer this
   * module exists to refuse. It would also be invisible here — `false` parses
   * fine — so it is asserted rather than discovered.
   */
  it('keeps has_data and signed_in optional, which is the whole point', () => {
    expect(rust).not.toMatch(/pub has_data: bool\b/);
    expect(rust).not.toMatch(/pub signed_in: bool\b/);
  });

  /**
   * One entry in the auth-cookie table, and the frontend's `cannot-check`
   * verdict is written for a world where that stays roughly true: seven of the
   * eight services cannot produce a positive answer at all. If the table grows
   * a guessed name, the cost is a false "signed in" with nothing behind it.
   *
   * Not asserted as "exactly one" — adding an *observed* name is the documented
   * way to extend it. Asserted as "the warning is still there", because the
   * warning is what keeps the next entry honest.
   */
  it('keeps the warning on the auth-cookie table', () => {
    expect(rust).toMatch(/Only add an entry you have observed/);
    expect(rust).toMatch(/KNOWN_AUTH_COOKIES/);
    expect(rust).toContain('("crunchyroll.com", &["etp_rt"])');
  });

  /**
   * No cookie value crosses the boundary. The frontend has nowhere to put one
   * — `SiteSession` has no field for it — but the guarantee is the Rust side's
   * to keep, and it is worth failing loudly if `.value()` ever appears.
   */
  it('never reads a cookie value on the Rust side', () => {
    expect(rust).not.toMatch(/\.value\(\)/);
  });
});
