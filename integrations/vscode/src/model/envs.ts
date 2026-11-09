// Env picker logic and the protected-env rule (#36), without VS Code.
//
// The rule is the CLI's and the app's: on a protected env only tests with
// "readOnly": true run. The extension never offers to run a non-readOnly
// test on a protected env, and asks before running a readOnly one there.

import type { ListedTest, Listing } from '../cli/types';

/** One entry of the env picker. `name: undefined` = no `--env` (each test's own). */
export interface EnvOption {
  name: string | undefined;
  baseUrl?: string;
  protected: boolean;
  /** The config's `defaultEnv`. */
  isConfigDefault: boolean;
}

/** The picker's entries: "each test's own env" first, then the config envs. */
export function envOptions(listing: Listing): EnvOption[] {
  const out: EnvOption[] = [{ name: undefined, protected: false, isConfigDefault: false }];
  for (const e of listing.envs) {
    out.push({ name: e.name, baseUrl: e.baseUrl, protected: e.protected, isConfigDefault: listing.defaultEnv === e.name });
  }
  return out;
}

/** Stored when the user explicitly picked "each test's own env". */
export const NO_ENV = '';

/**
 * The env a project runs against: what the user picked (if it still exists;
 * `NO_ENV` = explicitly none), else the `astral.defaultEnv` setting (if the
 * project has it), else none (each test's own env, as the CLI does without
 * `--env`).
 */
export function resolvePickedEnv(listing: Listing, stored: string | undefined, setting: string | undefined): string | undefined {
  const has = (n: string | undefined): n is string => !!n && listing.envs.some((e) => e.name === n);
  if (stored === NO_ENV) return undefined;
  if (has(stored)) return stored;
  if (has(setting?.trim())) return setting?.trim();
  return undefined;
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export interface ResolvedEnv {
  /** The env name, or the URL when the test names a base URL. */
  name: string;
  protected: boolean;
}

/** An env reference (config name or http(s) URL) → its protection. */
export function resolveEnvRef(listing: Listing, ref: string | undefined | null): ResolvedEnv | undefined {
  if (!ref) return undefined;
  const named = listing.envs.find((e) => e.name === ref);
  if (named) return { name: named.name, protected: named.protected };
  const origin = originOf(ref);
  if (!origin) return { name: ref, protected: false };
  // A URL with the origin of a protected env is protected too (the CLI's rule).
  const prot = listing.envs.some((e) => e.protected && originOf(e.baseUrl) === origin);
  return { name: ref, protected: prot };
}

/**
 * The env a test runs on. In a collection (or with `--env`) every test uses
 * the picked env, else `defaultEnv`; on its own a test uses the picked env,
 * else its own `env`, else `defaultEnv`.
 */
export function envForTest(listing: Listing, picked: string | undefined, test: ListedTest, inCollection: boolean): ResolvedEnv | undefined {
  if (picked) return resolveEnvRef(listing, picked);
  if (inCollection) return resolveEnvRef(listing, listing.defaultEnv);
  return resolveEnvRef(listing, test.env ?? listing.defaultEnv);
}

/** The CLI's refusal text (astral_mcp::project::protected_refusal), mirrored. */
export function protectedRefusal(testId: string, env: string): string {
  return `test ${testId} is not marked readOnly and env ${JSON.stringify(env)} is protected: only tests with "readOnly": true in their header may run on a protected env. Run it on another env, or (if it really changes nothing) save it again with readOnly: true.`;
}

/** The status bar text for a project's env. */
export function envStatusText(listing: Listing, picked: string | undefined): { env: string | undefined; protected: boolean } {
  if (!picked) return { env: undefined, protected: false };
  const r = resolveEnvRef(listing, picked);
  return { env: picked, protected: r?.protected ?? false };
}
