import { createSignal, onCleanup } from 'solid-js';

export interface SpeechRecognitionResult {
  isSupported: boolean;
  isListening: () => boolean;
  transcript: () => string;
  /** Human-readable failure, or null. Meant to be shown to the user, not logged. */
  error: () => string | null;
  start: () => void;
  stop: () => void;
  reset: () => void;
  /** Tear the session down and open a new one — used when the language changes. */
  restart: () => void;
}

/** Map a SpeechRecognitionErrorEvent code to something a human can act on. */
function describeError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was denied. Allow it in System Settings → Privacy & Security → Microphone.';
    case 'audio-capture':
      return 'No microphone was found.';
    case 'language-not-supported':
      return 'This system has no speech model for the selected language. Pick another language in Settings → General.';
    case 'network':
      return 'Speech recognition needs a network connection and could not reach the service.';
    default:
      return `Speech recognition failed (${code || 'unknown error'}).`;
  }
}

export function useSpeechRecognition(opts?: {
  /** BCP-47 tag, or a getter so the language can change without remounting. */
  lang?: string | (() => string);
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
  // Bumped whenever a session is torn down. Callbacks from an abandoned
  // recognizer carry an older generation and are ignored: WebKit keeps
  // delivering events from a recognizer you dropped the reference to, and two
  // live recognizers on one mic transcribe each other's audio.
  let generation = 0;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  // Crash-loop guard: a recognizer that dies instantly (bad language asset,
  // revoked permission) would otherwise be restarted forever, silently.
  let recentRestarts = 0;
  let restartWindowStart = 0;

  const resolveLang = (): string => {
    const l = opts?.lang;
    const value = typeof l === 'function' ? l() : l;
    return value || 'en-US';
  };

  /** Detach and abort the live recognizer, if any. */
  const teardown = () => {
    generation++;
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = undefined; }
    const r = recognition;
    recognition = null;
    if (!r) return;
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
    r.onstart = null;
    try { r.abort(); } catch { /* already dead */ }
  };

  const init = () => {
    if (!isSupported) return null;
    const myGen = generation;
    const r = new SpeechRecognitionImpl();
    r.lang = resolveLang();
    r.continuous = opts?.continuous ?? false;
    r.interimResults = opts?.interimResults ?? true;

    r.onresult = (event: any) => {
      if (myGen !== generation) return;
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
      if (myGen !== generation) return;
      // "no-speech"/"aborted" just mean the browser paused during a silence
      // gap — not a real failure. Swallow them so alwaysListening can resume
      // cleanly via onend instead of surfacing a scary error to the user.
      const recoverable = event.error === 'no-speech' || event.error === 'aborted';
      if (!recoverable) {
        setError(describeError(event.error));
        wantsListening = false;
      }
    };

    r.onend = () => {
      if (myGen !== generation) return;
      setIsListening(false);
      if (opts?.alwaysListening && wantsListening) {
        const now = Date.now();
        if (now - restartWindowStart > 10_000) {
          restartWindowStart = now;
          recentRestarts = 0;
        }
        recentRestarts++;
        if (recentRestarts > 8) {
          // Sessions are dying as fast as we open them — stop and say so
          // instead of spinning invisibly.
          wantsListening = false;
          setError('The microphone keeps dropping out. Check microphone permissions and try again.');
          return;
        }
        // Some engines require a tick before restarting the same session.
        restartTimer = setTimeout(() => { if (wantsListening) openSession(); }, 250);
      }
    };
    r.onstart = () => {
      if (myGen !== generation) return;
      setError(null);
      setIsListening(true);
    };

    return r;
  };

  /** Replace whatever session exists with a fresh one. */
  const openSession = () => {
    teardown();
    recognition = init();
    try {
      recognition?.start();
    } catch (e: any) {
      // InvalidStateError means a session is already live on this object —
      // harmless. Anything else is worth showing.
      if (e?.name !== 'InvalidStateError') {
        setError(e?.message ?? 'Failed to start recognition');
      }
    }
  };

  const start = () => {
    if (!isSupported) {
      setError('Speech recognition is not available in this webview.');
      return;
    }
    // Idempotent: callers race (a button handler and a reactive effect both
    // ask for the mic). Opening a second recognizer here is what produced
    // orphaned sessions that nothing could stop.
    if (wantsListening && recognition) return;
    setTranscript('');
    setError(null);
    wantsListening = true;
    recentRestarts = 0;
    restartWindowStart = Date.now();
    openSession();
  };

  const stop = () => {
    wantsListening = false;
    teardown();
    setIsListening(false);
  };

  const restart = () => {
    if (!wantsListening) return;
    openSession();
  };

  const reset = () => {
    setTranscript('');
    setError(null);
  };

  onCleanup(() => {
    wantsListening = false;
    teardown();
  });

  return { isSupported, isListening, transcript, error, start, stop, reset, restart };
}
