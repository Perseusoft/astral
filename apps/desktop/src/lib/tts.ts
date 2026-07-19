/**
 * Text-to-speech via the gateway's Edge TTS endpoint. Returns an HTMLAudioElement
 * you can play/pause/track progress on. Falls back to Web Speech API if the
 * network call fails (offline, gateway down, etc.).
 */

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
let defaultVoiceCache: string = 'en-US-AriaNeural';

export async function listEdgeVoices(): Promise<EdgeVoiceMeta[]> {
  if (voiceListCache) return voiceListCache;
  try {
    const res = await fetch(`${gatewayUrl()}/v1/tts/voices`);
    if (!res.ok) return [];
    const data = await res.json();
    voiceListCache = data.voices ?? [];
    if (data.default) defaultVoiceCache = data.default;
    return voiceListCache!;
  } catch {
    return [];
  }
}

export function getDefaultEdgeVoice(): string { return defaultVoiceCache; }

/**
 * Fetch synthesized audio as a Blob URL. Caller is responsible for revoking.
 */
export async function synthesizeEdge(text: string, voice?: string): Promise<string> {
  const { gatewaySigHeaders } = await import('./commands');
  const res = await fetch(`${gatewayUrl()}/v1/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await gatewaySigHeaders()) },
    body: JSON.stringify({ text, voice }),
  });
  if (!res.ok) throw new Error(`TTS gateway error: ${res.status}`);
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

  audio.addEventListener('timeupdate', () => {
    if (audio.duration && isFinite(audio.duration)) {
      const r = Math.min(1, audio.currentTime / audio.duration);
      progressListeners.forEach(cb => cb(r));
    }
  });
  audio.addEventListener('ended', () => {
    endListeners.forEach(cb => cb());
    URL.revokeObjectURL(url);
  });
  audio.addEventListener('error', () => {
    endListeners.forEach(cb => cb());
    URL.revokeObjectURL(url);
  });

  return {
    play() { audio.play().catch(() => {/* autoplay can be blocked */}); },
    pause() { audio.pause(); },
    stop() { audio.pause(); audio.currentTime = 0; },
    get duration() { return isFinite(audio.duration) ? audio.duration : 0; },
    get currentTime() { return audio.currentTime; },
    get paused() { return audio.paused; },
    onProgress(cb) { progressListeners.add(cb); return () => progressListeners.delete(cb); },
    onEnd(cb) { endListeners.add(cb); return () => endListeners.delete(cb); },
  };
}
