import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UADP_LIST_KEYS, readItemList } from './envelope-items';

/**
 * The list that decides how much of a service's answer the user ever sees.
 *
 * The bug this guards: Rust read 22 envelope keys and the renderer read 12. A
 * service answering under `articles` was summarised by the agent as 20 results
 * and read by the store as no list at all, so the canvas got one row containing
 * the envelope while the chat line promised twenty. Both halves were working;
 * they were working from different lists.
 */

const mindPath = fileURLToPath(
  new URL('../../src-tauri/src/agent_runtime/mind.rs', import.meta.url),
);

/**
 * Pull `FALLBACK_DATA_KEYS` out of the Rust source.
 *
 * Reading the real file rather than restating it is the whole point: a copy in
 * this test would be a third list to drift. If the constant is renamed or moved
 * this throws, which is the correct outcome — the parity claim can no longer be
 * checked, so it must not silently pass.
 */
function rustKeys(): string[] {
  const src = readFileSync(mindPath, 'utf8');
  const decl = /const FALLBACK_DATA_KEYS[^=]*=\s*&\[([\s\S]*?)\]\s*;/.exec(src);
  if (!decl) throw new Error(`FALLBACK_DATA_KEYS not found in ${mindPath}`);
  return [...decl[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
}

describe('parity with the Rust agent', () => {
  it('reads exactly the keys Rust reads', () => {
    expect([...UADP_LIST_KEYS]).toEqual(rustKeys());
  });

  it('reads them in the same order', () => {
    // Both sides take the first non-empty array, so order is part of the
    // contract: a body carrying `items` and `results` must resolve to the same
    // array in the summary and on the canvas. `toEqual` above already compares
    // order — this states why that is not incidental.
    const keys = rustKeys();
    expect(readItemList({ results: [{ id: 'b' }], items: [{ id: 'a' }] }).key)
      .toBe(keys.indexOf('items') < keys.indexOf('results') ? 'items' : 'results');
  });

  it('covers the keys the renderer used to miss', () => {
    for (const key of ['articles', 'orders', 'events', 'rides', 'titles', 'messages',
      'conversations', 'notifications', 'playlists', 'artists']) {
      const list = readItemList({ [key]: [{ id: '1' }, { id: '2' }] });
      expect(list.objects, key).toHaveLength(2);
      expect(list.wrapped, key).toBe(false);
    }
  });
});

describe('reading the object list', () => {
  it('takes a bare array as the list', () => {
    expect(readItemList([{ id: 'a' }]).objects).toHaveLength(1);
    expect(readItemList([{ id: 'a' }]).key).toBeNull();
  });

  it('skips an empty list for a later non-empty one, as Rust does', () => {
    const list = readItemList({ items: [], articles: [{ id: 'a' }] });
    expect(list.key).toBe('articles');
    expect(list.objects).toHaveLength(1);
  });

  it('reports an empty answer as empty, never as one item', () => {
    // The failure this forbids: wrapping the envelope when the service plainly
    // said "nothing found", which draws a panel row made of metadata.
    const list = readItemList({ items: [], total: 0 });
    expect(list.objects).toHaveLength(0);
    expect(list.wrapped).toBe(false);
  });

  it('wraps a lone object, which is a real UADP answer', () => {
    const list = readItemList({ uadp_type: 'uadp:account', id: 'acc-1', balance: 10 });
    expect(list.objects).toHaveLength(1);
    expect(list.wrapped).toBe(true);
  });

  it('has nothing to read in a scalar or null', () => {
    expect(readItemList(null).objects).toHaveLength(0);
    expect(readItemList('nope').objects).toHaveLength(0);
    expect(readItemList(undefined).objects).toHaveLength(0);
  });
});
