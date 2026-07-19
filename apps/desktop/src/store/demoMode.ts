import { createSignal } from 'solid-js';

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
}

export { demoMode };
