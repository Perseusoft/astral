import { createSignal } from 'solid-js';
import { isTauri } from '../lib/platform';

/**
 * "What version am I on, and is there a newer one?"
 *
 * ## The shape of the answer
 *
 * Every field here comes from one Rust command, `update_check`, which never
 * throws for a runtime failure: offline, a 502, an unparseable manifest and a
 * platform the release skipped all come back as a *state* alongside the version
 * that is running. That matters because the first half of the question has an
 * answer even when the second half does not, and a thrown error loses both.
 *
 * ## Why there is no dialog
 *
 * Two reasons, one of them structural.
 *
 * The structural one: `plugins.updater.dialog` in `tauri.conf.json` was a Tauri
 * **1** key. The Tauri 2 plugin does not read it and has no built-in prompt at
 * all, so "set dialog: true" was never going to produce one.
 *
 * The chosen one: a modal on launch is how software teaches people to dismiss
 * modals without reading them, and it interrupts the thing they opened the app
 * to do. So the check is quiet — once, a few seconds after launch, after the
 * window has settled — and the only things it can do on its own are put a dot on
 * the settings button and show a small non-modal corner notice
 * (`components/shell/UpdateNotice.tsx`). The offer is also in Settings → General,
 * next to the version number, where it is always visible and never in the way.
 *
 * Nothing here auto-installs. Pre-alpha or not, replacing the running
 * application is the user's decision.
 */

/** Mirrors `UpdateState` in `apps/desktop/src-tauri/src/commands/update.rs`. */
export type UpdateState = 'up_to_date' | 'available' | 'unsupported' | 'error';

export interface AvailableUpdate {
  version: string;
  /**
   * latest.json `notes`: the version's CHANGELOG.md section as Markdown
   * (`### Added\n\n- item`), or a single line (the release commit subject) on
   * older manifests. Render through `parseReleaseNotes` in `lib/whats-new.ts`.
   */
  notes: string | null;
  date: string | null;
}

export interface UpdateStatus {
  current_version: string;
  state: UpdateState;
  available: AvailableUpdate | null;
  detail: string | null;
  /**
   * Installing will ask for the user's password.
   *
   * True only for a Linux `.deb`/`.rpm` install, which the plugin applies with
   * `dpkg -i`/`rpm -U` through `pkexec`. Said before the button is pressed: a
   * password box that arrives unannounced from a browser is a thing people are
   * right to refuse.
   */
  requires_privileges: boolean;
}

/** What the UI is doing, as opposed to what the server said. */
export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'installing';

/**
 * How long after launch the first check runs.
 *
 * Long enough that it is never competing with the first paint, the first agent
 * turn or the welcome dialog, and short enough that it is done before anyone
 * opens Settings.
 */
export const STARTUP_CHECK_DELAY_MS = 8000;

/**
 * The shortest gap between two checks that actually hit the network.
 *
 * The automatic check on launch and a user pressing "Check for updates" go
 * through the same function. Without a floor, a restart loop or an impatient
 * click becomes a request loop against the release host. A user who presses the
 * button explicitly can bypass it — see `checkForUpdate({ force: true })` —
 * because being told "I already checked" when you just asked is worse than one
 * extra request.
 */
export const MIN_CHECK_INTERVAL_MS = 60_000;

const [status, setStatus] = createSignal<UpdateStatus | null>(null);
const [phase, setPhase] = createSignal<UpdatePhase>('idle');
const [progress, setProgress] = createSignal<{ downloaded: number; total: number | null } | null>(
  null,
);
const [lastError, setLastError] = createSignal<string | null>(null);
/** The reason the last install attempt failed. Set by `installUpdate`; a new check clears it. */
const [installErr, setInstallErr] = createSignal<string | null>(null);

/**
 * The version the user pressed "Later" on in the corner notice. In memory only:
 * it lasts until the next launch, and a check that finds a different version
 * shows the notice again.
 */
const [laterVersion, setLaterVersion] = createSignal<string | null>(null);

export { status as updateStatus, phase as updatePhase, progress as updateProgress, lastError as updateError, installErr as installError };

/**
 * True when there is a newer version to offer.
 *
 * This is what the topbar's dot reads. `unsupported` and `error` deliberately do
 * not light it: a user on an RPM build we do not publish for, or whose café wifi
 * ate the request, has nothing to act on and does not need a badge about it.
 */
export const updateAvailable = (): boolean => status()?.state === 'available';

/** True while the corner notice should be on screen: an update is on offer and "Later" was not pressed for it. */
export const updateNoticeVisible = (): boolean => {
  const offered = status()?.state === 'available' ? status()?.available : null;
  return !!offered && offered.version !== laterVersion();
};

/** "Later" on the corner notice: hide it for this version until the next launch. Ignored mid-install. */
export function dismissUpdateNotice(): void {
  if (phase() === 'downloading' || phase() === 'installing') return;
  const offered = status()?.available;
  if (offered) setLaterVersion(offered.version);
}

/** The running version, once known. Empty string until the first check lands. */
export const currentVersion = (): string => status()?.current_version ?? '';

let lastCheckedAt = 0;
let inFlight: Promise<UpdateStatus | null> | null = null;

