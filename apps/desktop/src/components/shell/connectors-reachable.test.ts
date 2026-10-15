/**
 * The ⌘J streaming menu is reachable, and stays reachable.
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
 * cannot be asked about, the test reads the file. The properties below are each
 * one careless edit away, and each one of them silently deletes the feature:
 *
 *   • removing `<ConnectorsMenu />` from the topbar while tidying the left
 *     cluster — the menu then exists only as a module nothing imports;
 *   • dropping `useBrowserBlocker` — a native WKWebView renders above all HTML
 *     whatever its z-index, so with a browser panel open the menu opens
 *     *underneath* it and the pill appears to do nothing;
 *   • a second global ⌘J handler landing elsewhere — two handlers, one key, and
 *     whichever runs second wins;
 *   • a provider or brand list being pasted into the component, which is the
 *     duplicated-truth defect `embed-providers.ts` exists to prevent;
 *   • the BYOK key check coming back, which is what made ⌘J fire ten macOS
 *     keychain prompts. `ConnectorsMenu.client-spec.tsx` watches every `invoke`
 *     on a real open; this catches the import returning on a path no test
 *     walks.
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
   * The three families come from three existing sources: the seeded streaming
   * table, Rust's embed provider table, and the visited-sites store. A fourth
   * list pasted into this component is the defect
   * `components/video/embed-providers.ts` was written to prevent, and it fails
   * quietly — a menu missing a provider looks exactly like a menu.
   */
  it('reads all three families from their owners', () => {
    expect(menu).toMatch(/from '\.\.\/\.\.\/lib\/streaming-services'/);
    expect(menu).toMatch(/from '\.\.\/video\/embed-providers'/);
    expect(menu).toMatch(/from '\.\.\/\.\.\/store\/visited-sites'/);
    // And the session signal, which is the one thing a row says that is neither
    // a list nor a judgement — it is a live fact read from Rust.
    expect(menu).toMatch(/from '\.\.\/\.\.\/lib\/site-sessions'/);
  });

  it('writes down no provider, service or site of its own', () => {
    const body = code(menu);
    // The brand names that would appear in a hand-written table. `Netflix` and
    // `Crunchyroll` belong to `lib/streaming-services.ts`, `YouTube` and
    // `Vimeo` to Rust's registry, `Groq` to the BYOK table that is no longer
    // read here at all.
    for (const brand of [
      'YouTube',
      'Vimeo',
      'Twitch',
      'Netflix',
      'Crunchyroll',
      'Disney',
      'Groq',
      'OpenRouter',
    ]) {
      expect(body, `${brand} is written into the component`).not.toContain(brand);
    }
  });

  /**
   * Nothing in this file may reach the keychain again.
   *
   * The BYOK family's copy of the provider table called `byokLlmHasKey` once
   * per provider inside the open effect, which on macOS is ten keychain
   * prompts for pressing ⌘J — the user had one of those dialogs on screen when
   * they reported it. BYOK already lives in Settings → Keys; the second copy
   * was the only thing that made the shortcut do this, and it is gone.
   *
   * `MenuClient.client-spec.tsx` proves the same thing dynamically, by opening
   * the menu with the real keystroke and watching every `invoke`. This asserts
   * it statically, because a static assertion also catches the import coming
   * back in a form that only fires on a code path a test does not walk.
   */
  it('does not read the keychain, or know what BYOK is', () => {
    const body = code(menu);
    expect(body).not.toMatch(/byokLlmHasKey/);
    expect(body).not.toMatch(/byok_llm_has_key/);
    expect(body).not.toMatch(/BYOK_PROVIDERS/);
    expect(menu).not.toMatch(/from '\.\.\/\.\.\/lib\/byok-providers'/);
    // And no other route to a secret, by either spelling.
    expect(body).not.toMatch(/secretGet|secret_get|secretSet|secret_set/);
  });

  /**
   * The UADP family left too, and must not creep back: fifteen reference
   * services at the top of a menu about watching things is the thing the user
   * called "raro". The catalog is read by `ServicesSettings` now.
   */
  it('does not read the UADP catalog any more', () => {
    expect(menu).not.toMatch(/from '\.\.\/\.\.\/lib\/connector-catalog'/);
    expect(code(menu)).not.toMatch(/uadpRows\(|connectorCatalog\(|catalogVerdict\(/);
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
  it('uses the existing browser panel, link router and settings sheet', () => {
    const body = code(menu);
    expect(body).toMatch(/dataStore\.spawnBrowserPanel\(/); // sites → browser panel
    expect(body).toMatch(/performLinkAction\('minitv'/); // link → Mini TV
    // The forwarding address for the family that moved. Settings' own open
    // event, on the tab the services now live on.
    expect(body).toMatch(/openSettingsTab\(OPEN_SETTINGS_EVENT, 'services'\)/);
  });

  /**
   * Marks go through the one resolver this app has — the same one the model
   * picker and the input bar use. A second logo table, or a favicon fetched
   * from a brand's own server on every paint, would both be new mechanisms
   * where one already exists; the second is also a request to Netflix every
   * time the menu opens.
   */
  it('resolves marks with providerMark and hotlinks nothing', () => {
    expect(menu).toMatch(/from '\.\.\/\.\.\/lib\/provider-mark'/);
    expect(code(menu)).toMatch(/providerMark\(/);
    expect(code(menu)).not.toMatch(/favicon|<img|google\.com\/s2/i);
    // No second brand-colour table either: the one in `lib/provider-icon.ts`
    // is reached through `providerMark`, and a brand hex written here would be
    // a copy that drifts.
    expect(code(menu)).not.toMatch(/#E50914|#00A8E1|#F47521|#9146FF/i);
  });

  /**
   * The letter's colour is the resolver's answer, not a hardcoded white.
   *
   * Prime Video's `#00A8E1` and Crunchyroll's `#F47521` are their real brand
   * colours and both are under 3:1 against white — a white letter on either is
   * an unreadable mark. `providerMark.ink` flips to near-black for exactly
   * those, and a surface that goes back to `color: '#fff'` silently undoes it.
   */
  it('draws the mark letter in the resolved ink rather than always white', () => {
    const body = code(menu);
    expect(body).toMatch(/mark\(\)\.ink/);
    expect(body).not.toMatch(/color: '#fff'/);
  });
});

describe('the family explanations are present', () => {
  /**
   * The honesty of the "your sites" family lives entirely in one sentence:
   * Astral opens the site in its own browser, the user signs in there, and
   * prism can read the page as UADP. The component must actually render it.
   */
  it('renders the sentence that explains what "your sites" means', () => {
    expect(code(menu)).toMatch(/connectors\.browser\.body/);
  });

  /**
   * And the streaming family's, which is the one the refocus turns on: how
   * each service plays. It is the *family* paragraph that carries it now — it
   * used to be repeated on each of the six browser rows, which pushed every
   * row to four lines and buried the session state. The row still renders
   * `playKey` for the rows that have one (the Mini TV two, and a row whose
   * registry claim is unconfirmed), so neither half can go missing.
   */
  it('renders the family note, and how-it-plays on the rows that differ', () => {
    const body = code(menu);
    expect(body).toMatch(/connectors\.streaming\.body/);
    expect(body).toMatch(/p\.row\.playKey/);
    expect(body).toMatch(/p\.row\.sessionKey/);
  });

  /**
   * The command name and its argument, statically.
   *
   * `browser_session_probe` is query-by-domain, so the menu must hand it the
   * domains it is about to render. A no-argument call is the old contract, and
   * under the new one it would answer about nothing — which would render as
   * eight rows of `not-probed`. The dynamic half of this is in
   * `ConnectorsMenu.client-spec.tsx`, which checks the domains actually sent
   * against the domains actually on screen.
   */
  it('asks for sessions by domain, through site-sessions', () => {
    const body = code(menu);
    expect(body).toMatch(/siteSessions\(sessionProbeDomains\(\)\)/);
    expect(body).toMatch(/STREAMING_SERVICES\.map\(\(s\) => s\.domain\)/);
    // And never the no-argument call the old contract had.
    expect(body).not.toMatch(/siteSessions\(\)/);
    expect(body).not.toMatch(/site_sessions/);
  });

  /** And the forwarding address, so a moved family does not read as a deleted one. */
  it('says where the UADP services went', () => {
    expect(code(menu)).toMatch(/connectors\.uadp\.moved/);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The app window — the half that has never run
 * ──────────────────────────────────────────────────────────────────── */

/**
 * `streaming_app_open` exists, compiles, and is unit-tested on the Rust side.
 * At the time this file was written **nobody had ever seen the window open**,
 * because until this change nothing called it.
 *
 * That is the most dangerous state in this project's history of "built, tested,
 * unreachable" — fifteen logged instances — and these tests are the static
 * half of the fix. They assert the three things that each, on their own,
 * silently un-ship the feature:
 *
 *   • the menu importing the wrapper but never calling it;
 *   • the call being spelled `service_id`, which `#[tauri::command]` renames to
 *     `serviceId` on the wire, so the snake_case spelling arrives as a
 *     *missing-argument error at runtime* with nothing failing at build time;
 *   • the row offering it nowhere, which is the original complaint again.
 *
 * None of this proves a window opens. It proves the button is wired to the
 * command, with the argument spelled the way Rust reads it.
 */
describe('a streaming row can actually open the app window', () => {
  const commands = read('../../lib/commands.ts');

  it('routes through the typed wrapper rather than a bare invoke', () => {
    const body = code(menu);
    expect(menu).toMatch(/import \{ streamingAppOpen \} from '\.\.\/\.\.\/lib\/commands'/);
    expect(body).toMatch(/streamingAppOpen\(/);
    // Not a second, untyped path to the same command.
    expect(body).not.toMatch(/invoke\(/);
  });

  /**
   * The argument name, pinned as a literal.
   *
   * This is the exact shape of the defect that cost a full reconciliation pass
   * once already: Rust served `browser_session_probe(domains)` while TypeScript
   * called an argument-less `site_sessions`. Tauri's camelCase rename makes the
   * same mistake available again here, and it is invisible to `tsc`.
   */
  it('spells the argument serviceId, the way Tauri renames it', () => {
    const body = code(commands);
    expect(body).toMatch(/invoke\('streaming_app_open', \{ serviceId \}\)/);
    // The snake_case spelling would be accepted by TypeScript and refused by
    // Rust, at runtime, as a missing argument.
    expect(body).not.toMatch(/service_id/);
  });

  /**
   * The id, and never a URL.
   *
   * Rust owns the table of eight precisely so that this command cannot be used
   * to point a chrome-less webview with the user's real cookie jar at an
   * arbitrary host. A `url` argument appearing here would mean that boundary
   * had been moved into the frontend.
   */
  it('passes the service id and no URL', () => {
    expect(code(menu)).toMatch(/streamingAppOpen\(service\.id\)/);
    expect(code(commands)).toMatch(/streamingAppOpen = \(serviceId: string\)/);
    expect(code(commands)).not.toMatch(/streaming_app_open.*url/);
  });

  /**
   * The refusal reaches the user.
   *
   * `streaming_app_open` rejects with a sentence already written for a human.
   * Swallowing it would leave a button that does nothing — the same defect as
   * never wiring it at all, wearing a different hat.
   */
  it('shows what Rust refused instead of swallowing it', () => {
    const body = code(menu);
    expect(body).toMatch(/catch/);
    expect(body).toMatch(/connectors\.streaming\.app_failed/);
    expect(body).toMatch(/setAppError\(/);
  });

  /**
   * And it keeps no record of which windows are open, because
   * `streaming_app.rs` asks it not to: a second call focuses the window Tauri
   * already has, and a frontend copy of that fact could only ever be the stale
   * one — it is never told when the user closes the window.
   */
  it('tracks no open windows of its own', () => {
    const body = code(menu);
    expect(body).not.toMatch(/openWindows|openApps|setAppOpen\(/);
    // The one app-window signal there is holds a *failure*, not a roster.
    expect(body).toMatch(/appError/);
  });

  /** Both action slots are rendered, so neither row shape loses its way in. */
  it('renders the app action on the primary slot and on its own', () => {
    const body = code(menu);
    expect(body).toMatch(/p\.row\.actionKey/);
    expect(body).toMatch(/p\.row\.appKey/);
    expect(body).toMatch(/activateApp\(p\.row\)/);
  });
});
