import { describe, expect, it } from 'vitest';

import { buildRunArgs, planRun } from '../src/model/runPlan';
import { devlabListing } from './helpers';

const l = devlabListing();

describe('planRun', () => {
  it('runs the whole project as one invocation', () => {
    const p = planRun(l, [{ kind: 'project' }, { kind: 'test', id: 'login-demo' }], undefined);
    expect(p.invocations).toEqual([{ scope: { kind: 'all' }, env: undefined, tests: [...l.tests.map((t) => t.id)].sort() }]);
    expect(p.refused).toEqual([]);
    expect(p.needsConfirmation).toEqual([]);
  });

  it('runs a collection with --collection and its tests by id once', () => {
    const p = planRun(l, [{ kind: 'collection', id: 'smoke' }, { kind: 'test', id: 'login-demo' }, { kind: 'test', id: 'wrong-greeting' }], 'local');
    expect(p.invocations).toEqual([
      { scope: { kind: 'collection', id: 'smoke' }, env: 'local', tests: ['account-requires-login', 'forgot-password', 'login-demo', 'store-scenarios'] },
      { scope: { kind: 'tests', ids: ['wrong-greeting'] }, env: 'local', tests: ['wrong-greeting'] },
    ]);
  });

  it('runs part of a collection by id on the collection env', () => {
    const p = planRun(l, [{ kind: 'collection', id: 'smoke', exclude: ['login-demo'] }], undefined);
    expect(p.invocations).toEqual([
      { scope: { kind: 'tests', ids: ['account-requires-login', 'forgot-password', 'store-scenarios'] }, env: 'local', tests: ['account-requires-login', 'forgot-password', 'store-scenarios'] },
    ]);
  });

  describe('on a protected env', () => {
    it('never sends a non-readOnly test and asks before a readOnly one', () => {
      const p = planRun(l, [{ kind: 'test', id: 'login-demo' }, { kind: 'test', id: 'account-requires-login' }], 'prodlike');
      expect(p.invocations).toEqual([{ scope: { kind: 'tests', ids: ['account-requires-login'] }, env: 'prodlike', tests: ['account-requires-login'] }]);
      expect(p.refused).toEqual([{ testId: 'login-demo', reason: expect.stringContaining('test login-demo is not marked readOnly and env "prodlike" is protected') }]);
      expect(p.needsConfirmation).toEqual([{ testId: 'account-requires-login', env: 'prodlike' }]);
    });

    it('starts nothing when no test may run there', () => {
      const p = planRun(l, [{ kind: 'test', id: 'login-demo' }], 'prodlike');
      expect(p.invocations).toEqual([]);
      expect(p.refused.map((r) => r.testId)).toEqual(['login-demo']);
      expect(p.needsConfirmation).toEqual([]);
      const c = planRun(l, [{ kind: 'collection', id: 'known-failures' }], 'prodlike');
      expect(c.invocations).toEqual([]);
      expect(c.refused.map((r) => r.testId)).toEqual(['checkout-no-errors', 'wrong-greeting']);
    });

    it('lets a collection run report its refused tests itself, and asks for the readOnly ones', () => {
      const p = planRun(l, [{ kind: 'collection', id: 'smoke' }], 'prodlike');
      expect(p.invocations).toEqual([{ scope: { kind: 'collection', id: 'smoke' }, env: 'prodlike', tests: ['account-requires-login', 'forgot-password', 'login-demo', 'store-scenarios'] }]);
      expect(p.refused).toEqual([]);
      expect(p.needsConfirmation).toEqual([{ testId: 'account-requires-login', env: 'prodlike' }]);
    });

    it("applies to a test's own protected env too", () => {
      const l2 = devlabListing();
      const t = l2.tests.find((x) => x.id === 'login-demo');
      if (t) t.env = 'prodlike';
      const p = planRun(l2, [{ kind: 'test', id: 'login-demo' }], undefined);
      expect(p.invocations).toEqual([]);
      expect(p.refused.map((r) => r.testId)).toEqual(['login-demo']);
    });
  });
});

describe('buildRunArgs', () => {
  it('asks for NDJSON and passes only paths, ids and env names', () => {
    expect(buildRunArgs('/p', { scope: { kind: 'tests', ids: ['a', 'b'] }, env: 'local', tests: ['a', 'b'] }, 'cdp', '/out')).toEqual([
      'run', '/p', '--reporter', 'json', '--out', '/out', '--env', 'local', '--engine', 'cdp', '--test', 'a', '--test', 'b',
    ]);
    expect(buildRunArgs('/p', { scope: { kind: 'collection', id: 'smoke' }, tests: [] }, 'auto', '/out')).toEqual(['run', '/p', '--reporter', 'json', '--out', '/out', '--collection', 'smoke']);
    expect(buildRunArgs('/p', { scope: { kind: 'all' }, tests: [] }, 'lite', '/o')).toEqual(['run', '/p', '--reporter', 'json', '--out', '/o', '--engine', 'lite']);
  });
});
