import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { parseEventLine } from '../src/cli/ndjson';
import { RunMapper, failureDetails, mdCode, mdEscape, mdFence } from '../src/model/mapping';
import { fixture, recordingSink, type Call } from './helpers';

function replay(name: string, itemsFor: (id: string) => string[] = (id) => [id], expected: string[] = []) {
  const { sink, calls } = recordingSink();
  const mapper = new RunMapper(sink, itemsFor, expected, { readSource: (f) => readFileSync(f, 'utf8') });
  for (const line of fixture(name).trim().split('\n')) {
    const p = parseEventLine(line);
    if (p.ok) mapper.handle(p.event);
    else mapper.invalid(p.line, p.reason);
  }
  mapper.finish({ code: 1, signal: null });
  return { calls, mapper };
}

const final = (calls: Call[]) => {
  const m = new Map<string, Call>();
  for (const c of calls) if (c.op !== 'output' && c.op !== 'started') m.set(c.item, c);
  return m;
};

describe('RunMapper on a real DevLab run (cdp)', () => {
  const { calls, mapper } = replay('devlab-all-cdp.ndjson');
  const results = final(calls);

  it('maps every test to its final state', () => {
    expect(Object.fromEntries([...results].map(([k, v]) => [k, v.op]))).toEqual({
      'account-requires-login': 'passed',
      'checkout-no-errors': 'failed',
      'forgot-password': 'passed',
      'login-demo': 'passed',
      'store-scenarios': 'passed',
      'wrong-greeting': 'failed',
    });
    expect(calls.filter((c) => c.op === 'started')).toHaveLength(6);
    expect(mapper.runEnd?.exitCode).toBe(1);
    expect(mapper.invalidLines).toBe(0);
  });

  it('keeps durations', () => {
    const p = results.get('login-demo');
    expect(p?.op === 'passed' && p.ms > 0).toBe(true);
  });

  it('turns an expected/actual failure into a diff at the failing expectation', () => {
    const f = results.get('wrong-greeting');
    if (f?.op !== 'failed') throw new Error('not failed');
    const [main, details] = f.msgs;
    expect(main.expected).toBe('Hi, Nobody');
    expect(main.actual).toContain('Hi, Demo User');
    // .astral/tests/wrong-greeting.astral.js:11 → expect.text(…, 'Hi, Nobody')
    expect(main.location?.file).toMatch(/wrong-greeting\.astral\.js$/);
    expect(main.location?.line).toBe(10);
    expect(details.markdown).toBe(true);
    expect(details.text).toContain('Step 2 · Greeting');
    expect(details.text).toContain('URL: `http://127.0.0.1:4555/account`');
    expect(details.text).toContain('DOM excerpt:');
    expect(details.text).toContain('>     - region "Hi, Demo User"');
    expect(details.text).toContain('Report: `/out/wrong-greeting/report.html`');
  });

  it('locates a failure without expected at the expectation it names', () => {
    const f = results.get('checkout-no-errors');
    if (f?.op !== 'failed') throw new Error('not failed');
    expect(f.msgs[0].expected).toBeUndefined();
    expect(f.msgs[0].text).toContain('no new errors');
    expect(f.msgs[0].text).toContain('actual: exception ×1');
    expect(f.msgs[0].location?.line).toBe(5); // await astral.expect.noErrors({waitMs: 1500});
    expect(f.msgs[1].text).toContain('- `POST http://127.0.0.1:4555/api/checkout` → 500');
    expect(f.msgs[1].text).toContain('Target: `button "Pay"`');
  });

  it('writes step lines to the test output, located at the step', () => {
    const lines = calls.filter((c): c is Extract<Call, { op: 'output' }> => c.op === 'output' && c.item === 'wrong-greeting').map((c) => c.text);
    expect(lines.some((t) => /✓ 1\. Sign in \(/.test(t))).toBe(true);
    expect(lines.some((t) => /✗ 2\. Greeting \(.*\) — expect\.text heading nth 0 contains \"Hi, Nobody\"/.test(t))).toBe(true);
    const step2 = calls.find((c) => c.op === 'output' && c.item === 'wrong-greeting' && c.text.includes('2. Greeting'));
    expect(step2?.op === 'output' && step2.loc?.line).toBe(9);
    expect(calls.every((c) => c.op !== 'output' || c.text.endsWith('\r\n'))).toBe(true);
  });

  it('records the report of each test for Open Report', () => {
    expect(mapper.results.get('wrong-greeting')?.reportHtml).toBe('/out/wrong-greeting/report.html');
    expect(mapper.results.get('login-demo')?.status).toBe('passed');
  });
});

describe('RunMapper on a protected env', () => {
  it('skips with the CLI refusal as the reason', () => {
    const { calls } = replay('devlab-smoke-prodlike.ndjson');
    const r = final(calls);
    expect(r.get('account-requires-login')?.op).toBe('passed');
    expect(['forgot-password', 'login-demo', 'store-scenarios'].map((id) => r.get(id)?.op)).toEqual(['skipped', 'skipped', 'skipped']);
    const reason = calls.find((c) => c.op === 'output' && c.item === 'login-demo' && c.text.includes('skipped'));
    expect(reason?.op === 'output' && reason.text).toContain('test login-demo is not marked readOnly and env "prodlike" is protected');
    const start = calls.find((c) => c.op === 'output' && !c.item && c.text.startsWith('▶'));
    expect(start?.op === 'output' && start.text).toContain('[protected]');
  });
});

describe('RunMapper edge cases', () => {
  it('maps one test id to every item that stands for it', () => {
    const { calls } = replay('devlab-smoke-prodlike.ndjson', (id) => [`smoke/${id}`, `ungrouped/${id}`]);
    const r = final(calls);
    expect(r.get('smoke/account-requires-login')?.op).toBe('passed');
    expect(r.get('ungrouped/account-requires-login')?.op).toBe('passed');
  });

  it('errors every test with the run error when the engine is missing', () => {
    const { sink, calls } = recordingSink();
    const m = new RunMapper(sink, (id) => [id], ['a', 'b']);
    const p = parseEventLine(
      JSON.stringify({ type: 'run_end', schemaVersion: 1, ts: 0, status: 'error', exitCode: 3, totals: { tests: 0, passed: 0, failed: 0, skipped: 0, errors: 0 }, durationMs: 1, error: { kind: 'engine', message: 'no browser found', hint: 'install Chrome' } }),
    );
    if (p.ok) m.handle(p.event);
    m.finish({ code: 3, signal: null });
    const errs = calls.filter((c) => c.op === 'errored');
    expect(errs.map((c) => c.op === 'errored' && c.item)).toEqual(['a', 'b']);
    expect(errs[0].op === 'errored' && errs[0].msgs[0].text).toBe('no browser found\n\ninstall Chrome');
  });

  it('errors unfinished tests when the process dies without run_end', () => {
    const { sink, calls } = recordingSink();
    const m = new RunMapper(sink, (id) => [id], ['a']);
    m.finish({ code: null, signal: 'SIGKILL', stderrTail: 'panic' });
    const e = calls.find((c) => c.op === 'errored');
    expect(e?.op === 'errored' && e.msgs[0].text).toContain('was killed (SIGKILL)');
  });

  it('skips unfinished tests after a cancellation', () => {
    const { sink, calls } = recordingSink();
    const m = new RunMapper(sink, (id) => [id], ['a']);
    m.finish({ code: 130, signal: null, cancelled: true });
    expect(calls).toEqual([{ op: 'skipped', item: 'a' }]);
  });

  it('reports a stopped test as skipped, not as a failure', () => {
    const { sink, calls } = recordingSink();
    const m = new RunMapper(sink, (id) => [id], ['a']);
    const p = parseEventLine(JSON.stringify({ type: 'test_end', schemaVersion: 1, ts: 0, testId: 'a', name: 'A', status: 'error', durationMs: 5, steps: [], failure: { kind: 'stopped', message: 'stopped' } }));
    if (p.ok) m.handle(p.event);
    expect(calls.at(-1)).toEqual({ op: 'skipped', item: 'a' });
  });

  it('marks a config error as errored, not failed', () => {
    const { sink, calls } = recordingSink();
    const m = new RunMapper(sink, (id) => [id], ['a']);
    const p = parseEventLine(
      JSON.stringify({ type: 'test_end', schemaVersion: 1, ts: 0, testId: 'a', name: 'A', status: 'error', durationMs: 5, steps: [], failure: { kind: 'config', message: 'credential in keychain', hint: 'use {"env": "ASTRAL_TEST_X_PASSWORD"}' } }),
    );
    if (p.ok) m.handle(p.event);
    const e = calls.find((c) => c.op === 'errored');
    expect(e?.op === 'errored' && e.msgs.map((x) => x.text).join('\n')).toContain('Hint: use');
  });
});

describe('markdown helpers', () => {
  it('escapes untrusted inline text', () => {
    expect(mdEscape('[x](command:evil) <img> *b*')).toBe('\\[x\\](command:evil) \\<img\\> \\*b\\*');
  });
  it('makes inline code its content cannot close', () => {
    expect(mdCode('a`b')).toBe('``a`b``');
    expect(mdCode('`x')).toBe('`` `x ``');
  });
  it('fences content that contains fences', () => {
    const f = mdFence('a ``` b');
    expect(f.startsWith('````text\n')).toBe(true);
    expect(f.endsWith('\n````')).toBe(true);
  });
  it('has no details for a bare failure', () => {
    expect(failureDetails({ kind: 'script', message: 'boom' })).toBeUndefined();
  });
});
