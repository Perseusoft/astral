import { createSignal } from 'solid-js';
import { listen } from '@tauri-apps/api/event';
import { createEdgeTTS, type TTSHandle } from '../lib/tts';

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

const [talkMode, setTalkModeSignal] = createSignal<boolean>(
  typeof window !== 'undefined' && localStorage.getItem(LS_TALK) === 'true',
);
const [isSpeaking, setIsSpeaking] = createSignal(false);
const [voiceId, setVoiceIdSignal] = createSignal<string>(
  (typeof window !== 'undefined' && localStorage.getItem(LS_VOICE)) || 'es-MX-DaliaNeural',
);
const [voiceProvider, setVoiceProviderSignal] = createSignal<VoiceProvider>(
  ((typeof window !== 'undefined' && localStorage.getItem(LS_PROVIDER)) as VoiceProvider) || 'edge',
);

export function setTalkMode(on: boolean) {
  setTalkModeSignal(on);
  if (typeof window !== 'undefined') localStorage.setItem(LS_TALK, String(on));
  if (!on) stopSpeaking();
}
export function setVoiceId(id: string) {
  setVoiceIdSignal(id);
  if (typeof window !== 'undefined') localStorage.setItem(LS_VOICE, id);
}
export function setVoiceProvider(p: VoiceProvider) {
  setVoiceProviderSignal(p);
  if (typeof window !== 'undefined') localStorage.setItem(LS_PROVIDER, p);
}

// ── Speaking ────────────────────────────────────────────────────────────────

let current: TTSHandle | null = null;

export function stopSpeaking() {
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

  const handle = await createEdgeTTS(clean, voiceId());
  if (handle) {
    current = handle;
    setIsSpeaking(true);
    handle.onEnd(() => { setIsSpeaking(false); current = null; });
    handle.play();
    return;
  }

  // Fallback: Web Speech API synthesis (fully offline, lower quality).
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = voiceId().slice(0, 5); // e.g. "es-MX"
    setIsSpeaking(true);
    u.onend = () => setIsSpeaking(false);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }
}

// ── Global agent-response → speak bridge ─────────────────────────────────────
// Runs once at app start. When talk mode is active, the agent's final text
// reply is spoken aloud. Generic filler replies are skipped.
let initialized = false;
export function initVoiceBridge() {
  if (initialized) return;
  initialized = true;
  listen<{ text: string }>('agent:response', (e) => {
    if (!talkMode()) return;
    const t = e.payload?.text;
    if (!t) return;
    if (t.includes('Check the panels') || t === 'Done.') return;
    speak(t);
  }).catch(() => {});
}

export { talkMode, isSpeaking, voiceId, voiceProvider };
