import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { failureLine, findSteps } from '../src/model/location';
import { REPO } from './helpers';

const src = (id: string) => readFileSync(resolve(REPO, `crates/astral-test/fixtures/devlab-ci/.astral/tests/${id}.astral.js`), 'utf8');

describe('findSteps', () => {
  it('finds astral.step calls with their lines, any quote style', () => {
    expect(findSteps(src('login-demo')).map((s) => [s.index, s.name, s.line])).toEqual([
      [1, 'Open the login page', 3],
      [2, 'Sign in', 4],
      [3, 'Sign out', 12],
    ]);
    expect(findSteps("astral.step(\"It's ok\", f)\nastral.step(`T`, g)\nastral.step('a \\'b\\'', h)").map((s) => s.name)).toEqual(["It's ok", 'T', "a 'b'"]);
  });
});

describe('failureLine', () => {
  it('points at the failing expectation in the failing step', () => {
    expect(failureLine(src('wrong-greeting'), { kind: 'assertion', message: '', step: 2, stepName: 'Greeting', assertion: 'text: heading nth 0 contains "Hi, Nobody"', expected: 'Hi, Nobody' })).toBe(10);
    expect(failureLine(src('login-demo'), { kind: 'assertion', message: '', step: 2, stepName: 'Sign in', assertion: 'url: URL contains "/account"', expected: '/account' })).toBe(8);
  });

  it('points at the action on the target', () => {
    expect(failureLine(src('login-demo'), { kind: 'action', message: '', step: 3, stepName: 'Sign out', target: 'button "Sign out"' })).toBe(13);
  });

  it('falls back to the step, by name when the index does not match', () => {
    expect(failureLine(src('login-demo'), { kind: 'script', message: '', step: 7, stepName: 'Sign in' })).toBe(4);
    expect(failureLine(src('login-demo'), { kind: 'timeout', message: '', step: 1 })).toBe(3);
    expect(failureLine(src('login-demo'), { kind: 'script', message: '' })).toBeUndefined();
  });
});
