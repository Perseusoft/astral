import { createSignal } from 'solid-js';

/**
 * The Welcome / "this is Astral" dialog opens on every fresh session. Inside
 * one session the user can dismiss it and it stays dismissed until they
 * reload/reopen — then it comes back. We use sessionStorage (not local)
 * so every new tab or app launch surfaces the playground welcome again.
 */
const SESSION_KEY = 'astral:welcome-dismissed';
const LEGACY_KEY = 'astral:welcome-dismissed-v2';

function wasDismissedThisSession(): boolean {
  try {
    // Migrate old users: drop the legacy persistent flag so the welcome
    // returns next session instead of being permanently hidden.
    localStorage.removeItem(LEGACY_KEY);
    return sessionStorage.getItem(SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function createWelcomeStore() {
  const [open, setOpen] = createSignal(!wasDismissedThisSession());

  function dismiss() {
    setOpen(false);
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* noop */ }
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
