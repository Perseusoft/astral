import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The regression these tests exist for type-checks perfectly: two things
 * audible at once.
 *
 * It happened because speech had two owners. Two panels imported `lib/tts`
 * directly and each kept its own handle in a local variable, so `stopSpeaking()`
 * could not see them, two panels could not see each other, and changing the
 * language left the old utterance running underneath the new one.
 *
 * So what is asserted here is ownership, not audio: that a second `speak()`
 * stops the first, that the first one's caller is told it was stopped, and that
 * changing the language stops speech. Real playback is a browser behaviour and
 * is checked in the harness, not here.
 */

const handles: FakeHandle[] = [];

class FakeHandle {
  playing = false;
  stopped = false;
  private endCbs: (() => void)[] = [];
  constructor(readonly text: string, readonly voice?: string) {}
  play() {
    this.playing = true;
  }
  pause() {}
  stop() {
    // Mirrors the real handle: stopping IS an ending, and it fires once.
    if (this.stopped) return;
    this.stopped = true;
    this.playing = false;
    this.endCbs.forEach((cb) => cb());
  }
  get duration() {
    return 1;
  }
  get currentTime() {
    return 0;
  }
  get paused() {
    return !this.playing;
  }
  onProgress() {
    return () => {};
  }
  onEnd(cb: () => void) {
    this.endCbs.push(cb);
    return () => {};
  }
}

vi.mock('../lib/tts', () => ({
  createEdgeTTS: vi.fn(async (text: string, voice?: string) => {
    const handle = new FakeHandle(text, voice);
    handles.push(handle);
    return handle;
  }),
  getDefaultEdgeVoice: () => 'en-US-AriaNeural',
  listEdgeVoices: async () => [],
  synthesizeEdge: async () => '',
}));

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const voice = await import('./voice');
const { setLanguage } = await import('./language');

const playing = () => handles.filter((h) => h.playing);

beforeEach(() => {
  handles.length = 0;
  setLanguage('en');
  voice.stopSpeaking();
});

afterEach(() => {
  voice.stopSpeaking();
});

describe('one owner of speech', () => {
  it('stops the previous utterance before starting the next', async () => {
    await voice.speak('first');
    expect(playing()).toHaveLength(1);

    await voice.speak('second');
    expect(handles).toHaveLength(2);
    expect(handles[0].stopped).toBe(true);
    // The invariant the bug violated: never two.
    expect(playing()).toHaveLength(1);
    expect(playing()[0].text).toBe('second');
  });

  it('tells the interrupted caller that its utterance ended', async () => {
    const ended = vi.fn();
    await voice.speak('first', { onEnd: ended });
    await voice.speak('second');
    // Without this a panel interrupted by someone else keeps its "speaking"
    // flag on forever, with a stop button that stops nothing.
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('reports the end exactly once when the utterance finishes normally', async () => {
    const ended = vi.fn();
    await voice.speak('only', { onEnd: ended });
    handles[0].stop();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('stops everything on stopSpeaking, and says so', async () => {
    const ended = vi.fn();
    await voice.speak('hello', { onEnd: ended });
    voice.stopSpeaking();
    expect(playing()).toHaveLength(0);
    expect(voice.isSpeaking()).toBe(false);
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe('the voice is resolved in one place', () => {
  it("uses the active language's default when the caller names none", async () => {
    setLanguage('es');
    await voice.speak('hola');
    expect(handles[0].voice).toBe('es-ES-ElviraNeural');
    setLanguage('en');
  });

  it("uses the user's explicit voice over the language default", async () => {
    voice.setVoiceId('en-GB-SoniaNeural');
    await voice.speak('hello');
    expect(handles[0].voice).toBe('en-GB-SoniaNeural');
    voice.clearVoiceId();
  });

  it('lets one utterance override it without changing the setting', async () => {
    await voice.speak('hello', { voice: 'fr-FR-DeniseNeural' });
    expect(handles[0].voice).toBe('fr-FR-DeniseNeural');
    await voice.speak('hello again');
    expect(handles[1].voice).toBe('en-US-AriaNeural');
  });
});

describe('changing language stops what is being read', () => {
  it('silences an utterance in the language just switched away from', async () => {
    const ended = vi.fn();
    await voice.speak('a sentence in English', { onEnd: ended });
    expect(playing()).toHaveLength(1);

    setLanguage('es');

    expect(playing()).toHaveLength(0);
    expect(voice.isSpeaking()).toBe(false);
    expect(ended).toHaveBeenCalledTimes(1);
    setLanguage('en');
  });

  it('does not cut off speech when the language is re-selected unchanged', async () => {
    await voice.speak('keep going');
    setLanguage('en');
    expect(playing()).toHaveLength(1);
  });
});
