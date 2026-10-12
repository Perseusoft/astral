/**
 * The window's side of the playback referee.
 *
 * ## Why there is logic here at all
 *
 * Rust holds the canonical answer to "who may play" (`src-tauri/src/pip.rs`),
 * and that is deliberately not negotiable from here. What a *window* still has
 * to get right is the sequencing around it:
 *
 * - Never start a player before the claim comes back granted. A claim that
 *   returns `awaiting_yield` means another surface is still decoding audio, and
 *   starting anyway is the double-audio bug.
 * - When told to yield, actually stop the player *before* reporting that it
 *   stopped. Reporting first and tearing down after is the same bug with extra
 *   steps, and it is the easy mistake to make because `await` reads so
 *   innocently in the other order.
 * - Do not wait forever. If the grant never arrives — because the other
 *   window's renderer is wedged — re-claim. Rust's second-claim path overrides
 *   a holder that is out of time, so a repeated claim is the recovery
 *   mechanism, not a retry loop that papers over one.
 *
 * All three are sequencing rules over an async boundary, which is to say they
 * are exactly the kind of thing that works in a demo and fails under a slow
 * frame. So they live in one class, with the IPC injected, and they are tested
 * against a referee double that enforces the same rules the Rust one does.
 */

/** A surface that can play. Matches `pip::Surface`'s serde names. */
export type Surface = 'main' | 'pip';

/** The answer to a claim. Matches `pip::Claim`'s tagged serde shape. */
export type ClaimResult =
  | { readonly status: 'granted' }
  | { readonly status: 'awaiting_yield'; readonly from: Surface; readonly generation: number };

/** Rust asking this surface to stop playing. Payload of `playback:yield`. */
export interface YieldRequest {
  readonly to: Surface;
  readonly generation: number;
}

/** Everything the gate needs from Tauri, so tests need no Tauri. */
export interface PlaybackTransport {
  claim(surface: Surface): Promise<ClaimResult>;
  confirmYield(surface: Surface, generation: number): Promise<void>;
  release(surface: Surface): Promise<void>;
  /** `playback:yield` — stop playing, then confirm. */
  onYieldRequest(listener: (request: YieldRequest) => void): () => void;
  /** `playback:granted` — you may play now. */
  onGranted(listener: () => void): () => void;
}

export interface PlaybackGateOptions {
  /**
   * Stop this window's player. Must be idempotent: it is called on every yield
   * request, on `stop()`, and on dispose, and a window can be asked to yield
   * something it already stopped.
   *
   * Awaited before the yield is confirmed, so a teardown that returns a promise
   * genuinely delays the other window's grant rather than racing it.
   */
  readonly teardown: () => void | Promise<void>;
  /**
   * How long to wait for `playback:granted` before claiming again. Default
   * matches the Rust-side `YIELD_TIMEOUT_MS` (1500 ms) plus a little slack, so
   * the re-claim lands *after* Rust is willing to override rather than bouncing
   * off the still-in-time path.
   */
  readonly grantTimeoutMs?: number;
  /** Injected so tests do not need real timers. */
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

const DEFAULT_GRANT_TIMEOUT_MS = 1_700;

/**
 * Permission to play, for one window.
 *
 * `canPlay` is the only thing a player should ever consult. It is false until
 * Rust says otherwise and false again the moment Rust asks for the audio back.
 */
export class PlaybackGate {
  readonly #surface: Surface;
  readonly #transport: PlaybackTransport;
  readonly #options: PlaybackGateOptions;
  readonly #unsubscribes: Array<() => void> = [];

  #canPlay = false;
  #awaiting = false;
  #grantTimer: unknown = null;
  /** Resolvers for `request()` calls parked waiting on a grant. */
  #waiters: Array<(granted: boolean) => void> = [];
  #disposed = false;
  /** Counts forced re-claims, so a caller can log or assert on recovery. */
  #reclaims = 0;

