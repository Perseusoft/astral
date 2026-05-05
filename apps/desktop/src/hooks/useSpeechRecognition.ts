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
  onFinal?: (text: string) => void;
}): SpeechRecognitionResult {
  const SpeechRecognitionImpl =
    (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  const isSupported = Boolean(SpeechRecognitionImpl);

  const [isListening, setIsListening] = createSignal(false);
  const [transcript, setTranscript] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);

  let recognition: any = null;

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
      setError(event.error || 'Speech recognition error');
      setIsListening(false);
    };

    r.onend = () => setIsListening(false);
    r.onstart = () => {
      setError(null);
      setIsListening(true);
    };

    return r;
  };

  const start = () => {
    if (!isSupported) {
      setError('Speech recognition not supported');
      return;
    }
    setTranscript('');
    setError(null);
    recognition = init();
    try {
      recognition?.start();
    } catch (e: any) {
      setError(e?.message ?? 'Failed to start recognition');
    }
  };

  const stop = () => {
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
    try {
      recognition?.abort();
    } catch {
      // ignore
    }
  });

  return { isSupported, isListening, transcript, error, start, stop, reset };
}
