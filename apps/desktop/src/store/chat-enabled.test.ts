import { describe, expect, it } from 'vitest';
import {
  BYOK_CHECKED_KEY,
  CHAT_ENABLED_KEY,
  CHAT_HISTORY_KEY,
  WORKSPACE_KEY,
  adoptExistingByok,
  readChatEnabled,
  resolveChatEnabled,
} from './chat-enabled';
import { FIRST_RUN_KEY } from './first-run';

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('resolveChatEnabled', () => {
  it('is off for a fresh install', () => {
    expect(resolveChatEnabled({ stored: null, hasChatHistory: false, firstRunDone: false })).toBe(false);
  });
  it('is on for a user with chat history', () => {
    expect(resolveChatEnabled({ stored: null, hasChatHistory: true, firstRunDone: false })).toBe(true);
  });
  it('is on for a user who finished the first run', () => {
    expect(resolveChatEnabled({ stored: null, hasChatHistory: false, firstRunDone: true })).toBe(true);
  });
  it('an explicit choice beats the migration signals', () => {
    expect(resolveChatEnabled({ stored: 'off', hasChatHistory: true, firstRunDone: true })).toBe(false);
    expect(resolveChatEnabled({ stored: 'on', hasChatHistory: false, firstRunDone: false })).toBe(true);
  });
});

describe('readChatEnabled', () => {
  it('defaults to off and writes the answer down', () => {
    const s = memory();
    expect(readChatEnabled(s)).toBe(false);
    expect(s.data.get(CHAT_ENABLED_KEY)).toBe('off');
  });
  it('a new user stays off on the second launch, after the first-run marker is set', () => {
    const s = memory();
    readChatEnabled(s);
    s.setItem(FIRST_RUN_KEY, '1');
    expect(readChatEnabled(s)).toBe(false);
  });
  it('keeps the chat on for an existing user and records it', () => {
    const s = memory({ [CHAT_HISTORY_KEY]: '{}' });
    expect(readChatEnabled(s)).toBe(true);
    expect(s.data.get(CHAT_ENABLED_KEY)).toBe('on');
  });
  it('keeps the chat on for a user with a saved workspace', () => {
    const s = memory({ [WORKSPACE_KEY]: JSON.stringify({ v: 1, data: { panels: [{ id: 'a' }] } }) });
    expect(readChatEnabled(s)).toBe(true);
  });
  it('an empty or broken saved workspace is not an existing user', () => {
    expect(readChatEnabled(memory({ [WORKSPACE_KEY]: JSON.stringify({ v: 1, data: { panels: [] } }) }))).toBe(false);
    expect(readChatEnabled(memory({ [WORKSPACE_KEY]: '{nope' }))).toBe(false);
  });
  it('tolerates storage that throws', () => {
    const boom = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readChatEnabled(boom)).toBe(false);
    expect(readChatEnabled(undefined)).toBe(false);
  });
});

describe('adoptExistingByok', () => {
  it('reports a saved key once and marks the check done', async () => {
    const s = memory();
    const hasKey = async (p: string) => p === 'groq';
    expect(await adoptExistingByok(hasKey, s, ['openai', 'groq'])).toBe(true);
    expect(s.data.get(BYOK_CHECKED_KEY)).toBe('1');
    // Second launch: never overrides a later "off".
    expect(await adoptExistingByok(hasKey, s, ['openai', 'groq'])).toBe(false);
  });
  it('finds nothing for a user with no keys', async () => {
    expect(await adoptExistingByok(async () => false, memory(), ['groq'])).toBe(false);
  });
  it('leaves the marker unset when the keychain cannot be read', async () => {
    const s = memory();
    const found = await adoptExistingByok(async () => { throw new Error('no tauri'); }, s, ['groq']);
    expect(found).toBe(false);
    expect(s.data.has(BYOK_CHECKED_KEY)).toBe(false);
  });
});
