import { createSignal } from 'solid-js';

/**
 * The Welcome / "this is Astral" dialog opens on every fresh session unless the
 * user ticked "Don't show this at startup". Inside one session the user can
 * dismiss it and it stays dismissed until they reload/reopen. We use
 * sessionStorage for that (so every new tab or app launch surfaces it again)
 * and localStorage for the explicit, persistent opt-out.
 *
 * Tour interaction: the tour is offered once, when this dialog closes (see the
 * effect in App.tsx). The checkbox lives inside the dialog, so a user can only
 * tick it after having seen the dialog, which means the tour has already been
 * offered by then. Hiding the dialog therefore never strands a first-time user
 * without the tour offer, and no extra trigger is needed.
 */
const SESSION_KEY = 'astral:welcome-dismissed';
const LEGACY_KEY = 'astral:welcome-dismissed-v2';
export const HIDDEN_KEY = 'astral:welcome-hidden:v1';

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

/** Saved opt-out. If storage cannot be read, behave as before: show. */
function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

function createWelcomeStore() {
  const [hideAtStartup, setHideAtStartup] = createSignal(readHidden());
  const [open, setOpen] = createSignal(!hideAtStartup() && !wasDismissedThisSession());

  function dismiss() {
    setOpen(false);
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* noop */ }
    // Persist the checkbox on every close path.
    try {
      if (hideAtStartup()) localStorage.setItem(HIDDEN_KEY, '1');
      else localStorage.removeItem(HIDDEN_KEY);
    } catch { /* noop */ }
  }

  function show() {
    setHideAtStartup(readHidden());
    setOpen(true);
  }

  return {
    get open() { return open(); },
    /** Checkbox state: true = do not auto-open at startup. */
    get hideAtStartup() { return hideAtStartup(); },
    setHideAtStartup(value: boolean) { setHideAtStartup(value); },
    dismiss,
    show,
  };
}

export const welcomeStore = createWelcomeStore();
