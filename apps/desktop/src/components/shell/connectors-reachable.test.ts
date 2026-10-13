/**
 * The Conectores menu is reachable, and stays reachable.
 *
 * ## Why a test reads source files as text
 *
 * This project's recurring defect is "built, tested, unreachable" — logged
 * fifteen times, most recently as two green gates over an app that would not
 * compile. `lib/connectors.test.ts` proves every judgement the menu makes, and
 * it would pass in full with the menu mounted nowhere, bound to no key, and
 * rendered underneath a native webview where nobody can see it. None of those
 * three failures is visible to a unit test of a pure function.
 *
 * `components/canvas/minitv-structure.test.ts` set the precedent and gives the
 * argument: when the property being asserted lives in a file the runtime
 * cannot be asked about, the test reads the file. The four properties below are
 * each one careless edit away, and each one of them silently deletes the
 * feature:
 *
 *   • removing `<ConnectorsMenu />` from the topbar while tidying the left
 *     cluster — the menu then exists only as a module nothing imports;
 *   • dropping `useBrowserBlocker` — a native WKWebView renders above all HTML
 *     whatever its z-index, so with a browser panel open the menu opens
 *     *underneath* it and the pill appears to do nothing;
 *   • a second global ⌘J handler landing elsewhere — two handlers, one key, and
 *     whichever runs second wins;
 *   • a provider or service list being pasted into the component, which is the
 *     duplicated-truth defect `embed-providers.ts` exists to prevent.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (relative: string): string => readFileSync(join(here, relative), 'utf8');

const topbar = read('Topbar.tsx');
const menu = read('ConnectorsMenu.tsx');
const app = read('../../App.tsx');
const canvas = read('../canvas/Canvas.tsx');
const commandBar = read('../command/CommandBar.tsx');

/** Source with block and line comments stripped, so prose cannot satisfy a test. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('the menu is mounted where a user can find it', () => {
  it('is imported and rendered by the topbar', () => {
    expect(topbar).toMatch(/import ConnectorsMenu from '\.\/ConnectorsMenu'/);
    expect(code(topbar)).toMatch(/<ConnectorsMenu\s*\/>/);
  });

  /**
   * Next to the URL pill on purpose: ⌘L is how the user was told to reach a
   * site before this existed, so the labelled version of that capability
   * belongs in the same cluster.
   */
  it('sits beside the URL pill it supersedes', () => {
    const body = code(topbar);
    const pill = body.indexOf('<UrlPill />');
    const connectors = body.indexOf('<ConnectorsMenu />');
    expect(pill).toBeGreaterThan(-1);
    expect(connectors).toBeGreaterThan(pill);
    // Within the same JSX neighbourhood, not three hundred lines away in a
    // sheet nobody opens.
    expect(connectors - pill).toBeLessThan(400);
  });

  it('can also be raised by an event, so the tour or a palette could', () => {
    expect(code(menu)).toMatch(/addEventListener\(OPEN_CONNECTORS_EVENT/);
  });
});

describe('the keyboard shortcut', () => {
  /**
   * ⌘J, chosen after checking every other global modifier shortcut in the app.
   * The check is re-run here on every test run, because the next shortcut
   * anybody adds is the one that will collide.
   */
  it('is ⌘J / Ctrl+J', () => {
    expect(code(menu)).toMatch(
      /\(e\.metaKey \|\| e\.ctrlKey\).*e\.key\.toLowerCase\(\) === 'j'/s,
    );
  });

  it('is not claimed by any other global handler', () => {
    // The four other global modifier shortcuts, pinned so a future collision
    // shows up here rather than as a key that does two things.
    expect(code(topbar)).toMatch(/e\.key\.toLowerCase\(\) === 'l'/); // URL pill
    expect(code(app)).toMatch(/e\.key\.toLowerCase\(\) === 't'/); // new browser panel
    expect(code(commandBar)).toMatch(/e\.key === 'k'/); // command bar
    expect(code(canvas)).toMatch(/e\.key\.toLowerCase\(\) !== 'z'/); // arrangement undo

    for (const [name, source] of [
      ['Topbar', topbar],
      ['App', app],
      ['Canvas', canvas],
      ['CommandBar', commandBar],
    ] as const) {
      expect(
        code(source),
        `${name} now also binds a modifier+J shortcut — one key, two meanings`,
      ).not.toMatch(/e\.key\.toLowerCase\(\) === 'j'|e\.key === 'j'/);
    }
  });

  /**
   * The Mini TV's shortcuts are bare keys and refuse any modifier, which is
   * what makes ⌘J safe while the player has focus. If that ever changes, this
   * is where it surfaces.
   */
  it('cannot collide with the player, which refuses modified keys', () => {
    const shortcuts = read('../video/shortcuts.ts');
    expect(code(shortcuts)).toMatch(
      /event\.ctrlKey === true \|\| event\.metaKey === true \|\| event\.altKey === true/,
    );
  });
});

