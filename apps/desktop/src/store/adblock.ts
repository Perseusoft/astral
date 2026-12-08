// The global ad-blocking status (#19), mirrored from Rust. One copy for every
// shield and the Settings card. Rust owns it: nothing here decides, it re-reads
// on `adblock:state` events that carry no tab (the switch moved or the lists
// became ready) and after each command.
import { createSignal } from 'solid-js';
import { adblockStatus, onAdblockState, type AdblockStatus } from '../lib/adblock';

const [status, setStatus] = createSignal<AdblockStatus | null>(null);
export const adblockState = status;
export const setAdblockStatus = setStatus;

let started = false;

/** Read the status once and keep it fresh. Safe to call from every consumer. */
export function startAdblockStatus(): void {
  if (started) return;
  started = true;
  void refreshAdblockStatus();
  onAdblockState((e) => {
    if (!e.tabId) void refreshAdblockStatus();
  }).catch(() => {}); // no event bridge (tests): the commands still refresh it
}

export async function refreshAdblockStatus(): Promise<void> {
  try {
    setStatus(await adblockStatus());
  } catch {
    /* keep the last known status */
  }
}

/** Test hook. */
export function resetAdblockStatusForTests(): void {
  started = false;
  setStatus(null);
}
