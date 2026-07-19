import { createSignal, onCleanup } from 'solid-js';

export interface SpeechRecognitionResult {
  isSupported: boolean;
  isListening: () => boolean;
  transcript: () => string;
  error: () => string | null;
  start: () => void;
  stop: () => void;
  reset: () => void;
}

export function useSpeechRecognition(opts?: {
  lang?: string;
  continuous?: boolean;
  interimResults?: boolean;
  /** Auto-restart after silence/no-speech timeouts so the mic stays "always listening"
   *  until the user explicitly stops it. Default false (single-utterance behavior). */
  alwaysListening?: boolean;
  onFinal?: (text: string) => void;
}): SpeechRecognitionResult {
  const SpeechRecognitionImpl =
    (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  const isSupported = Boolean(SpeechRecognitionImpl);

  const [isListening, setIsListening] = createSignal(false);
  const [transcript, setTranscript] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);

  let recognition: any = null;
  // True while the user wants the mic on — distinct from isListening, which
  // reflects the browser session (that can end on its own between restarts).
  let wantsListening = false;

  const init = () => {
    if (!isSupported) return null;
    const r = new SpeechRecognitionImpl();
    r.lang = opts?.lang ?? 'en-US';
    r.continuous = opts?.continuous ?? false;
    r.interimResults = opts?.interimResults ?? true;

    r.onresult = (event: any) => {
      let finalText = '';
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interimText += result[0].transcript;
      }
      const full = (transcript() + finalText + interimText).trim();
      setTranscript(full);
      if (finalText && opts?.onFinal) opts.onFinal(finalText.trim());
    };

    r.onerror = (event: any) => {
      // "no-speech"/"aborted" just mean the browser paused during a silence
      // gap — not a real failure. Swallow them so alwaysListening can resume
      // cleanly via onend instead of surfacing a scary error to the user.
      const recoverable = event.error === 'no-speech' || event.error === 'aborted';
      if (!recoverable) {
        setError(event.error || 'Speech recognition error');
        wantsListening = false;
      }
    };

    r.onend = () => {
      setIsListening(false);
      if (opts?.alwaysListening && wantsListening) {
        // Some engines require a tick before restarting the same session.
        setTimeout(() => { if (wantsListening) restart(); }, 250);
      }
    };
    r.onstart = () => {
      setError(null);
      setIsListening(true);
    };

    return r;
  };

  const restart = () => {
    recognition = init();
    try {
      recognition?.start();
    } catch {
      // Already-started errors are harmless here — a session is live.
    }
  };

  const start = () => {
    if (!isSupported) {
      setError('Speech recognition not supported');
      return;
    }
    setTranscript('');
    setError(null);
    wantsListening = true;
    recognition = init();
    try {
      recognition?.start();
    } catch (e: any) {
      setError(e?.message ?? 'Failed to start recognition');
    }
  };

  const stop = () => {
    wantsListening = false;
    try {
      recognition?.stop();
    } catch {
      // ignore — browser may throw if already stopped
    }
    setIsListening(false);
  };

  const reset = () => {
    setTranscript('');
    setError(null);
  };

  onCleanup(() => {
    wantsListening = false;
    try {
      recognition?.abort();
    } catch {
      // ignore
    }
  });

  return { isSupported, isListening, transcript, error, start, stop, reset };
}