/** Test seam — drops the rate limit and everything the signals remember. */
export function resetUpdateStore(): void {
  lastCheckedAt = 0;
  inFlight = null;
  setStatus(null);
  setPhase('idle');
  setProgress(null);
  setLastError(null);
  setInstallErr(null);
  setLaterVersion(null);
}

/**
 * The IPC calls, behind a seam so the store can be tested without a Tauri host.
 *
 * `invoke` is imported lazily rather than at module scope because this module is
 * also loaded in a plain browser (the playground, vitest), where
 * `@tauri-apps/api` has no host to talk to.
 */
export interface UpdateBridge {
  check(): Promise<UpdateStatus>;
  install(expectedVersion: string): Promise<void>;
  onProgress(handler: (downloaded: number, total: number | null) => void): Promise<() => void>;
}

let bridge: UpdateBridge | null = null;

/** Install a bridge. Tests pass a fake; `App.tsx` passes the Tauri one. */
export function setUpdateBridge(next: UpdateBridge | null): void {
  bridge = next;
}

/** The real bridge: Tauri IPC. Returns null outside a Tauri host. */
export function tauriUpdateBridge(): UpdateBridge | null {
  if (!isTauri()) return null;
  return {
    async check() {
      const { invoke } = await import('@tauri-apps/api/core');
      return invoke<UpdateStatus>('update_check');
    },
    async install(expectedVersion: string) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('update_install', { expectedVersion });
    },
    async onProgress(handler) {
      const { listen } = await import('@tauri-apps/api/event');
      return listen<{ downloaded: number; total: number | null }>('update://progress', (e) =>
        handler(e.payload.downloaded, e.payload.total ?? null),
      );
    },
  };
}

/**
 * Ask whether there is a newer version.
 *
 * Returns the status, or `null` when there is no host to ask (a browser build)
 * or when the rate limit swallowed the call. Concurrent callers share one
 * request: the launch timer and a user who opened Settings immediately must not
 * produce two.
 */
export function checkForUpdate(options?: { force?: boolean }): Promise<UpdateStatus | null> {
  if (inFlight) return inFlight;
  if (!bridge) return Promise.resolve(null);

  const now = Date.now();
  if (!options?.force && lastCheckedAt > 0 && now - lastCheckedAt < MIN_CHECK_INTERVAL_MS) {
    return Promise.resolve(status());
  }

  // Never overwrite a download or install in progress with `checking`.
  if (phase() === 'idle') setPhase('checking');
  setLastError(null);
  // A new check supersedes an earlier install failure: from here on the error
  // shown (if any) belongs to the check, and Retry must re-check.
  setInstallErr(null);

  inFlight = bridge
    .check()
    .then((next) => {
      lastCheckedAt = Date.now();
      setStatus(next);
      // `detail` is only populated for `unsupported` and `error`, and only
      // `error` is something the user might retry.
      setLastError(next.state === 'error' ? next.detail : null);
      return next;
    })
    .catch((err: unknown) => {
      // Reserved for the command refusing outright — an updater with no
      // endpoints configured. A network failure never lands here.
      setLastError(err instanceof Error ? err.message : String(err));
      return null;
    })
    .finally(() => {
      inFlight = null;
      // A download may have started meanwhile; only undo our own `checking`.
      if (phase() === 'checking') setPhase('idle');
    });

  return inFlight;
}

/**
 * Download, verify and install the version currently on offer, then restart.
 *
 * The version is passed back to Rust so the install can refuse to proceed if the
 * manifest moved on while the dialog was open — the user installs what they were
 * shown or nothing.
 *
 * On success this never returns: the process is replaced. A rejection means it
 * did not happen, and the reason is in `updateError()`.
 */
export async function installUpdate(): Promise<void> {
  const offered = status()?.available;
  if (!bridge || !offered) return;
  if (phase() !== 'idle') return;

  setLastError(null);
  setInstallErr(null);
  setProgress({ downloaded: 0, total: null });
  setPhase('downloading');

  let stop: (() => void) | null = null;
  try {
    stop = await bridge.onProgress((downloaded, total) => {
      setProgress({ downloaded, total });
      if (total !== null && downloaded >= total) setPhase('installing');
    });
    await bridge.install(offered.version);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    setLastError(message);
    setInstallErr(message);
    setPhase('idle');
    setProgress(null);
  } finally {
    stop?.();
  }
}

/**
 * Wire the store to the host and run the one automatic check.
 *
 * Returns a teardown so a remount does not leave a timer behind. Safe to call in
 * a browser: with no Tauri host there is no bridge and nothing happens.
 */
export function startUpdateWatch(): () => void {
  const host = tauriUpdateBridge();
  if (!host) return () => {};
  setUpdateBridge(host);

  const timer = setTimeout(() => {
    void checkForUpdate();
  }, STARTUP_CHECK_DELAY_MS);

  return () => clearTimeout(timer);
}

/** `1.2 MB of 48.0 MB`, or just the bytes so far when the server sent no length. */
export function formatProgress(downloaded: number, total: number | null): string {
  const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;
  return total === null || total <= 0 ? mb(downloaded) : `${mb(downloaded)} / ${mb(total)}`;
}
