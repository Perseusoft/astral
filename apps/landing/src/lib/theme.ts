/**
 * Light/dark theme of the landing. `initTheme` is the whole runtime: BaseLayout.astro
 * inlines its source in <head>, before the stylesheet, so the right `data-theme` is on
 * <html> before the first paint (no flash). It is written with `var` and no outside
 * reference on purpose: it is serialised with `toString()`, and the unit test runs the
 * same text. The header switch (Navigation.astro) talks to it through `window.astralTheme`.
 *
 * The choice lives in localStorage[THEME_KEY] as "light" or "dark". Nothing stored means
 * "follow the system": the page tracks `prefers-color-scheme` live until a choice is made.
 */
export const THEME_KEY = "astral-theme";

/** Page background per theme, for the two `<meta name="theme-color">` tags. Mirrors `--bg` in global.css. */
export const THEME_COLORS = { dark: "#0a0a14", light: "#f4f4f6" } as const;

export type ThemeChoice = "light" | "dark" | null;

export interface AstralThemeApi {
  /** The stored choice, or null while the page follows the system. */
  get(): ThemeChoice;
  /** Store a choice (null clears it: follow the system) and apply it. */
  set(choice: ThemeChoice): void;
}

export function initTheme(w: any, d: any, key: string, colors: { dark: string; light: string }): void {
  // `any`: this function is serialised into an inline script and runs against a fake window in tests.
  var memory: ThemeChoice = null; // used when storage throws (blocked cookies, private mode)
  var mq = w.matchMedia ? w.matchMedia("(prefers-color-scheme: light)") : null;

  function stored(): ThemeChoice {
    try {
      var v = w.localStorage.getItem(key);
      return v === "light" || v === "dark" ? v : null;
    } catch (e) {
      return memory;
    }
  }

  function apply(): void {
    var choice = stored();
    var theme = choice || (mq && mq.matches ? "light" : "dark");
    var root = d.documentElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    var metas = d.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      var media = metas[i].getAttribute("media") || "";
      // A stored choice overrides the system: both tags carry its colour. Otherwise each keeps its own scheme.
      metas[i].setAttribute("content", choice ? colors[choice] : media.indexOf("light") >= 0 ? colors.light : colors.dark);
    }
  }

  apply();

  if (mq) {
    var onChange = function () {
      if (!stored()) apply();
    };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  w.astralTheme = {
    get: stored,
    set: function (choice: ThemeChoice) {
      memory = choice;
      try {
        if (choice) w.localStorage.setItem(key, choice);
        else w.localStorage.removeItem(key);
      } catch (e) {
        // Storage blocked: the choice still applies to this page.
      }
      apply();
    },
  } as AstralThemeApi;
}

/** The inline <head> script text. */
export function themeScript(): string {
  return `(${initTheme.toString()})(window,document,${JSON.stringify(THEME_KEY)},${JSON.stringify(THEME_COLORS)});`;
}
