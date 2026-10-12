/**
 * The three settings the player must remember, and nothing else.
 *
 * ## Why volume is persisted and position is not
 *
 * Volume is a property of the user — they set it once for their room and their
 * headphones, and a player that starts at 100% every time is a player that
 * startles them every time. Position is a property of the video, belongs with
 * the video's identity, and persisting it from here would mean this module
 * owning a growing map of urls-to-timestamps with no eviction. When
 * resume-where-you-left-off arrives it belongs next to the watch history, not
 * next to the volume slider.
 *
 * ## Why `localStorage` and not the user profile
 *
 * Deliberately local. `ComponentConfig` and the UserProfile sync across
 * devices, and a volume level is exactly the setting that should *not*: the
 * laptop's comfortable 30% is inaudible on the phone. Same reasoning as
 * `store/language`'s local key, and the same shape — a try/catch around every
 * access, because `localStorage` throws outright in a webview with storage
 * disabled and a throw inside a render kills the panel.
 */

/** Speeds the menu offers. 2× is the ceiling; past it speech stops parsing. */
export const PLAYBACK_RATES: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

export interface PlayerPrefs {
  /** 0–1. */
  volume: number;
  muted: boolean;
  /** One of `PLAYBACK_RATES`. */
  playbackRate: number;
}

export const DEFAULT_PLAYER_PREFS: PlayerPrefs = {
  volume: 1,
  muted: false,
  playbackRate: 1,
};

const LS_KEY = 'astral:minitv-player';

/**
 * Coerce whatever came out of storage into a usable set of preferences.
 *
 * Every field falls back independently. A corrupted `volume` must not cost the
 * user their playback speed, and a file written by a future version with extra
 * keys must still yield the three we know — which is why this reads fields
 * rather than validating a shape.
 *
 * `muted: true` with a non-zero volume is a real and correct state (the user
 * muted without losing their level), so the two are not reconciled.
 */
export function parsePlayerPrefs(raw: unknown): PlayerPrefs {
  if (typeof raw === 'string') {
    try {
      return parsePlayerPrefs(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_PLAYER_PREFS };
    }
  }
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PLAYER_PREFS };
  const record = raw as Record<string, unknown>;

  return {
    volume: clampVolume(record.volume),
    muted: record.muted === true,
    playbackRate: nearestRate(record.playbackRate),
  };
}

/** 0–1, rounded to three places so the stored value stays readable. */
export function clampVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_PLAYER_PREFS.volume;
  return Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
}

/**
 * Snap a stored rate onto the menu.
 *
 * Not merely validated: a rate of 1.3 from an older build should become 1.25,
 * the row the user can see selected, rather than resetting to 1 and losing
 * their intent. An out-of-range rate resets, because `playbackRate = 0` pauses
 * the element in a way the pause button cannot undo and a negative rate throws.
 */
export function nearestRate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_PLAYER_PREFS.playbackRate;
  }
  const min = PLAYBACK_RATES[0]!;
  const max = PLAYBACK_RATES[PLAYBACK_RATES.length - 1]!;
  if (value < min || value > max) return DEFAULT_PLAYER_PREFS.playbackRate;
  return PLAYBACK_RATES.reduce((best, rate) =>
    Math.abs(rate - value) < Math.abs(best - value) ? rate : best,
  );
}

/** Read the remembered preferences. Never throws. */
export function loadPlayerPrefs(): PlayerPrefs {
  try {
    return parsePlayerPrefs(localStorage.getItem(LS_KEY));
  } catch {
    return { ...DEFAULT_PLAYER_PREFS };
  }
}

/** Persist the preferences. Never throws; a failure costs the memory, not the video. */
export function savePlayerPrefs(prefs: PlayerPrefs): void {
  try {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({
        volume: clampVolume(prefs.volume),
        muted: prefs.muted === true,
        playbackRate: nearestRate(prefs.playbackRate),
      }),
    );
  } catch {
    /* storage disabled, quota full, private mode — none of it is fatal here */
  }
}

/** Test seam: drop the remembered preferences. */
export function clearPlayerPrefs(): void {
  try {
    localStorage.removeItem(LS_KEY);
  } catch {}
}

/** The next speed when the user cycles rather than opens the menu. */
export function nextRate(current: number): number {
  const index = PLAYBACK_RATES.indexOf(nearestRate(current));
  return PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length]!;
}

/** `1×`, `1.5×`. One place, so the menu and the button face cannot disagree. */
export function formatRate(rate: number): string {
  return `${Number.isInteger(rate) ? rate : rate}×`;
}
