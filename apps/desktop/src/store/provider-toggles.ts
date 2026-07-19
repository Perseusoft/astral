import { createSignal } from 'solid-js';
import type { ByokProvider } from '../lib/commands';

/**
 * Per-provider enable/disable — independent of the stored key. Disabling a
 * provider hides its models from the picker without deleting the BYOK key,
 * so the user can turn it back on later without re-entering anything.
 */
const STORAGE_KEY = 'astral:disabled-providers';

function readPersisted(): Set<ByokProvider> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

const [disabledProviders, setDisabledProvidersSignal] = createSignal<Set<ByokProvider>>(readPersisted());

export function isProviderEnabled(provider: ByokProvider): boolean {
  return !disabledProviders().has(provider);
}

export function setProviderEnabled(provider: ByokProvider, enabled: boolean): void {
  const next = new Set(disabledProviders());
  if (enabled) next.delete(provider);
  else next.add(provider);
  setDisabledProvidersSignal(next);
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  }
}

export { disabledProviders };
