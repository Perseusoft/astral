import { createSignal } from 'solid-js';
import { listen } from '@tauri-apps/api/event';
import { createEdgeTTS, type TTSHandle } from '../lib/tts';
import { defaultTtsVoice, languageDef, stopOnLanguageChange } from './language';
import { TALK_MODE_ENABLED } from '../lib/features';
import { t } from '../i18n';

/**
 * Voice / "talk mode" state.
 *
 * Talk mode = hands-free conversational loop: the mic stays always-listening,
 * each final utterance auto-submits to the agent, and the agent's spoken text
 * response is read back via TTS. STT is the browser's Web Speech API (free,
 * real-time). TTS today is Edge TTS via the gateway (free); the provider is
 * behind a selection so a paid provider (OpenRouter/Gemini) can be added later.
 *
 * Talk mode is withheld from this release behind `TALK_MODE_ENABLED` — see
 * `lib/features.ts` for what that restores and why it is off. Everything below
 * the "Speaking" divider is NOT talk mode: `speak()` and `stopSpeaking()` are
 * this app's single owner of speech, and read-aloud in a panel goes through
 * them. The gate stops short of that line on purpose.
 */

export type VoiceProvider = 'edge';

const LS_TALK = 'astral:talk-mode';
const LS_VOICE = 'astral:tts-voice';
const LS_PROVIDER = 'astral:tts-provider';

