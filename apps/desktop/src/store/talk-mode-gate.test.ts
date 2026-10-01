import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TALK_MODE_ENABLED } from '../lib/features';

/**
 * Talk mode is withheld from this release behind `TALK_MODE_ENABLED`
 * (see `lib/features.ts`). These tests are the switch's contract, and they are
 * written to survive it being flipped: one suite runs while the constant is
 * off and asserts the loop is unreachable, the other runs while it is on and
 * asserts the loop is wired. Turning the feature back on therefore does not
 * mean deleting tests — it means a different set of them starts running, and
 * the first thing that set checks is that a stale preference still cannot open
 * the mic on its own.
 *
 * What is NOT asserted here is anything about `speak()`. The gate stops at the
 * conversational loop; read-aloud in a panel is a separate feature that calls
 * `speak()` directly, and `voice.test.ts` owns its behaviour. The last case
 * below exists only to prove the gate did not reach it.
 */

const handles: FakeHandle[] = [];

class FakeHandle {
  playing = false;
  stopped = false;
  private endCbs: (() => void)[] = [];
  constructor(readonly text: string, readonly voice?: string) {}
  play() { this.playing = true; }
  pause() {}
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.playing = false;
    this.endCbs.forEach((cb) => cb());
  }
  get duration() { return 1; }
  get currentTime() { return 0; }
  get paused() { return !this.playing; }
  onProgress() { return () => {}; }
  onEnd(cb: () => void) { this.endCbs.push(cb); return () => {}; }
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

const LS_TALK = 'astral:talk-mode';

/** Minimal localStorage, so a stale preference from an older build can be staged. */
function stubStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((k: string) => data.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => { data.set(k, v); }),
    removeItem: vi.fn((k: string) => { data.delete(k); }),
  });
  return data;
}

/** Fresh module instance — the store reads storage at import time. */
async function freshVoice() {
  vi.resetModules();
  return import('./voice');
}

beforeEach(() => {
  handles.length = 0;
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.skipIf(TALK_MODE_ENABLED)('talk mode is withheld from this release', () => {
  it('reports off even when an earlier build left the preference on', async () => {
    stubStorage({ [LS_TALK]: 'true' });
    const voice = await freshVoice();
    expect(voice.talkMode()).toBe(false);
  });

  it('deletes the stale preference rather than leaving a dead key behind', async () => {
    const data = stubStorage({ [LS_TALK]: 'true' });
    await freshVoice();
    // Not `'false'`: a key that still exists reads like a live setting to the
    // next person who finds it. The feature is absent, so the setting is too.
    expect(data.has(LS_TALK)).toBe(false);
  });

  it('refuses to be turned on, and writes nothing when asked', async () => {
    const data = stubStorage();
    const voice = await freshVoice();
    voice.setTalkMode(true);
    expect(voice.talkMode()).toBe(false);
    expect(data.has(LS_TALK)).toBe(false);
  });

  it('never subscribes the agent-reply-to-speech bridge', async () => {
    stubStorage();
    const voice = await freshVoice();
    const { listen } = await import('@tauri-apps/api/event');
    voice.initVoiceBridge();
    // Nothing may make the app speak on its own in this release.
    expect(listen).not.toHaveBeenCalled();
  });

  it('leaves read-aloud working — the gate stops at the loop', async () => {
    stubStorage();
    const voice = await freshVoice();
    await voice.speak('a paragraph a panel asked to be read out');
    expect(handles).toHaveLength(1);
    expect(handles[0].playing).toBe(true);
    expect(voice.isSpeaking()).toBe(true);
    voice.stopSpeaking();
  });
});

describe.runIf(TALK_MODE_ENABLED)('talk mode, once the constant is turned back on', () => {
  it('still starts off when an earlier session left the preference on', async () => {
    stubStorage({ [LS_TALK]: 'true' });
    const voice = await freshVoice();
    // An always-on mic that survives a restart with no user gesture is a
    // permission trap. Boot is always silent; the user asks each time.
    expect(voice.talkMode()).toBe(false);
  });

  it('turns on when asked, and remembers within the session', async () => {
    const data = stubStorage();
    const voice = await freshVoice();
    voice.setTalkMode(true);
    expect(voice.talkMode()).toBe(true);
    expect(data.get(LS_TALK)).toBe('true');
    voice.setTalkMode(false);
    expect(voice.talkMode()).toBe(false);
  });

  it('subscribes the agent-reply-to-speech bridge exactly once', async () => {
    stubStorage();
    const voice = await freshVoice();
    const { listen } = await import('@tauri-apps/api/event');
    voice.initVoiceBridge();
    voice.initVoiceBridge();
    expect(listen).toHaveBeenCalledTimes(1);
    expect(vi.mocked(listen).mock.calls[0][0]).toBe('agent:response');
  });
});
