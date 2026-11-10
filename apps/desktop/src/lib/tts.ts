/**
 * Text-to-speech via the gateway's Edge TTS endpoint. Returns an HTMLAudioElement
 * you can play/pause/track progress on. Falls back to Web Speech API if the
 * network call fails (offline, gateway down, etc.).
 */

import { defaultTtsVoice } from '../store/language';

function gatewayUrl(): string {
  // Tauri serves the app at tauri://localhost so window.location.hostname is
  // 'localhost' in BOTH dev and prod. import.meta.env.DEV is the correct flag.
  return (
    (import.meta as any).env.VITE_GATEWAY_URL ||
    (import.meta.env.DEV
      ? 'http://localhost:4030'
      : 'https://astral-gateway.perseusoft.tech')
  );
}

export interface EdgeVoiceMeta {
  id: string;
  lang: string;
  gender: string;
  label: string;
}

let voiceListCache: EdgeVoiceMeta[] | null = null;
/** The gateway's own default, learned from /v1/tts/voices. Only used when the
 *  active voice language has no voice of its own. */
let gatewayDefaultVoice: string | null = null;

export async function listEdgeVoices(): Promise<EdgeVoiceMeta[]> {
  if (voiceListCache) return voiceListCache;
  try {
    const res = await fetch(`${gatewayUrl()}/v1/tts/voices`);
    if (!res.ok) return [];
    const data = await res.json();
    voiceListCache = data.voices ?? [];
    if (data.default) gatewayDefaultVoice = data.default;
    return voiceListCache!;
  } catch {
    return [];
  }
}

/** The voice Astral speaks with by default: driven by the voice-language
 *  preference (Settings → General), with the gateway default as a fallback. */
export function getDefaultEdgeVoice(): string {
  return defaultTtsVoice() || gatewayDefaultVoice || 'en-US-AriaNeural';
}

/**
 * Fetch synthesized audio as a Blob URL. Caller is responsible for revoking.
 */
export async function synthesizeEdge(text: string, voice?: string): Promise<string> {
  const { gatewayFetch } = await import('./gateway-fetch');
  const { gatewayRefusalMessage } = await import('./gateway-refusal');
  const res = await gatewayFetch(`${gatewayUrl()}/v1/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice }),
  });
  if (!res.ok) {
    throw new Error((await gatewayRefusalMessage(res)) ?? `TTS gateway error: ${res.status}`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export interface TTSHandle {
  play(): void;
  pause(): void;
  stop(): void;
  readonly duration: number;   // seconds
  readonly currentTime: number; // seconds
  readonly paused: boolean;
  onProgress(cb: (ratio: number) => void): () => void;
  onEnd(cb: () => void): () => void;
}

/**
 * Create a TTS handle that plays via Edge TTS (HTMLAudio). On failure,
 * returns null — caller can fall back to Web Speech.
 */
export async function createEdgeTTS(text: string, voice?: string): Promise<TTSHandle | null> {
  let url: string;
  try {
    url = await synthesizeEdge(text, voice);
  } catch (e) {
    console.warn('[tts] Edge synth failed, caller should fall back:', (e as Error).message);
    return null;
  }

  const audio = new Audio(url);
  audio.preload = 'auto';

  const progressListeners = new Set<(r: number) => void>();
  const endListeners = new Set<() => void>();

  // Every termination path funnels through here exactly once, so listeners
  // can't miss the end and the blob URL is never leaked or double-revoked.
  let ended = false;
  const fireEnd = () => {
    if (ended) return;
    ended = true;
    endListeners.forEach(cb => cb());
    URL.revokeObjectURL(url);
  };

  audio.addEventListener('timeupdate', () => {
    if (audio.duration && isFinite(audio.duration)) {
      const r = Math.min(1, audio.currentTime / audio.duration);
      progressListeners.forEach(cb => cb(r));
    }
  });
  audio.addEventListener('ended', fireEnd);
  audio.addEventListener('error', fireEnd);

  return {
    // A rejected play() (blocked autoplay, no output device) fires neither
    // 'ended' nor 'error'. Callers gate the microphone on "is speaking", so
    // swallowing this would mute the mic forever — report it as an end.
    play() {
      audio.play().catch((e) => {
        console.warn('[tts] playback was blocked:', (e as Error)?.message);
        fireEnd();
      });
    },
    pause() { audio.pause(); },
    /**
     * Stop for good.
     *
     * Routed through `fireEnd` for two reasons. It revokes the blob URL —
     * `pause(); currentTime = 0;` left one alive for the whole session, one per
     * utterance, and a reading session is hundreds. And it tells the listeners
     * that this utterance is over: an interruption IS an ending as far as
     * anyone waiting on it is concerned, and a handle that stays silent when
     * stopped leaves every caller's "is speaking" flag stuck on.
     */
    stop() {
      audio.pause();
      audio.currentTime = 0;
      fireEnd();
    },
    get duration() { return isFinite(audio.duration) ? audio.duration : 0; },
    get currentTime() { return audio.currentTime; },
    get paused() { return audio.paused; },
    onProgress(cb) { progressListeners.add(cb); return () => progressListeners.delete(cb); },
    onEnd(cb) { endListeners.add(cb); return () => endListeners.delete(cb); },
  };
}
