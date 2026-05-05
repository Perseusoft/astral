import { createSignal } from 'solid-js';
import { secretGet, secretSet } from '../lib/commands';

const LS_KEY = 'astral:session:demoMode';

function readLocalStorage(): boolean {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw === 'true';
  } catch {
    return false;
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
  // Best-effort keychain mirror — silently ignored outside Tauri
  secretSet('session', 'demoMode', String(value)).catch(() => {});
}

export function hydrateDemoMode(): void {
  secretGet('session', 'demoMode')
    .then((keychainVal) => {
      if (keychainVal !== null && keychainVal !== undefined) {
        const keychainBool = keychainVal === 'true';
        if (keychainBool !== demoMode()) {
          setDemoModeSignal(keychainBool);
          writeLocalStorage(keychainBool);
        }
      }
    })
    .catch(() => {});
}

export { demoMode };
