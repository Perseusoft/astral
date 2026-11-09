import { describe, expect, it } from 'vitest';

import { NO_ENV, envForTest, envOptions, envStatusText, protectedRefusal, resolveEnvRef, resolvePickedEnv } from '../src/model/envs';
import { devlabListing } from './helpers';

describe('env picker', () => {
  const l = devlabListing();

  it("lists each test's own env first, then the config envs with protection", () => {
    expect(envOptions(l)).toEqual([
      { name: undefined, protected: false, isConfigDefault: false },
      { name: 'local', baseUrl: 'http://127.0.0.1:4555/', protected: false, isConfigDefault: true },
      { name: 'prodlike', baseUrl: 'http://localhost:4555/', protected: true, isConfigDefault: false },
    ]);
  });

  it('picks the stored env, else the setting, else none', () => {
    expect(resolvePickedEnv(l, 'prodlike', 'local')).toBe('prodlike');
    expect(resolvePickedEnv(l, undefined, 'local')).toBe('local');
    expect(resolvePickedEnv(l, 'gone', ' local ')).toBe('local');
    expect(resolvePickedEnv(l, undefined, 'staging')).toBeUndefined();
    expect(resolvePickedEnv(l, NO_ENV, 'local')).toBeUndefined();
  });

  it('flags protected envs in the status text', () => {
    expect(envStatusText(l, 'prodlike')).toEqual({ env: 'prodlike', protected: true });
    expect(envStatusText(l, undefined)).toEqual({ env: undefined, protected: false });
  });
});

describe('protection', () => {
  const l = devlabListing();
  const test = (id: string) => {
    const t = l.tests.find((x) => x.id === id);
    if (!t) throw new Error(id);
    return t;
  };

  it('treats a URL with a protected origin as protected', () => {
    expect(resolveEnvRef(l, 'http://localhost:4555/account')).toEqual({ name: 'http://localhost:4555/account', protected: true });
    expect(resolveEnvRef(l, 'http://127.0.0.1:4555')).toEqual({ name: 'http://127.0.0.1:4555', protected: false });
    expect(resolveEnvRef(l, undefined)).toBeUndefined();
  });

  it("resolves a test's env like the CLI", () => {
    expect(envForTest(l, 'prodlike', test('login-demo'), false)).toEqual({ name: 'prodlike', protected: true });
    expect(envForTest(l, undefined, test('login-demo'), false)).toEqual({ name: 'local', protected: false });
    const t = { ...test('login-demo'), env: 'prodlike' };
    expect(envForTest(l, undefined, t, false)?.protected).toBe(true);
    expect(envForTest(l, undefined, t, true)).toEqual({ name: 'local', protected: false }); // collection: defaultEnv
  });

  it('mirrors the CLI refusal text', () => {
    expect(protectedRefusal('login-demo', 'prodlike')).toBe(
      'test login-demo is not marked readOnly and env "prodlike" is protected: only tests with "readOnly": true in their header may run on a protected env. Run it on another env, or (if it really changes nothing) save it again with readOnly: true.',
    );
  });
});
