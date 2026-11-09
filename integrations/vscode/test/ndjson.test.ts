import { describe, expect, it } from 'vitest';

import { LineSplitter, parseEventLine, parseListing } from '../src/cli/ndjson';
import { devlabListing, fixture } from './helpers';

describe('parseEventLine', () => {
  it('accepts every line of a real astral-test run', () => {
    const lines = fixture('devlab-all-cdp.ndjson').trim().split('\n');
    const parsed = lines.map(parseEventLine);
    expect(parsed.every((p) => p.ok)).toBe(true);
    const types = parsed.map((p) => (p.ok ? p.event.type : ''));
    expect(types[0]).toBe('run_start');
    expect(types.at(-1)).toBe('run_end');
    expect(types.filter((t) => t === 'test_end')).toHaveLength(6);
  });

  it('rejects what is not an event, with why', () => {
    expect(parseEventLine('not json')).toMatchObject({ ok: false, reason: 'not JSON' });
    expect(parseEventLine('[1]')).toMatchObject({ ok: false, reason: 'not an object' });
    expect(parseEventLine('{"type":"hello","schemaVersion":1,"ts":0}')).toMatchObject({ ok: false, reason: 'unknown event type hello' });
    expect(parseEventLine('{"type":"test_start","schemaVersion":1,"ts":0}')).toMatchObject({ ok: false, reason: 'test_start is missing required fields' });
  });

  it('refuses a newer schema version instead of misreading it', () => {
    const p = parseEventLine('{"type":"run_start","schemaVersion":2,"ts":0,"tests":[]}');
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.reason).toContain('unsupported schemaVersion 2');
  });
});

describe('LineSplitter', () => {
  it('reassembles lines split across chunks and drops blank ones', () => {
    const s = new LineSplitter();
    expect(s.push('{"a":1}\n{"b"')).toEqual(['{"a":1}']);
    expect(s.push(':2}\r\n\n{"c":3}')).toEqual(['{"b":2}']);
    expect(s.flush()).toEqual(['{"c":3}']);
    expect(s.flush()).toEqual([]);
  });
});

describe('parseListing', () => {
  it('reads astral-test list --json', () => {
    const l = devlabListing();
    expect(l.project.name).toBe('DevLab CI');
    expect(l.envs.map((e) => [e.name, e.protected])).toEqual([
      ['local', false],
      ['prodlike', true],
    ]);
    expect(l.tests.map((t) => t.id)).toContain('wrong-greeting');
    expect(l.tests.find((t) => t.id === 'account-requires-login')?.readOnly).toBe(true);
  });

  it('fails clearly on garbage or a newer schema', () => {
    expect(() => parseListing('nope')).toThrow(/did not print JSON/);
    expect(() => parseListing('{"schemaVersion":9}')).toThrow(/schemaVersion 9/);
    expect(() => parseListing('{"schemaVersion":1,"project":{"root":"/p","name":"p"},"tests":[{"id":1}],"envs":[],"collections":[]}')).toThrow(/malformed test/);
  });
});