function readLS(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLS(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

// Talk mode is intentionally NOT persisted across launches: an always-on mic
// that survives a restart with no user gesture is both surprising and a
// permission trap. The key is cleared on boot so an old `true` can't linger.
const [talkModeSignal, setTalkModeSignal] = createSignal<boolean>(false);
if (TALK_MODE_ENABLED) {
  writeLS(LS_TALK, 'false');
} else {
  // The feature is off, so the preference does not exist in this build — a
  // leftover `astral:talk-mode` from an earlier one is deleted rather than
  // overwritten with `false`. Writing `false` would leave a key that reads
  // like a live setting to the next person who greps for it, and this project
  // has twice shipped state that outlived the feature that wrote it.
  try { localStorage.removeItem(LS_TALK); } catch { /* storage unavailable */ }
}

/**
 * Whether the hands-free loop is active.
 *
 * Gated at the read, not only at the write, so that there is exactly one way
 * for talk mode to be on and `TALK_MODE_ENABLED` dominates it. Every consumer
 * — the input bar's echo guard, the restart-on-language-change effect, the
 * utterance queue, the `agent:response` bridge below — asks this function, so
 * a stale `true` arriving from anywhere (a persisted value, a future deep
 * link, a test) still cannot start the loop.
 */
const talkMode = (): boolean => TALK_MODE_ENABLED && talkModeSignal();

/** The hardcoded default older builds wrote to LS_VOICE. Not a user choice —
 *  it must not outrank the voice-language preference. */
const LEGACY_DEFAULT_VOICE = 'es-MX-DaliaNeural';

function readVoiceOverride(): string | null {
  const stored = readLS(LS_VOICE);
  if (!stored || stored === LEGACY_DEFAULT_VOICE) {
    if (stored) { try { localStorage.removeItem(LS_VOICE); } catch {} }
    return null;
  }
  return stored;
}

const [isSpeaking, setIsSpeaking] = createSignal(false);
/** Explicit user voice choice; when null the active language's default is used. */
const [voiceOverride, setVoiceOverrideSignal] = createSignal<string | null>(readVoiceOverride());
const [voiceProvider, setVoiceProviderSignal] = createSignal<VoiceProvider>(
  (readLS(LS_PROVIDER) as VoiceProvider) || 'edge',
);

/** Reactive: the voice actually used — user override, else language default. */
const voiceId = (): string => voiceOverride() ?? defaultTtsVoice();

export function setTalkMode(on: boolean) {
  // Refused while the feature is withheld. `talkMode()` would mask a stored
  // `true` anyway; refusing here means nothing writes the key either.
  if (!TALK_MODE_ENABLED) return;
  setTalkModeSignal(on);
  writeLS(LS_TALK, String(on));
  if (!on) stopSpeaking();
}
export function setVoiceId(id: string) {
  setVoiceOverrideSignal(id);
  writeLS(LS_VOICE, id);
}
/** Drop the explicit voice choice and follow the language default again. */
export function clearVoiceId() {
  setVoiceOverrideSignal(null);
  try {
    localStorage.removeItem(LS_VOICE);
  } catch {}
}
export function setVoiceProvider(p: VoiceProvider) {
  setVoiceProviderSignal(p);
  writeLS(LS_PROVIDER, p);
}

// ── Speaking ────────────────────────────────────────────────────────────────

/**
 * This module is the ONLY thing in the app that may start speech.
 *
 * It used not to be. Two panels imported `lib/tts` directly and each kept its
 * own `edgeHandle` in a local variable, so `stopSpeaking()` could not see them
 * and neither could each other: change the language mid-sentence and the old
 * utterance carried on underneath the new one, with no way to stop it. Two open
 * panels could talk over each other for the same reason.
 *
 * The fix is ownership, not discipline. `createEdgeTTS` hands out a fresh
 * `Audio` element every call and enforces no singleton — it cannot, it does not
 * know about the others — so exactly one module holds the handle and every
 * caller comes through `speak()`, which stops whatever was speaking before it
 * starts. Progress and end callbacks are parameters here precisely so that a
 * panel that needs them does not have to keep a private handle to get them.
 */
let current: TTSHandle | null = null;
/**
 * The current utterance's own end callback, so an interruption still reports
 * an ending to whoever asked for it. Without this a panel that gets stopped by
 * someone else's `speak()` keeps its "speaking" flag on forever.
 */
let currentOnEnd: (() => void) | null = null;
/** Bumped on every speak()/stopSpeaking() so stale callbacks and watchdogs
 *  from a previous utterance can't clobber the current one. */
let speechGen = 0;

export function stopSpeaking() {
  speechGen++;
  const notify = currentOnEnd;
  currentOnEnd = null;
  if (current) {
    try { current.stop(); } catch { /* noop */ }
    current = null;
  }
  if (typeof window !== 'undefined') {
    // The Web Speech fallback is a second way to make sound and has to be
    // silenced by the same call, or "stop" means "stop one of the two".
    try { window.speechSynthesis?.cancel(); } catch { /* noop */ }
  }
  setIsSpeaking(false);
  if (notify) {
    try { notify(); } catch { /* a caller's cleanup must not break the stop */ }
  }
}

/**
 * Switching language stops whatever is being read.
 *
 * Registered at module load, so it holds for every path that changes the
 * language — the settings row, the voice picker, a future deep link — and not
 * just the one call site anybody remembered to patch.
 */
stopOnLanguageChange(() => stopSpeaking());

/** What a caller can ask of one utterance beyond the words. */
export interface SpeakOptions {
  /** 0..1 as the utterance plays, for a progress bar. */
  onProgress?: (ratio: number) => void;
  /** Fired exactly once: finished, interrupted by another speaker, or failed. */
  onEnd?: () => void;
  /**
   * A voice for this utterance only — the synthesis panel's picker.
   *
   * Omit it and the store resolves the voice the same way it always does:
   * `voiceId()`, which is the user's explicit choice, else the active
   * language's default. That default is the whole reason this is optional. The
   * inline reader used to call `createEdgeTTS(text)` with no voice at all and
   * therefore read Spanish content in the gateway's default English voice,
   * whatever the user had chosen.
   */
  voice?: string;
  /**
   * A platform voice (`SpeechSynthesisVoice.voiceURI`) for the offline
   * fallback, when the caller offers a system-voice picker.
   *
   * Only consulted if Edge TTS could not be reached, which is the only time a
   * system voice speaks at all. Unmatched values are ignored rather than
   * guessed at: `u.lang` already tells the platform which language to pick a
   * voice for, and that is a better default than an English-biased heuristic.
   */
  systemVoiceUri?: string;
}

/**
 * Speak `text` via the selected provider. Interrupts any in-flight speech.
 * Falls back to the browser's speechSynthesis if the network TTS fails.
 */
export async function speak(text: string, opts?: SpeakOptions) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return;
  // Unconditional, and first: it is not possible to start speech here without
  // the previous speech having been stopped.
  stopSpeaking();

  // Failsafe: `isSpeaking` gates the mic (see InputBar's echo guard). If a
  // TTS handle never reports "ended" — blocked autoplay, a decode error, a
  // synth voice that silently dies — the mic would stay muted forever and
  // talk mode would look dead. Every path that sets `isSpeaking(true)` arms
  // this timer; whoever finishes first clears it.
  const gen = ++speechGen;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const beginSpeaking = (maxMs: number) => {
    setIsSpeaking(true);
    watchdog = setTimeout(() => endSpeaking(), maxMs);
  };
  const endSpeaking = () => {
    if (watchdog) { clearTimeout(watchdog); watchdog = undefined; }
    if (gen !== speechGen) return; // a newer utterance owns the state now
    setIsSpeaking(false);
    current = null;
    const notify = currentOnEnd;
    currentOnEnd = null;
    if (notify) {
      try { notify(); } catch { /* a caller's cleanup must not break the end */ }
    }
  };
  // Generous upper bound on how long any utterance can take: ~90ms/char,
  // floor 8s, cap 3 minutes.
  const maxSpeechMs = Math.min(180_000, Math.max(8_000, clean.length * 90));

  // One resolution point for "which voice": the caller's explicit choice, else
  // the user's override, else the active language's default.
  const handle = await createEdgeTTS(clean, opts?.voice ?? voiceId());
  if (gen !== speechGen) {
    // Superseded while the audio was being synthesized (user interrupted,
    // or a newer reply arrived). Drop it silently — and tell the caller, whose
    // UI is sitting there showing "speaking".
    try { handle?.stop(); } catch { /* noop */ }
    try { opts?.onEnd?.(); } catch { /* noop */ }
    return;
  }
  if (handle) {
    current = handle;
    currentOnEnd = opts?.onEnd ?? null;
    beginSpeaking(maxSpeechMs);
    if (opts?.onProgress) handle.onProgress(opts.onProgress);
    handle.onEnd(endSpeaking);
    handle.play();
    return;
  }

  // Fallback: Web Speech API synthesis (fully offline, lower quality).
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(clean);
    // Synth voices are selected by language tag, not by Edge voice id.
    u.lang = languageDef().speechLang;
    if (opts?.systemVoiceUri) {
      const match = window.speechSynthesis
        .getVoices()
        .find((v) => v.voiceURI === opts.systemVoiceUri || v.name === opts.systemVoiceUri);
      if (match) u.voice = match;
    }
    currentOnEnd = opts?.onEnd ?? null;
    beginSpeaking(maxSpeechMs);
    if (opts?.onProgress) {
      // `onboundary` gives a character index into the utterance, which is the
      // only progress signal the synthesis API offers. One utterance rather
      // than a sentence-by-sentence queue: a queue is a second way to have
      // several things speaking, which is the bug this file now exists to
      // prevent.
      const total = clean.length;
      u.onboundary = (e) => {
        if (total > 0) opts.onProgress?.(Math.min(1, e.charIndex / total));
      };
    }
    u.onend = endSpeaking;
    u.onerror = endSpeaking;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    return;
  }

  // No TTS at all — make sure we never leave the mic gated.
  currentOnEnd = opts?.onEnd ?? null;
  endSpeaking();
}

