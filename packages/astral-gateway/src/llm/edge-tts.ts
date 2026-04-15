/**
 * Microsoft Edge TTS — neural voices, free, via msedge-tts (handles
 * the Sec-MS-GEC auth handshake and the WS protocol internally).
 *
 * Caveats:
 * - Unofficial endpoint. Microsoft could change auth at any time.
 * - We cap text per call to stay within streaming window.
 */

import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

/** Highest-quality neural voices (full catalog has ~400). */
export const EDGE_VOICES = {
  // English
  "en-US-AriaNeural":   { lang: "en-US", gender: "Female", label: "Aria (US, Female)" },
  "en-US-JennyNeural":  { lang: "en-US", gender: "Female", label: "Jenny (US, Female)" },
  "en-US-GuyNeural":    { lang: "en-US", gender: "Male",   label: "Guy (US, Male)" },
  "en-US-DavisNeural":  { lang: "en-US", gender: "Male",   label: "Davis (US, Male)" },
  "en-US-SaraNeural":   { lang: "en-US", gender: "Female", label: "Sara (US, Female)" },
  "en-GB-SoniaNeural":  { lang: "en-GB", gender: "Female", label: "Sonia (UK, Female)" },
  "en-GB-RyanNeural":   { lang: "en-GB", gender: "Male",   label: "Ryan (UK, Male)" },
  // Spanish
  "es-MX-DaliaNeural":  { lang: "es-MX", gender: "Female", label: "Dalia (MX, Female)" },
  "es-MX-JorgeNeural":  { lang: "es-MX", gender: "Male",   label: "Jorge (MX, Male)" },
  "es-ES-ElviraNeural": { lang: "es-ES", gender: "Female", label: "Elvira (ES, Female)" },
  "es-ES-AlvaroNeural": { lang: "es-ES", gender: "Male",   label: "Alvaro (ES, Male)" },
} as const;

export type EdgeVoice = keyof typeof EDGE_VOICES;
export const DEFAULT_VOICE: EdgeVoice = "en-US-AriaNeural";

export interface EdgeTTSOptions {
  voice?: EdgeVoice | string;
  /** -100..100 (percent), default 0. */
  rate?: number;
  /** -100..100 (percent), default 0. */
  pitch?: number;
}

/**
 * Synthesize `text` to MP3 bytes. Throws on timeout or upstream error.
 */
export async function synthesizeEdgeTTS(
  text: string,
  opts: EdgeTTSOptions = {},
  timeoutMs = 25_000,
): Promise<Uint8Array> {
  const voice = String(opts.voice ?? DEFAULT_VOICE);
  const truncated = text.length > 3000 ? text.slice(0, 3000) : text;

  const tts = new MsEdgeTTS();
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

  const options: any = {};
  if (typeof opts.rate === "number") {
    options.rate = `${opts.rate >= 0 ? "+" : ""}${opts.rate}%`;
  }
  if (typeof opts.pitch === "number") {
    options.pitch = `${opts.pitch >= 0 ? "+" : ""}${opts.pitch}Hz`;
  }

  const { audioStream } = tts.toStream(truncated, options);

  return await new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try { audioStream.destroy?.(); } catch {}
      reject(new Error("Edge TTS timeout"));
    }, timeoutMs);

    audioStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    audioStream.on("end", () => {
      clearTimeout(timer);
      const merged = Buffer.concat(chunks);
      resolve(new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength));
    });
    audioStream.on("error", (e: any) => {
      clearTimeout(timer);
      reject(new Error(`Edge TTS: ${e?.message ?? String(e)}`));
    });
  });
}