  constructor(surface: Surface, transport: PlaybackTransport, options: PlaybackGateOptions) {
    this.#surface = surface;
    this.#transport = transport;
    this.#options = options;

    this.#unsubscribes.push(
      transport.onYieldRequest((request) => {
        void this.#handleYieldRequest(request);
      }),
      transport.onGranted(() => {
        this.#handleGranted();
      }),
    );
  }

  /** May this window's player be running right now? */
  get canPlay(): boolean {
    return this.#canPlay;
  }

  /** Is a claim outstanding, waiting on the other window to stop? */
  get awaitingGrant(): boolean {
    return this.#awaiting;
  }

  get reclaimCount(): number {
    return this.#reclaims;
  }

  /**
   * Ask for permission to play.
   *
   * Resolves `true` once this window may play. Resolves `false` only if the
   * gate is disposed while waiting — there is no other way to be refused
   * permanently, because a holder that will not yield is eventually overridden.
   */
  async request(): Promise<boolean> {
    if (this.#disposed) return false;
    if (this.#canPlay) return true;

    const result = await this.#transport.claim(this.#surface);
    if (this.#disposed) return false;

    if (result.status === 'granted') {
      this.#grant();
      return true;
    }

    this.#awaiting = true;
    this.#armGrantTimer();
    return new Promise<boolean>((resolve) => {
      this.#waiters.push(resolve);
    });
  }

  /** This window has stopped playing of its own accord. */
  async stop(): Promise<void> {
    this.#canPlay = false;
    this.#clearGrantTimer();
    this.#awaiting = false;
    await this.#options.teardown();
    await this.#transport.release(this.#surface);
  }

  /** Drop every listener and refuse any parked `request()`. */
  dispose(): void {
    this.#disposed = true;
    this.#canPlay = false;
    this.#awaiting = false;
    this.#clearGrantTimer();
    for (const off of this.#unsubscribes.splice(0)) off();
    this.#settleWaiters(false);
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  /**
   * Stop, *then* say we stopped.
   *
   * The await is the whole point. Rust transfers ownership on the confirmation,
   * so confirming before the player is actually silent hands the other window a
   * grant while this one is still decoding.
   */
  async #handleYieldRequest(request: YieldRequest): Promise<void> {
    // Revoke permission first, synchronously, so a render that happens during
    // the teardown's microtask cannot see a stale `true`.
    this.#canPlay = false;
    try {
      await this.#options.teardown();
    } finally {
      if (!this.#disposed) {
        await this.#transport.confirmYield(this.#surface, request.generation);
      }
    }
  }

  #handleGranted(): void {
    if (this.#disposed) return;
    this.#grant();
  }

  #grant(): void {
    this.#canPlay = true;
    this.#awaiting = false;
    this.#clearGrantTimer();
    this.#settleWaiters(true);
  }

  #settleWaiters(granted: boolean): void {
    for (const resolve of this.#waiters.splice(0)) resolve(granted);
  }

  /**
   * Re-claim if the grant never arrives.
   *
   * Not a retry for a flaky channel — events are not lossy here. This is the
   * recovery path for a webview whose renderer has stopped running JavaScript
   * while its window still exists, which is the one case the window-destroyed
   * hook cannot see. Rust grants the second claim and closes the wedged window.
   */
  #armGrantTimer(): void {
    const setTimer = this.#options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearGrantTimer();
    this.#grantTimer = setTimer(() => {
      this.#grantTimer = null;
      if (this.#disposed || this.#canPlay || !this.#awaiting) return;
      this.#reclaims += 1;
      void this.#transport.claim(this.#surface).then((result) => {
        if (this.#disposed) return;
        if (result.status === 'granted') {
          this.#grant();
        } else {
          // Still waiting. Rust will override on the next pass.
          this.#armGrantTimer();
        }
      });
    }, this.#options.grantTimeoutMs ?? DEFAULT_GRANT_TIMEOUT_MS);
  }

  #clearGrantTimer(): void {
    if (this.#grantTimer === null) return;
    const clearTimer =
      this.#options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as number));
    clearTimer(this.#grantTimer);
    this.#grantTimer = null;
  }
}