describe('the menu is visible when it opens', () => {
  /**
   * Not a styling nicety. Browser panels are OS-layer webviews that render
   * above every HTML element regardless of z-index, so an overlay that does not
   * register a blocker is invisible exactly when the user has a site open —
   * which, for a menu whose fourth family is "sites you have opened", is most
   * of the time.
   */
  it('blocks the native webviews while it is open, like the settings sheet', () => {
    expect(code(menu)).toMatch(/useBrowserBlocker\('connectors-menu',\s*open\)/);
  });

  it('closes on Escape', () => {
    expect(code(menu)).toMatch(/e\.key === 'Escape'/);
  });
});

describe('the menu keeps no list of its own', () => {
  /**
   * The four families come from four existing sources: Rust's UADP catalog,
   * Rust's embed provider table, the shared BYOK table that Settings also
   * reads, and the visited-sites store. A fifth list pasted into this component
   * is the defect `components/video/embed-providers.ts` was written to prevent,
   * and it fails quietly — a menu missing a provider looks exactly like a menu.
   */
  it('reads all four families from their owners', () => {
    expect(menu).toMatch(/from '\.\.\/\.\.\/lib\/connector-catalog'/);
    expect(menu).toMatch(/from '\.\.\/video\/embed-providers'/);
    expect(menu).toMatch(/from '\.\.\/\.\.\/lib\/byok-providers'/);
    expect(menu).toMatch(/from '\.\.\/\.\.\/store\/visited-sites'/);
  });

  it('writes down no provider, service or site of its own', () => {
    const body = code(menu);
    // The brand names that would appear in a hand-written table. `YouTube`
    // belongs to Rust's registry, `Groq` to the shared BYOK table, and
    // `crunchyroll` only ever to a user's own history — the sole exception
    // being the input placeholder, which is i18n copy and not a row.
    for (const brand of ['YouTube', 'Vimeo', 'Twitch', 'Groq', 'OpenRouter']) {
      expect(body, `${brand} is written into the component`).not.toContain(brand);
    }
  });

  /**
   * And no URL grammar. Rust's registry owns every provider's id shape; a
   * TypeScript copy is a second source of truth for a security boundary. The
   * menu hands the pasted link to `minitv-source.ts`, which is the parser that
   * already exists.
   */
  it('parses no URLs itself — it asks the parser that already exists', () => {
    expect(menu).toMatch(/from '\.\.\/\.\.\/lib\/minitv-source'/);
    expect(code(menu)).toMatch(/isPlayableLink\(/);
    // No regex literal that looks like a URL or id matcher.
    expect(code(menu)).not.toMatch(/\/\^\[A-Za-z0-9_-\]\{11\}\$\//);
    expect(code(menu)).not.toMatch(/youtube\.com|youtu\.be|vimeo\.com/);
  });
});

describe('the actions are the ones that already existed', () => {
  /**
   * Every row's primary action routes into machinery that shipped before this
   * menu. A new path to any of these would be a second way to do the same
   * thing, and the second way is the one that rots.
   */
  it('uses the existing submit-query, browser panel, link router and settings sheet', () => {
    const body = code(menu);
    expect(body).toMatch(/astral:submit-query/); // UADP → the agent
    expect(body).toMatch(/dataStore\.spawnBrowserPanel\(/); // sites → browser panel
    expect(body).toMatch(/performLinkAction\('minitv'/); // link → Mini TV
    expect(body).toMatch(/openSettingsTab\(OPEN_SETTINGS_EVENT, 'keys'\)/); // BYOK
  });

  /**
   * Keys are write-only from TypeScript. The menu shows a provider's *state*
   * and opens the existing panel; it must never read, display or round-trip a
   * key, and there is no command that would let it.
   */
  it('never touches a key value', () => {
    const body = code(menu);
    expect(body).toMatch(/byokLlmHasKey\(/);
    expect(body).not.toMatch(/secretGet|secret_get/);
    expect(body).not.toMatch(/secretSet|secret_set/);
  });
});

describe('the family D explanation is present', () => {
  /**
   * The honesty of the fourth family lives entirely in one sentence: Astral
   * opens the site in its own browser, the user signs in there, and prism can
   * read the page as UADP. The component must actually render it.
   */
  it('renders the sentence that explains what "by browser" means', () => {
    expect(code(menu)).toMatch(/connectors\.browser\.body/);
  });
});
