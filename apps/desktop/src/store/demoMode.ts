import { createSignal } from 'solid-js';

const LS_KEY = 'astral:session:demoMode';

/**
 * Demo Mode is ON by default.
 *
 * Without it the account-scoped UADP services (banking, email, calendar,
 * social) are filtered out of the tool list, so a first-time user asking
 * "show me my inbox" is told to connect an account they have no way to
 * connect yet. Starting in demo means the product demonstrates itself.
 *
 * Only an explicit "false" turns it off — an absent key is a first run,
 * not a choice to disable it.
 */
function readLocalStorage(): boolean {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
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
