/**
 * Capability, measured rather than announced.
 *
 * ## The defect class this exists for
 *
 * Two of the browser APIs the Mini TV depends on lie in the same way: they
 * accept the call, resolve the promise, fire the success event — and the thing
 * you asked for does not happen.
 *
 *   - `navigator.requestMediaKeySystemAccess('com.widevine.alpha', …)` can
 *     resolve on a system with no Widevine CDM at all. The failure surfaces
 *     one step later, at `createMediaKeys()`, when the library is actually
 *     loaded. A probe that awaits only the first call reports a false positive.
 *   - `video.webkitSetPresentationMode('picture-in-picture')` in WKWebView
 *     returns without error and fires `webkitpresentationmodechanged` in cases
 *     where no PiP window ever appears.
 *
 * In both cases the honest answer needs a second, independent read: not "did
 * the API agree" but "did the state change". That second read is the whole
 * value, and the shape of it — try, then confirm against a deadline, then
 * classify into three states rather than two — is identical for both. So it
 * lives here once.
 *
 * ## Three states, not a boolean
 *
 * `unsupported` and `announced-but-unusable` are different facts and the UI
 * owes the user different sentences. "This build cannot play Widevine video"
 * is a product limitation. "Your system claims it can and then fails" is a
 * bug report. Collapsing them into `false` throws away the only information
 * that tells the two apart.
 *
 * ## Is this abstraction worth its keep?
 *
 * Barely, and honestly — two call sites, about thirty lines saved. It is here
 * because the *discipline* is the point: a new capability check that imports
 * this file cannot forget the confirm step, and both existing ones had already
 * been written the wrong way once.
 */

/** What a measurement can conclude. */
export type CapabilityVerdict =
  /** The API is not present, or refused outright. Nothing to offer the user. */
  | 'unsupported'
  /**
   * The API said yes and the state never changed. The dangerous case: this is
   * what a naive check reports as success.
   */
  | 'announced-but-unusable'
  /** Confirmed by an independent read of the resulting state. */
  | 'usable';

export interface Measurement<T> {
  verdict: CapabilityVerdict;
  /** Did the announce step resolve without throwing? */
  announced: boolean;
  /** Did the confirm step return true before the deadline? */
  confirmed: boolean;
  /** Whatever the announce step produced, when it produced anything. */
  value?: T;
  /** One diagnostic sentence. Not localised — this goes in logs and reports. */
  detail: string;
}

export interface MeasureOptions<T> {
  /**
   * Ask for the thing. Throwing (or rejecting) means `unsupported` — the API
   * refused, which is an honest answer and the one case where we can believe
   * what we are told.
   *
   * A promise that never settles is bounded by `timeoutMs` and reported as
   * `announced-but-unusable`, not as a refusal: the API accepted the call and
   * then delivered nothing, which is the same fact as a state that never
   * changed. `createMediaKeys()` on a broken CDM really does hang, and an
   * unbounded await here would freeze a probe that runs on a click.
   */
  announce: () => Promise<T> | T;
  /**
   * Independently read whether it happened. Called repeatedly until it returns
   * true or the deadline passes, because the state can land a tick or two
   * after the promise does.
   */
  confirm: (value: T) => Promise<boolean> | boolean;
  /**
   * How long to keep asking. Must be short: this runs in response to a click,
   * and a spinner that outlives the user's patience is its own failure.
   */
  timeoutMs?: number;
  /** Gap between confirm attempts. */
  pollMs?: number;
  /** Injected for tests. Defaults to `Date.now`. */
  now?: () => number;
  /**
   * Injected for tests. Defaults to `setTimeout`.
   *
   * **Must defer at least one macrotask**, even for `ms === 0`. The announce
   * step is raced against `sleep(timeoutMs)`, and a `sleep` that resolves in a
   * microtask would beat an `async` announce that is merely awaiting something
   * — reporting a timeout for a capability that answered instantly. A test
   * fake should advance its clock and then `setTimeout(resolve, 0)`.
   */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_POLL_MS = 50;

/**
 * Run an announce step, then prove it with a confirm step.
 *
 * Note the deliberate asymmetry: a throw from `announce` is believed
 * immediately, while a success from `announce` is believed only after
 * `confirm` agrees. These APIs are reliable about saying no and unreliable
 * about saying yes.
 */
export async function measureCapability<T>(
  options: MeasureOptions<T>,
): Promise<Measurement<T>> {
  const {
    announce,
    confirm,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    pollMs = DEFAULT_POLL_MS,
    now = () => Date.now(),
    sleep = defaultSleep,
  } = options;

  const budget = Math.max(0, timeoutMs);

  let value: T;
  try {
    // Raced, not merely awaited. The promise these APIs hand back can never
    // settle — a CDM that fails to load leaves `createMediaKeys()` pending
    // forever — and an unbounded await would hang a measurement that runs in
    // response to a click.
    const raced = await Promise.race([
      Promise.resolve(announce()).then((resolved) => ({ timedOut: false as const, resolved })),
      sleep(budget).then(() => ({ timedOut: true as const })),
    ]);
    if (raced.timedOut) {
      return {
        verdict: 'announced-but-unusable',
        announced: true,
        confirmed: false,
        detail: `accepted the request and never settled within ${budget}ms`,
      };
    }
    value = raced.resolved;
  } catch (error) {
    return {
      verdict: 'unsupported',
      announced: false,
      confirmed: false,
      detail: `refused at the request: ${describe(error)}`,
    };
  }

  const deadline = now() + budget;
  let attempts = 0;
  for (;;) {
    attempts++;
    let ok = false;
    try {
      ok = await confirm(value);
    } catch (error) {
      // A confirm that throws is a confirm that said no. Reading
      // `document.pictureInPictureElement` cannot throw, but
      // `createMediaKeys()` very much can, and that throw is the measurement.
      return {
        verdict: 'announced-but-unusable',
        announced: true,
        confirmed: false,
        value,
        detail: `announced, then failed when used: ${describe(error)}`,
      };
    }
    if (ok) {
      return {
        verdict: 'usable',
        announced: true,
        confirmed: true,
        value,
        detail: attempts === 1 ? 'confirmed immediately' : `confirmed after ${attempts} reads`,
      };
    }
    if (now() >= deadline) {
      return {
        verdict: 'announced-but-unusable',
        announced: true,
        confirmed: false,
        value,
        detail: `announced, but the state never changed within ${budget}ms (${attempts} reads)`,
      };
    }
    await sleep(pollMs);
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A one-line description of a thrown value, whatever shape it arrived in. */
export function describe(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name && error.name !== 'Error' ? `${error.name}: ` : '';
    return `${name}${error.message || 'no message'}`;
  }
  if (typeof error === 'string') return error;
  if (error === undefined) return 'undefined';
  if (error === null) return 'null';
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}
