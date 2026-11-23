import { beforeEach, describe, expect, it, vi } from 'vitest';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}

const KEY = 'astral:welcome-hidden:v1';

async function load(local: ReturnType<typeof memoryStorage>, session = memoryStorage()) {
  vi.resetModules();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  return (await import('./welcome')).welcomeStore;
}

describe('welcomeStore', () => {
  beforeEach(() => { vi.unstubAllGlobals(); });

  it('opens on a fresh start when nothing is saved', async () => {
    const store = await load(memoryStorage());
    expect(store.open).toBe(true);
    expect(store.hideAtStartup).toBe(false);
  });

  it('persists the hidden flag when the dialog closes', async () => {
    const local = memoryStorage();
    const store = await load(local);
    store.setHideAtStartup(true);
    expect(local.getItem(KEY)).toBe('1'); // saved on toggle, before any close
    store.setHideAtStartup(false);
    expect(local.getItem(KEY)).toBeNull();
    store.setHideAtStartup(true);
    store.dismiss();
    expect(local.getItem(KEY)).toBe('1');
  });

  it('does not auto-open on start when hidden was saved', async () => {
    const store = await load(memoryStorage({ [KEY]: '1' }));
    expect(store.open).toBe(false);
    expect(store.hideAtStartup).toBe(true);
  });

  it('shows from Help with the saved state and unticking restores auto-open', async () => {
    const local = memoryStorage({ [KEY]: '1' });
    const store = await load(local);
    store.show();
    expect(store.open).toBe(true);
    expect(store.hideAtStartup).toBe(true);
    store.setHideAtStartup(false);
    store.dismiss();
    expect(local.getItem(KEY)).toBeNull();
    const next = await load(local);
    expect(next.open).toBe(true);
  });

  it('still removes the legacy persistent key', async () => {
    const local = memoryStorage({ 'astral:welcome-dismissed-v2': '1' });
    await load(local);
    expect(local.getItem('astral:welcome-dismissed-v2')).toBeNull();
  });

  it('falls back to showing when localStorage cannot be read or written', async () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    };
    const store = await load(broken as unknown as ReturnType<typeof memoryStorage>);
    expect(store.open).toBe(true);
    store.setHideAtStartup(true);
    expect(() => store.dismiss()).not.toThrow();
  });
});