// ── Global agent-response → speak bridge ─────────────────────────────────────
// Runs once at app start. When talk mode is active, the agent's final text
// reply is spoken aloud.
//
// Only the *exact* placeholder strings the backend emits when it has no prose
// to offer are skipped. The previous `includes('Check the panels')` substring
// test also swallowed real answers that happened to mention the panels, which
// made talk mode look mute on perfectly good replies.
const SILENT_FILLERS = new Set([
  'I found some results! Check the panels.',
  "I searched the web but couldn't synthesize a response. Check the results panel!",
  'Done.',
]);

/** Spoken instead of nothing when the agent's only reply is a placeholder. */
function fillerAck(): string {
  return t('voice.filler_ack');
}

let initialized = false;
export function initVoiceBridge() {
  if (initialized) return;
  initialized = true;
  // Nothing to bridge while talk mode is withheld: this listener exists only
  // to read the agent's reply back out loud, which is the loop's second half.
  // Not attaching it at all is one less Tauri subscription per launch, and it
  // keeps "who can make this app speak on its own" at zero for this release.
  // Read-aloud is unaffected — it calls `speak()` directly from the panel.
  if (!TALK_MODE_ENABLED) return;
  listen<{ text?: string; type?: string }>('agent:response', (e) => {
    if (!talkMode()) return;
    // `type: 'components'` payloads carry no prose — nothing to read out.
    // NOTE: named `text`, not `t` — `t` is the translation function.
    const text = e.payload?.text;
    if (!text || !text.trim()) return;
    speak(SILENT_FILLERS.has(text.trim()) ? fillerAck() : text);
  }).catch((err) => {
    console.error('[astral] voice bridge failed to attach:', err);
  });
}

export { talkMode, isSpeaking, voiceId, voiceProvider };
