import { createSignal } from 'solid-js';

const LS_KEY = 'astral:session:demoMode';

/**
 * Demo Mode is OFF by default (owner decision, 27 Nov 2026).
 *
 * A fresh install must not show fake notifications or demo services as if
 * they were the user's own data. Only an explicit stored "true" turns it on;
 * an absent key is a user who never chose, so it reads false. An explicit
 * "true" or "false" is a choice and is kept.
 */
export function readDemoMode(storage: Pick<Storage, 'getItem'> | undefined): boolean {
  try {
    return storage?.getItem(LS_KEY) === 'true';
  } catch {
    return false;
  }
}

function readLocalStorage(): boolean {
  return readDemoMode(typeof localStorage === 'undefined' ? undefined : localStorage);
}

function writeLocalStorage(value: boolean): void {
  try {
    localStorage.setItem(LS_KEY, String(value));
  } catch {}
}

const [demoMode, setDemoModeSignal] = createSignal<boolean>(readLocalStorage());

export function setDemoMode(value: boolean): void {
  setDemoModeSignal(value);
  writeLocalStorage(value);
}

export { demoMode };
