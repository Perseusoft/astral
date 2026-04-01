import { createSignal } from 'solid-js';

const STORAGE_KEY = 'astral:welcome-dismissed-v2';

function wasAlreadyDismissed(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
}

function createWelcomeStore() {
  const [open, setOpen] = createSignal(!wasAlreadyDismissed());

  function dismiss() {
    setOpen(false);
    try { localStorage.setItem(STORAGE_KEY, '1'); } catch { /* noop */ }
  }

  function show() {
    setOpen(true);
  }

  return {
    get open() { return open(); },
    dismiss,
    show,
  };
}

export const welcomeStore = createWelcomeStore();
