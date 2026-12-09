import { describe, expect, it, vi } from "vitest";
import { THEME_COLORS, THEME_KEY, initTheme, themeScript, type AstralThemeApi } from "./theme";

type Listener = () => void;

/** A fake window and document: just what the head script touches. */
function setup(opts: { stored?: string | null; osLight?: boolean; storageThrows?: boolean; noMatchMedia?: boolean }) {
  const store = new Map<string, string>();
  if (opts.stored != null) store.set(THEME_KEY, opts.stored);
  const listeners: Listener[] = [];
  const mq = {
    matches: !!opts.osLight,
    addEventListener: (_: string, fn: Listener) => listeners.push(fn),
  };
  const metas = [
    { media: "(prefers-color-scheme: dark)", content: THEME_COLORS.dark as string },
    { media: "(prefers-color-scheme: light)", content: THEME_COLORS.light as string },
  ].map((m) => ({
    ...m,
    getAttribute: (n: string) => (n === "media" ? m.media : null),
    setAttribute(n: string, v: string) {
      if (n === "content") this.content = v;
    },
  }));
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
  const win: Record<string, unknown> = {
    localStorage: opts.storageThrows
      ? {
          getItem: () => {
            throw new Error("blocked");
          },
          setItem: () => {
            throw new Error("blocked");
          },
          removeItem: () => {
            throw new Error("blocked");
          },
        }
      : { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  };
  if (!opts.noMatchMedia) win.matchMedia = vi.fn(() => mq);
  const doc = { documentElement: root, querySelectorAll: () => metas };
  return {
    win,
    root,
    metas,
    store,
    mq,
    fireOsChange: (light: boolean) => {
      mq.matches = light;
      listeners.forEach((fn) => fn());
    },
    run: () => initTheme(win, doc, THEME_KEY, THEME_COLORS),
    api: () => win.astralTheme as AstralThemeApi,
  };
}

describe("head theme script", () => {
  it("applies a stored light choice even when the system is dark", () => {
    const t = setup({ stored: "light", osLight: false });
    t.run();
    expect(t.root.dataset.theme).toBe("light");
    expect(t.root.style.colorScheme).toBe("light");
    expect(t.metas.map((m) => m.content)).toEqual([THEME_COLORS.light, THEME_COLORS.light]);
  });

  it("applies a stored dark choice even when the system is light", () => {
    const t = setup({ stored: "dark", osLight: true });
    t.run();
    expect(t.root.dataset.theme).toBe("dark");
    expect(t.root.style.colorScheme).toBe("dark");
    expect(t.metas.map((m) => m.content)).toEqual([THEME_COLORS.dark, THEME_COLORS.dark]);
  });

  it("follows the system when nothing is stored", () => {
    const light = setup({ osLight: true });
    light.run();
    expect(light.root.dataset.theme).toBe("light");
    const dark = setup({ osLight: false });
    dark.run();
    expect(dark.root.dataset.theme).toBe("dark");
    // each theme-color tag keeps the colour of its own scheme
    expect(dark.metas.map((m) => m.content)).toEqual([THEME_COLORS.dark, THEME_COLORS.light]);
  });

  it("ignores a stored value that is not light or dark", () => {
    const t = setup({ stored: "sepia", osLight: true });
    t.run();
    expect(t.root.dataset.theme).toBe("light");
    expect(t.api().get()).toBeNull();
  });

  it("falls back to the system when storage throws, and still switches in memory", () => {
    const t = setup({ storageThrows: true, osLight: true });
    expect(() => t.run()).not.toThrow();
    expect(t.root.dataset.theme).toBe("light");
    t.api().set("dark");
    expect(t.root.dataset.theme).toBe("dark");
    expect(t.api().get()).toBe("dark");
  });

  it("defaults to dark without matchMedia", () => {
    const t = setup({ noMatchMedia: true });
    t.run();
    expect(t.root.dataset.theme).toBe("dark");
  });

  it("tracks OS changes only while nothing is stored", () => {
    const t = setup({ osLight: false });
    t.run();
    t.fireOsChange(true);
    expect(t.root.dataset.theme).toBe("light");
    t.api().set("dark");
    t.fireOsChange(true);
    expect(t.root.dataset.theme).toBe("dark");
    t.api().set(null);
    expect(t.store.has(THEME_KEY)).toBe(false);
    expect(t.root.dataset.theme).toBe("light"); // back to following the system (now light)
    t.fireOsChange(false);
    expect(t.root.dataset.theme).toBe("dark");
  });

  it("stores the choice made through the API", () => {
    const t = setup({ osLight: false });
    t.run();
    t.api().set("light");
    expect(t.store.get(THEME_KEY)).toBe("light");
    expect(t.api().get()).toBe("light");
  });

  it("survives being inlined as source text, as BaseLayout does", () => {
    const t = setup({ stored: "light" });
    new Function("window", "document", themeScript())(t.win, { documentElement: t.root, querySelectorAll: () => t.metas });
    expect(t.root.dataset.theme).toBe("light");
  });
});
