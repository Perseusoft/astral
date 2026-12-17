import { createSignal } from 'solid-js';

/**
 * What Astral does with the tabs and panels of the last session on launch (#209).
 *
 *  - `continue` (default): the workspace comes back as it was.
 *  - `fresh`: it does not. Chat messages and notes are still restored, because
 *    they are the user's content rather than a layout; the saved workspace is
 *    still written as usual, so switching back to `continue` is not a loss.
 */
export type StartupMode = 'continue' | 'fresh';
export const STARTUP_MODES: readonly StartupMode[] = ['continue', 'fresh'];
export const STARTUP_KEY = 'astral:startup';

export function parseStartupMode(raw: unknown): StartupMode {
  return raw === 'fresh' ? 'fresh' : 'continue';
}

export function readStartupMode(storage: Pick<Storage, 'getItem'> | undefined): StartupMode {
  try {
    return parseStartupMode(storage?.getItem(STARTUP_KEY));
  } catch {
    return 'continue';
  }
}

const ls = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

const [startupMode, setStartupModeSignal] = createSignal<StartupMode>(readStartupMode(ls()));

export function setStartupMode(mode: StartupMode): void {
  const next = parseStartupMode(mode);
  setStartupModeSignal(next);
  try {
    ls()?.setItem(STARTUP_KEY, next);
  } catch {
    /* noop */
  }
}

export { startupMode };
