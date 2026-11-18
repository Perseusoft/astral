import { createSignal } from 'solid-js';
import {
  errorReportsDismiss,
  errorReportsGetConsent,
  errorReportsList,
  errorReportsSend,
  errorReportsSetConsent,
  errorReportsView,
  type ErrorReportsConsent,
  type PendingErrorReport,
} from '../lib/commands';
import { isTauri } from '../lib/platform';

/**
 * Error reports (#94): the consent setting and the non-modal notice.
 *
 * Rust stores a report and, when the choice is `ask`, emits
 * `error-reports:pending`. The notice offers Send / Always send / Don't send /
 * View; View shows the exact JSON. Every call is guarded: an older backend, the
 * playground or a browser build has none of these commands, and a report notice
 * must never get in the way of the app.
 */

export const EVENT_PENDING = 'error-reports:pending';

const [pending, setPending] = createSignal<PendingErrorReport[]>([]);
const [consent, setConsentSignal] = createSignal<ErrorReportsConsent | null>(null);
/** The JSON of the report being looked at, or null. */
const [viewing, setViewing] = createSignal<string | null>(null);
const [notice, setNotice] = createSignal<string | null>(null);
/** True after Don't send / a send, until the next report arrives. */
const [hidden, setHidden] = createSignal(false);

export { pending as pendingErrorReports, consent as errorReportsConsent, viewing as errorReportJson, notice as errorReportsNotice };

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
}

/** Send what waits. `always` also switches the choice to `auto`. Resolves with a sentence to show, or null. */
export async function sendPending(always: boolean): Promise<string | null> {
  try {
    if (always) await setConsent('auto');
    const out = await errorReportsSend();
    await refreshErrorReports();
    setHidden(true);
    return out.failed > 0 ? (out.error ?? 'failed') : null;
  } catch (err: unknown) {
    setNotice(String(err));
    return String(err);
  }
}

/** Don't send: delete what waits. The choice stays `ask`. */
export async function dismissPending(): Promise<void> {
  try {
    await errorReportsDismiss();
  } finally {
    setPending([]);
    setHidden(true);
  }
}

export async function viewReport(): Promise<void> {
  const first = pending()[0];
  if (!first) return;
  try {
    setViewing(await errorReportsView(first.id));
  } catch (err: unknown) {
    setViewing(`(could not open the report: ${String(err)})`);
  }
}

export function closeReportView(): void {
  setViewing(null);
}
