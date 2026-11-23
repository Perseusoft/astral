import { createSignal } from 'solid-js';

/**
 * The Welcome / "this is Astral" dialog opens on every fresh session unless the
 * user ticked "Don't show this at startup". Inside one session the user can
 * dismiss it and it stays dismissed until they reload/reopen. We use
 * sessionStorage for that (so every new tab or app launch surfaces it again)
 * and localStorage for the explicit, persistent opt-out.
 *
 * Tour interaction: the tour is offered once per launch when this dialog
 * closes, or at startup when the dialog is hidden and the tour has not been
 * seen (see `createTourOffer` in tour-offer.ts). Hiding the dialog therefore
 * never keeps a newer tour from reaching the user.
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

  function persistHidden() {
    try {
      if (hideAtStartup()) localStorage.setItem(HIDDEN_KEY, '1');
      else localStorage.removeItem(HIDDEN_KEY);
    } catch { /* noop */ }
  }

  function dismiss() {
    setOpen(false);
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch { /* noop */ }
    persistHidden(); // every close path, too
  }

  function show() {
    setHideAtStartup(readHidden());
    setOpen(true);
  }

  return {
    get open() { return open(); },
    /** Checkbox state: true = do not auto-open at startup. */
    get hideAtStartup() { return hideAtStartup(); },
    // Saved right away: the tick must survive the app quitting with the dialog open.
    setHideAtStartup(value: boolean) { setHideAtStartup(value); persistHidden(); },
    dismiss,
    show,
  };
}

export const welcomeStore = createWelcomeStore();
