import { createSignal } from 'solid-js';
import {
  errorReportsDismiss,
  errorReportsGetConsent,
  errorReportsList,
  errorReportsSend,
  errorReportsSetConsent,
  errorReportsView,
  type ErrorReportsConsent,
  type ErrorReportsSendOutcome,
  type PendingErrorReport,
} from '../lib/commands';
import { isTauri } from '../lib/platform';

/**
 * Error reports (#94): the consent setting and the non-modal notice.
 *
 * Rust stores a report and, when the choice is `ask`, emits
 * `error-reports:pending`. The notice offers Send / Always send / Don't send /
 * View. View pages through **every** waiting report and shows each one's exact
 * JSON. Send and Don't send name the reports they act on (the ids on screen):
 * a report created after the list was fetched is never sent, or deleted, by a
 * click that did not show it.
 *
 * Every call is guarded: an older backend, the playground or a browser build
 * has none of these commands, and a report notice must never get in the way of
 * the app.
 */

export const EVENT_PENDING = 'error-reports:pending';

const [pending, setPending] = createSignal<PendingErrorReport[]>([]);
const [consent, setConsentSignal] = createSignal<ErrorReportsConsent | null>(null);
/** The JSON of the report being looked at, or null when the viewer is closed. */
const [viewing, setViewing] = createSignal<string | null>(null);
/** Which waiting report the viewer shows. */
const [viewIndex, setViewIndex] = createSignal(0);
/** True after Don't send / a successful send, until the next report arrives. */
const [hidden, setHidden] = createSignal(false);

export { pending as pendingErrorReports, consent as errorReportsConsent, viewing as errorReportJson, viewIndex as errorReportViewIndex };

/** The notice shows only when the choice is `ask` and something waits. */
export function noticeVisible(): boolean {
  return consent() === 'ask' && pending().length > 0 && !hidden();
}

export async function refreshErrorReports(): Promise<void> {
  if (!isTauri()) return;
  try {
    const [list, c] = await Promise.all([errorReportsList(), errorReportsGetConsent()]);
    setPending(list);
    setConsentSignal(c);
  } catch (err: unknown) {
    if (import.meta.env?.DEV) console.warn('[error-reports] unavailable:', err);
  }
}

/** Subscribe to Rust's "reports are waiting" event and ask once now. Returns the unsubscribe. */
export function startErrorReportsWatch(): () => void {
  if (!isTauri()) return () => {};
  let off: (() => void) | undefined;
  let stopped = false;
  void refreshErrorReports();
  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const un = await listen(EVENT_PENDING, () => {
        setHidden(false);
        void refreshErrorReports();
      });
      if (stopped) un();
      else off = un;
    } catch (err: unknown) {
      if (import.meta.env?.DEV) console.warn('[error-reports] no event channel:', err);
    }
  })();
  return () => {
    stopped = true;
    off?.();
  };
}

export async function setConsent(next: ErrorReportsConsent): Promise<void> {
  await errorReportsSetConsent(next);
  setConsentSignal(next);
  if (next === 'never') setPending([]);
  // Switching to `auto` sends what already waits (Rust does it); look again shortly.
  if (next === 'auto') setTimeout(() => void refreshErrorReports(), 1500);
}

/**
 * Send the reports on screen. `always` also switches the choice to `auto`.
 * Resolves with a sentence to show when anything failed, else null; the notice
 * stays visible after a failure (the reports are kept and will be retried).
 */
export async function sendPending(always: boolean): Promise<string | null> {
  const ids = pending().map((r) => r.id);
  if (ids.length === 0) return null;
  try {
    if (always) await errorReportsSetConsent('auto').then(() => setConsentSignal('auto'));
    const out = await errorReportsSend(ids);
    await refreshErrorReports();
    if (out.failed === 0) {
      setHidden(true);
      return null;
    }
    return out.error ?? 'failed';
  } catch (err: unknown) {
    await refreshErrorReports();
    return String(err);
  }
}

/**
 * Don't send: delete the reports on screen. The choice stays `ask`. Resolves
 * with a sentence to show when the delete failed (the notice then stays), else null.
 */
export async function dismissPending(): Promise<string | null> {
  const ids = pending().map((r) => r.id);
  try {
    if (ids.length > 0) await errorReportsDismiss(ids);
  } catch (err: unknown) {
    // Like a failed send: the notice stays, the reports are kept, the caller shows why.
    await refreshErrorReports();
    return String(err);
  }
  await refreshErrorReports();
  setHidden(true);
  return null;
}

async function showAt(index: number): Promise<void> {
  const list = pending();
  if (list.length === 0) return;
  const i = ((index % list.length) + list.length) % list.length;
  try {
    setViewing(await errorReportsView(list[i].id));
    setViewIndex(i);
  } catch (err: unknown) {
    setViewing(`(could not open the report: ${String(err)})`);
    setViewIndex(i);
  }
}

/** Open the viewer on the first waiting report. */
export async function viewReport(): Promise<void> {
  await showAt(0);
}

/** Step through the waiting reports (wraps around). */
export async function viewNext(delta: 1 | -1): Promise<void> {
  await showAt(viewIndex() + delta);
}

export function closeReportView(): void {
  setViewing(null);
  setViewIndex(0);
}

/** Show the notice again (a new report arrived) and, in tests, reset between cases. */
export function showNoticeAgain(): void {
  setHidden(false);
}

/**
 * What a send of one confirmed report amounted to. Success only when Rust says
 * it was sent: `sent === 0 && failed === 0` means the report no longer existed
 * (nothing went anywhere), and anything else is a failure with its error.
 */
export function sendVerdict(out: ErrorReportsSendOutcome): 'sent' | 'gone' | 'failed' {
  if (out.sent >= 1) return 'sent';
  if (out.failed === 0) return 'gone';
  return 'failed';
}
