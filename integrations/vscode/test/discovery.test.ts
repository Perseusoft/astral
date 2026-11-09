import { describe, expect, it } from 'vitest';

import type { Listing } from '../src/cli/types';
import { buildTree, nodeIds, parseTestHeader, projectRootOf, projectRootOfFile, testNodes } from '../src/model/discovery';
import { devlabListing } from './helpers';

const shape = (l: Listing) => buildTree(l, 'Ungrouped').children.map((c) => [c.label, c.children.map((t) => t.testId)]);

describe('buildTree', () => {
  it('builds project → collection → test from a real listing', () => {
    const l = devlabListing();
    const tree = buildTree(l, 'Ungrouped');
    expect(tree.kind).toBe('project');
    expect(tree.label).toBe('DevLab CI');
    expect(shape(l)).toEqual([
      ['Known failures (evidence of failure output)', ['checkout-no-errors', 'wrong-greeting']],
      ['Smoke', ['account-requires-login', 'forgot-password', 'login-demo', 'store-scenarios']],
    ]);
    const t = testNodes(tree).find((n) => n.testId === 'account-requires-login');
    expect(t?.file).toMatch(/account-requires-login\.astral\.js$/);
    expect(t?.description).toContain('readOnly');
    expect(t?.id).toBe(nodeIds.test(l.project.root, 'smoke', 'account-requires-login'));
  });

  it('puts tests in no collection under Ungrouped, sorted by id, and repeats tests in two collections', () => {
    const l = devlabListing();
    l.collections = [{ id: 'a', name: 'A', tests: ['login-demo'] }, { id: 'b', name: 'B', tests: ['wrong-greeting', 'login-demo'] }];
    expect(shape(l)).toEqual([
      ['A', ['login-demo']],
      ['B', ['wrong-greeting', 'login-demo']],
      ['Ungrouped', ['account-requires-login', 'checkout-no-errors', 'forgot-password', 'store-scenarios']],
    ]);
    const ids = testNodes(buildTree(l)).map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('shows invalid test files and config warnings as errors', () => {
    const l = devlabListing();
    l.invalid = [{ file: '/p/.astral/tests/Bad.astral.js', error: 'no astral-test header' }];
    l.configWarnings = ['envs.x: unknown key'];
    const tree = buildTree(l);
    expect(tree.error).toBe('envs.x: unknown key');
    const bad = tree.children.find((c) => c.kind === 'invalid');
    expect(bad).toMatchObject({ label: 'Bad.astral.js', error: 'no astral-test header' });
  });

  it('a project with no collections has only Ungrouped', () => {
    const l = devlabListing();
    l.collections = [];
    expect(shape(l).map((s) => s[0])).toEqual(['Ungrouped']);
  });
});

describe('paths and headers', () => {
  it('finds the project root of a config or test file', () => {
    expect(projectRootOf('/w/app/.astral/config.json')).toBe('/w/app');
    expect(projectRootOf('C:\\w\\app\\.astral\\config.json')).toBe('C:\\w\\app');
    expect(projectRootOf('/w/app/config.json')).toBeUndefined();
    expect(projectRootOfFile('/w/app/.astral/tests/login.astral.js')).toBe('/w/app');
  });

  it('parses the saved-test header', () => {
    expect(parseTestHeader('/* astral-test {"version":1,"id":"login","name":"Login","readOnly":true} */')).toEqual({ id: 'login', name: 'Login', env: undefined, readOnly: true });
    expect(parseTestHeader('// not a test')).toBeUndefined();
    expect(parseTestHeader('/* astral-test {broken} */')).toBeUndefined();
  });
});
