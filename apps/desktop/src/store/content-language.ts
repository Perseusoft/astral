import { createSignal } from 'solid-js';

/**
 * `translate_content` — whether Astral may machine-translate content a service
 * could not serve in the user's language, and what it does per service.
 *
 * The protocol's own preference (`UserPreferences.translate_content` in
 * uadp-core) with the protocol's default: **`ask`**. Not `always`, because
 * translating means sending someone's content to a language model and that is
 * not a default anyone should discover after the fact; not `never`, because a
 * user who chose Spanish should be offered Spanish.
 *
 * The three modes, and what each one means here:
 *
 *   - `never`  — foreign content renders as it came, marked. No model is called.
 *   - `ask`    — same render, plus an offer, made ONCE per service per session
 *                (§19.8 step 3). The user's click is the consent.
 *   - `always` — the gateway translates inline as the data arrives.
 *
 * Session state (which services were already offered, which elevated services
 * the user authorised) is deliberately NOT persisted: an authorisation to send
 * bank content to a model should expire when the app closes, and a notice that
 * is shown once per session is a reminder, not a dismissal to remember forever.
 */

export type TranslateContentMode = 'never' | 'ask' | 'always';

/** The protocol's default. */
export const DEFAULT_TRANSLATE_CONTENT: TranslateContentMode = 'ask';

const LS_KEY = 'astral:translate-content';

export const TRANSLATE_CONTENT_MODES: readonly TranslateContentMode[] = ['never', 'ask', 'always'];

export function resolveTranslateContent(value: string | null | undefined): TranslateContentMode {
  return TRANSLATE_CONTENT_MODES.includes(value as TranslateContentMode)
    ? (value as TranslateContentMode)
    : DEFAULT_TRANSLATE_CONTENT;
}

function read(): TranslateContentMode {
  try {
    return resolveTranslateContent(localStorage.getItem(LS_KEY));
  } catch {
    return DEFAULT_TRANSLATE_CONTENT;
  }
}

const [translateContent, setSignal] = createSignal<TranslateContentMode>(read());

export function setTranslateContent(value: string): void {
  const next = resolveTranslateContent(value);
  setSignal(next);
  try {
    localStorage.setItem(LS_KEY, next);
  } catch {}
}

export { translateContent };

/* ────────────────────────────────────────────────────────────────────
 * Per-session, per-service state
 * ──────────────────────────────────────────────────────────────────── */

const [noticedServices, setNoticedServices] = createSignal<readonly string[]>([]);
const [authorizedElevated, setAuthorizedElevated] = createSignal<readonly string[]>([]);

/**
 * "This service does not offer content in Spanish" — told once per service and
 * session. Returns true the first time and false afterwards, so a caller can use
 * it directly as the condition for showing the notice.
 */
export function shouldNoticeService(serviceId: string): boolean {
  if (noticedServices().includes(serviceId)) return false;
  setNoticedServices((prev) => [...prev, serviceId]);
  return true;
}

/** Reactive: has this service's language notice already been given this session? */
export function serviceNoticed(serviceId: string): boolean {
  return noticedServices().includes(serviceId);
}

/**
 * The user authorised sending this `elevated`-tier service's content to a remote
 * translator (§19.8: privacy before cost). Per service, per session, and never
 * implied by `translate_content: "always"` — a preference set once for
 * everything is not consent for a bank statement.
 */
export function authorizeElevated(serviceId: string): void {
  if (!authorizedElevated().includes(serviceId)) {
    setAuthorizedElevated((prev) => [...prev, serviceId]);
  }
}

export function elevatedAuthorized(serviceId: string): boolean {
  return authorizedElevated().includes(serviceId);
}

/** Test/logout helper: forget every session-scoped decision. */
export function resetContentLanguageSession(): void {
  setNoticedServices([]);
  setAuthorizedElevated([]);
}
