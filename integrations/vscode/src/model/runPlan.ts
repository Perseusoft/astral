// What a Test Explorer request becomes: one or more `astral-test run`
// invocations per project, the tests refused locally (never sent: not
// readOnly on a protected env) and the readOnly tests on a protected env that
// need the user's confirmation first.

import type { ListedTest, Listing } from '../cli/types';
import { envForTest, protectedRefusal } from './envs';

/** What the user asked to run within one project. */
export type Selection =
  | { kind: 'project' }
  | { kind: 'collection'; id: string; exclude?: string[] }
  | { kind: 'test'; id: string };

export type Scope = { kind: 'all' } | { kind: 'collection'; id: string } | { kind: 'tests'; ids: string[] };

export interface Invocation {
  scope: Scope;
  /** `--env`; undefined = the CLI's default for the scope. */
  env?: string;
  /** The test ids this invocation will report on, in run order. */
  tests: string[];
}

export interface Refusal {
  testId: string;
  reason: string;
}

export interface ProtectedRun {
  testId: string;
  env: string;
}

export interface RunPlan {
  invocations: Invocation[];
  /** Not readOnly on a protected env: reported skipped, never sent. */
  refused: Refusal[];
  /** readOnly tests that will run on a protected env: ask first. */
  needsConfirmation: ProtectedRun[];
}

interface Checked {
  runnable: string[];
  refused: Refusal[];
  confirm: ProtectedRun[];
}

function check(listing: Listing, picked: string | undefined, ids: string[], inCollection: boolean): Checked {
  const byId = new Map(listing.tests.map((t) => [t.id, t] as [string, ListedTest]));
  const out: Checked = { runnable: [], refused: [], confirm: [] };
  for (const id of ids) {
    const t = byId.get(id);
    if (!t) {
      out.runnable.push(id); // Unknown to the listing: let the CLI say so.
      continue;
    }
    const env = envForTest(listing, picked, t, inCollection);
    if (env?.protected && !t.readOnly) {
      out.refused.push({ testId: id, reason: protectedRefusal(id, env.name) });
    } else {
      if (env?.protected) out.confirm.push({ testId: id, env: env.name });
      out.runnable.push(id);
    }
  }
  return out;
}

/**
 * Plan a request. `picked` is the project's env from the status bar
 * (undefined = each test's own env / the collection's default).
 */
export function planRun(listing: Listing, selections: Selection[], picked: string | undefined): RunPlan {
  const plan: RunPlan = { invocations: [], refused: [], needsConfirmation: [] };
  const allIds = listing.tests.map((t) => t.id).sort((a, b) => a.localeCompare(b));
  const collections = new Map(listing.collections.map((c) => [c.id, c]));

  const add = (scope: Scope, env: string | undefined, ids: string[], inCollection: boolean, cliSkipsRefused: boolean): void => {
    const c = check(listing, picked ?? env, ids, inCollection);
    plan.needsConfirmation.push(...c.confirm);
    if (c.runnable.length === 0) {
      // Nothing would run: do not start a browser for it.
      plan.refused.push(...c.refused);
      return;
    }
    if (cliSkipsRefused) {
      // A collection / all-tests run: the CLI itself reports the refused ones
      // as skipped, with its own message. They are listed so the results map.
      plan.invocations.push({ scope, env: picked ?? env, tests: ids });
    } else {
      plan.refused.push(...c.refused);
      const runScope: Scope = scope.kind === 'tests' ? { kind: 'tests', ids: c.runnable } : scope;
      plan.invocations.push({ scope: runScope, env: picked ?? env, tests: c.runnable });
    }
  };

  if (selections.some((s) => s.kind === 'project')) {
    add({ kind: 'all' }, undefined, allIds, false, true);
    return plan;
  }

  const covered = new Set<string>();
  const loose: { ids: string[]; env: string | undefined; inCollection: boolean }[] = [];
  const pushLoose = (id: string, env: string | undefined, inCollection: boolean): void => {
    let bucket = loose.find((b) => b.env === env && b.inCollection === inCollection);
    if (!bucket) {
      bucket = { ids: [], env, inCollection };
      loose.push(bucket);
    }
    if (!bucket.ids.includes(id)) bucket.ids.push(id);
  };

  for (const s of selections) {
    if (s.kind !== 'collection') continue;
    const c = collections.get(s.id);
    const ids = c ? c.tests : [];
    const exclude = new Set(s.exclude ?? []);
    if (exclude.size === 0) {
      // A collection runs on the picked env, else the config's defaultEnv.
      add({ kind: 'collection', id: s.id }, undefined, ids, true, true);
      ids.forEach((id) => covered.add(id));
    } else {
      // Part of a collection: its tests by id, keeping the collection's env.
      for (const id of ids) {
        if (exclude.has(id) || covered.has(id)) continue;
        pushLoose(id, picked ?? listing.defaultEnv ?? undefined, true);
        covered.add(id);
      }
    }
  }
  for (const s of selections) {
    if (s.kind !== 'test' || covered.has(s.id)) continue;
    pushLoose(s.id, picked, false);
    covered.add(s.id);
  }
  for (const b of loose) add({ kind: 'tests', ids: b.ids }, b.env, b.ids, b.inCollection, false);
  return plan;
}

export type Engine = 'auto' | 'lite' | 'cdp';

/**
 * The `astral-test run` arguments for an invocation. Only paths, ids and env
 * names: never a credential (those come from ASTRAL_TEST_* in the
 * environment or `.astral/secrets.local.json`, read by the CLI).
 */
export function buildRunArgs(root: string, inv: Invocation, engine: Engine, out: string): string[] {
  const args = ['run', root, '--reporter', 'json', '--out', out];
  if (inv.env) args.push('--env', inv.env);
  if (engine !== 'auto') args.push('--engine', engine);
  if (inv.scope.kind === 'collection') args.push('--collection', inv.scope.id);
  if (inv.scope.kind === 'tests') for (const id of inv.scope.ids) args.push('--test', id);
  return args;
}
