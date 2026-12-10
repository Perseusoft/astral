import { describe, expect, it } from 'vitest';
import { CHAT_MODE_KEY, parseChatMode, readChatMode, writeChatMode } from './chat-mode';

describe('chat mode persistence', () => {
  it('round-trips every mode', () => {
    const data = new Map<string, string>();
    const s = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    for (const mode of ['sidebar', 'bubble', 'hidden'] as const) {
      writeChatMode(s, mode);
      expect(data.get(CHAT_MODE_KEY)).toBe(mode);
      expect(readChatMode(s)).toBe(mode);
    }
  });
  it('falls back to the sidebar for nothing, junk or a throwing storage', () => {
    expect(parseChatMode(null)).toBe('sidebar');
    expect(parseChatMode('floating')).toBe('sidebar');
    expect(readChatMode(undefined)).toBe('sidebar');
    expect(readChatMode({ getItem: () => { throw new Error('denied'); } })).toBe('sidebar');
    expect(() => writeChatMode({ setItem: () => { throw new Error('denied'); } }, 'hidden')).not.toThrow();
  });
});
