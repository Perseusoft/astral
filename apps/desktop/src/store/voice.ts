import { createSignal } from 'solid-js';
import { listen } from '@tauri-apps/api/event';
import { createEdgeTTS, type TTSHandle } from '../lib/tts';
import { defaultTtsVoice, languageDef } from './language';
import { t } from '../i18n';

/**
 * Voice / "talk mode" state.
 *
 * Talk mode = hands-free conversational loop: the mic stays always-listening,
 * each final utterance auto-submits to the agent, and the agent's spoken text
 * response is read back via TTS. STT is the browser's Web Speech API (free,
 * real-time). TTS today is Edge TTS via the gateway (free); the provider is
 * behind a selection so a paid provider (OpenRouter/Gemini) can be added later.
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
const [talkMode, setTalkModeSignal] = createSignal<boolean>(false);
writeLS(LS_TALK, 'false');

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

let current: TTSHandle | null = null;
/** Bumped on every speak()/stopSpeaking() so stale callbacks and watchdogs
 *  from a previous utterance can't clobber the current one. */
let speechGen = 0;

export function stopSpeaking() {
  speechGen++;
  if (current) {
    try { current.stop(); } catch { /* noop */ }
    current = null;
  }
  setIsSpeaking(false);
}

/**
 * Speak `text` via the selected provider. Interrupts any in-flight speech.
 * Falls back to the browser's speechSynthesis if the network TTS fails.
 */
export async function speak(text: string) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return;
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
  };
  // Generous upper bound on how long any utterance can take: ~90ms/char,
  // floor 8s, cap 3 minutes.
  const maxSpeechMs = Math.min(180_000, Math.max(8_000, clean.length * 90));

  const handle = await createEdgeTTS(clean, voiceId());
  if (gen !== speechGen) {
    // Superseded while the audio was being synthesized (user interrupted,
    // or a newer reply arrived). Drop it silently.
    try { handle?.stop(); } catch { /* noop */ }
    return;
  }
  if (handle) {
    current = handle;
    beginSpeaking(maxSpeechMs);
    handle.onEnd(endSpeaking);
    handle.play();
    return;
  }

  // Fallback: Web Speech API synthesis (fully offline, lower quality).
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(clean);
    // Synth voices are selected by language tag, not by Edge voice id.
    u.lang = languageDef().speechLang;
    beginSpeaking(maxSpeechMs);
    u.onend = endSpeaking;
    u.onerror = endSpeaking;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    return;
  }

  // No TTS at all — make sure we never leave the mic gated.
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
