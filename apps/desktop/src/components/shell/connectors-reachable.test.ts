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
const brandMark = read('BrandMark.tsx');
const logos = read('../../lib/provider-logos.tsx');
const app = read('../../App.tsx');
const canvas = read('../canvas/Canvas.tsx');
const commandBar = read('../command/CommandBar.tsx');
// The tab shortcuts (⌘T, ⌘W, ⌘⇧[ / ], Ctrl+Tab) moved out of App.tsx (#214).
const tabKeys = read('../../lib/browser-tabs.ts');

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
    expect(code(tabKeys)).toMatch(/key === 't'/); // new tab / new browser panel
    expect(code(commandBar)).toMatch(/e\.key === 'k'/); // command bar
    expect(code(canvas)).toMatch(/e\.key\.toLowerCase\(\) !== 'z'/); // arrangement undo

    for (const [name, source] of [
      ['Topbar', topbar],
      ['App', app],
      ['browser tabs', tabKeys],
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
   * picker and the input bar use — via `BrandMark`, the one tile component the
   * menu and the mounted surface share. A second logo table, or a favicon
   * fetched from a brand's own server on every paint, would both be new
   * mechanisms where one already exists; the second is also a request to
   * Netflix every time the menu opens.
   */
  it('resolves marks with providerMark and hotlinks nothing', () => {
    expect(menu).toMatch(/import \{ BrandMark \} from '\.\/BrandMark'/);
    expect(code(menu)).toMatch(/<BrandMark seed=\{seed\(\)\}/);
    expect(brandMark).toMatch(/from '\.\.\/\.\.\/lib\/provider-mark'/);
    expect(code(brandMark)).toMatch(/providerMark\(props\.seed\)/);
    for (const [name, source] of [
      ['ConnectorsMenu.tsx', menu],
      ['BrandMark.tsx', brandMark],
    ] as const) {
      expect(code(source), `${name} hotlinks a mark`).not.toMatch(/favicon|<img|google\.com\/s2/i);
      // No second brand-colour table either: the one in `lib/provider-icon.ts`
      // is reached through `providerMark`, and a brand hex written here would
      // be a copy that drifts.
      expect(code(source), `${name} carries a brand hex`).not.toMatch(
        /#E50914|#00A8E1|#F47521|#9146FF/i,
      );
    }
  });

  /**
   * The glyph's colour is the resolver's answer, not a hardcoded white.
   *
   * Prime Video's `#00A8E1` and Crunchyroll's `#F47521` are their real brand
   * colours and both are under 3:1 against white — a white letter or logo on
   * either is an unreadable mark. `providerMark.ink` flips to near-black for
   * exactly those, and a tile that goes back to `color: '#fff'` silently
   * undoes it — for the logo as well, whose path is filled `currentColor`.
   */
  it('draws the mark glyph in the resolved ink rather than always white', () => {
    const body = code(brandMark);
    expect(body).toMatch(/color: mark\(\)\.ink/);
    expect(body).not.toMatch(/color: '#fff'/i);
    expect(code(logos)).toMatch(/fill="currentColor"/);
    expect(code(logos)).not.toMatch(/fill="#fff"/i);
  });

  /**
   * The ⌘J row and the mounted surface's header show the same service, so
   * they must draw the same mark — the defect `lib/provider-mark.ts` was
   * written to end was two surfaces composing one mark two ways. Both render
   * `BrandMark` and neither resolves a mark of its own.
   */
  it('draws the same tile in the menu and in the mounted surface header', () => {
    const surface = read('../streaming/StreamingPanelBody.tsx');
    expect(code(surface)).toMatch(/<BrandMark seed=\{props\.serviceId\}/);
    for (const [name, source] of [
      ['ConnectorsMenu.tsx', menu],
      ['StreamingPanelBody.tsx', surface],
    ] as const) {
      expect(code(source), `${name} resolves a mark itself instead of using BrandMark`).not.toMatch(
        /providerMark\(|logoForVendor\(|providerBadge\(/,
      );
    }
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

/* ────────────────────────────────────────────────────────────────────
 * The mounted surface — the half that has never mounted
 * ──────────────────────────────────────────────────────────────────── */

/**
 * `streaming_app_mount` compiles, is unit-tested in Rust, and **has never
 * mounted anything**: this wiring is its first caller. The window version
 * reached the same state once and then worked on the first press, which is the
 * best argument for pinning the three things that silently un-ship it:
 *
 *   • the panel kind existing but never being rendered, so the surface is a
 *     module nothing reaches — this project's recurring defect, logged fifteen
 *     times;
 *   • the row offering the mounted surface nowhere, which is the user's
 *     correction ignored while the code to answer it sits in the tree;
 *   • the tab id being **rebuilt** instead of kept. That one is the dangerous
 *     one and it is why there is a static assertion as well as a dynamic one:
 *     `browser_tab_hide`, `set_bounds`, `close` and `toggle_devtools` all
 *     `Ok(())` for a webview they cannot find, so a wrong id does not fail —
 *     it leaves a player painted over the canvas that ignores every command,
 *     with nothing in any log.
 *
 * None of this proves a player appears. It proves the press reaches the
 * command, that the surface that positions it is mounted where a user can get
 * to it, and that nothing in the frontend writes a tab id of its own.
 */
describe('a streaming row can actually mount inside Astral', () => {
  const commands = read('../../lib/commands.ts');
  const surface = read('../streaming/StreamingPanelBody.tsx');
  const streamingStore = read('../../store/streaming.ts');
  const floatingPanel = read('../canvas/FloatingPanel.tsx');
  const browserPanel = read('../browser/BrowserPanelBody.tsx');

  it('spells the argument serviceId and takes a frame, never a URL', () => {
    const body = code(commands);
    expect(body).toMatch(/invoke<string>\('streaming_app_mount', \{ serviceId, \.\.\.bounds \}\)/);
    expect(body).toMatch(/streamingAppMount = \(\s*serviceId: string,/);
    // The snake_case spelling would satisfy TypeScript and arrive at Rust as a
    // missing-argument error, at runtime. Asserted for the whole file.
    expect(body).not.toMatch(/service_id/);
    // Rust owns the table of eight precisely so this cannot be pointed
    // anywhere; a `url` parameter here would mean that boundary had moved.
    expect(body).not.toMatch(/streaming_app_mount[\s\S]{0,120}url/);
  });

  /** The wrapper hands back Rust's id rather than returning void. */
  it('returns the tab id to the caller', () => {
    expect(code(commands)).toMatch(/streamingAppMount[\s\S]{0,200}Promise<string>/);
  });

  /**
   * Nothing in the frontend writes a tab id.
   *
   * The id is guessable — `streaming-app-<serviceId>` — which is exactly what
   * makes deriving it tempting and exactly why it must not be. The grep is for
   * the prefix itself, in code, in the three files that could plausibly build
   * one.
   */
  it('never builds a tab id, in the store, the surface or the menu', () => {
    for (const [name, source] of [
      ['store/streaming.ts', streamingStore],
      ['StreamingPanelBody.tsx', surface],
      ['ConnectorsMenu.tsx', menu],
    ] as const) {
      expect(code(source), `${name} writes a streaming tab id of its own`).not.toMatch(
        /['"`]streaming-app-|streaming-app-\$\{/,
      );
      expect(code(source), `${name} writes a webview label of its own`).not.toMatch(
        /astral-tab-/,
      );
    }
    // And the store is the only thing that supplies one, from what Rust said.
    expect(code(streamingStore)).toMatch(/streamingAppMount\(/);
    expect(code(streamingStore)).toMatch(/tabId/);
  });

  /**
   * The two commands Rust refuses on a mounted id take a **URL from
   * TypeScript**, which is the capability the id-only argument exists to
   * remove. Neither the store nor the surface may reach for them — the refusal
   * is a sentence naming the five that work, not an invitation to route around
   * it.
   */
  it('drives the surface with the five commands that work, and not the two that refuse', () => {
    const body = code(streamingStore);
    for (const allowed of [
      'browserTabSetBounds',
      'browserTabHide',
      'browserTabClose',
      'browserTabToggleDevtools',
    ]) {
      expect(body, `the store cannot ${allowed}`).toMatch(new RegExp(`${allowed}\\(`));
    }
    for (const refused of ['browserTabOpen', 'browserTabNavigate', 'browser_tab_navigate']) {
      expect(body, `the store reaches for ${refused}, which Rust refuses`).not.toMatch(refused);
    }
    expect(code(surface)).not.toMatch(/browserTabNavigate|browserTabOpen/);
  });

  /**
   * The surface is mounted where a user can reach it.
   *
   * A `kind: 'streaming'` panel that `FloatingPanel` does not dispatch on is a
   * panel with an empty body, and nothing about it would fail to compile.
   */
  it('is rendered by FloatingPanel on the streaming kind', () => {
    expect(floatingPanel).toMatch(
      /import \{ StreamingPanelBody \} from '\.\.\/streaming\/StreamingPanelBody'/,
    );
    const body = code(floatingPanel);
    expect(body).toMatch(/<StreamingPanelBody/);
    expect(body).toMatch(/props\.panel\.kind === 'streaming'/);
    expect(body).toMatch(/serviceId=\{props\.panel\.streamingServiceId!\}/);
    // And excluded from the data-panel body, or both would draw at once.
    expect(body).toMatch(/props\.panel\.kind !== 'streaming'/);
  });

  /** And the row's press reaches it, through the spawner and not an invoke. */
  it('opens it from the menu through the panel spawner', () => {
    const body = code(menu);
    expect(body).toMatch(/dataStore\.spawnStreamingPanel\(service\.id, service\.name\)/);
    expect(body).toMatch(/p\.row\.mountKey/);
    expect(body).toMatch(/activateMount\(p\.row\)/);
    // The geometry the command needs is the panel's, and only the panel knows
    // it — so the menu invokes nothing itself. (The no-`invoke(` assertion for
    // this file lives in the app-window block above.)
    expect(body).not.toMatch(/streamingAppMount\(/);
  });

  /**
   * The positioning machinery is the browser panel's, reused rather than
   * reinvented — which is what makes the five `browser_tab_*` commands enough.
   *
   * Each of these is a rule that exists because its absence was observed: a
   * native webview paints above all HTML, so it covers panels stacked over it
   * and any overlay that does not register a blocker; and narrowing one reflows
   * the embedded page, so a horizontal clip has to hide it rather than squash
   * it.
   */
  it('positions itself the way the browser panel does', () => {
    const body = code(surface);
    for (const rule of [
      /ResizeObserver/,
      /getBoundingClientRect/,
      /astral-canvas-wrap/,
      /draggingPanelId\(\)/,
      /resizingPanelId\(\)/,
      /requestAnimationFrame/,
      /browserOverlays\.isBlocked\(\)/,
      /isOccludedBySiblingPanel/,
    ]) {
      expect(body, `the surface dropped ${rule}`).toMatch(rule);
      expect(code(browserPanel), `${rule} is no longer the browser panel's rule`).toMatch(rule);
    }
  });

  /**
   * Chromeless means chromeless. There is no URL to show and
   * `browser_tab_navigate` refuses this id, so an address bar here would be a
   * control wired to a refusal — worse than no control.
   */
  it('draws no address bar and no navigation', () => {
    const body = code(surface);
    expect(body).not.toMatch(/<input/);
    expect(body).not.toMatch(/browser\.url_placeholder|browser\.back|browser\.forward|browser\.reload/);
  });

  /**
   * It can fill the content area, and say so in words.
   *
   * The whole complaint is about things not feeling like an app, and a DRM
   * player in a small clipped child webview is the plausible place for that to
   * disappoint. The gesture is labelled rather than an icon, and the size comes
   * from `canvasSize()` — measured off `.astral-canvas` — because the clip rule
   * *hides* a webview that overhangs the canvas, so a guessed sidebar width
   * would make the player vanish rather than merely sit wrong.
   */
  it('can fill Astral, and can be shrunk back, with both labelled', () => {
    const body = code(surface);
    expect(body).toMatch(/canvasSize\(\)/);
    expect(body).toMatch(/streaming\.surface\.fill/);
    expect(body).toMatch(/streaming\.surface\.shrink/);
    expect(body).toMatch(/dataStore\.resizePanel\(/);
    expect(body).toMatch(/dataStore\.movePanel\(/);
    // No sidebar arithmetic, in either file that sizes a webview-bearing panel.
    expect(body).not.toMatch(/innerWidth - \d+/);
    expect(
      code(floatingPanel),
      'maximize went back to guessing the sidebar width, which hides a native webview',
    ).not.toMatch(/innerWidth - 290/);
  });

  /** The panel kind carries an id and never a URL. */
  it('persists the service id, not an address', () => {
    const data = code(read('../../store/data.ts'));
    expect(data).toMatch(/streamingServiceId/);
    expect(data).toMatch(/kind: 'streaming'/);
    expect(data).not.toMatch(/streamingUrl/);
  });

  /** Rust's refusal reaches the user, where the player would have been. */
  it('shows what Rust refused rather than a blank rectangle', () => {
    const body = code(surface);
    expect(body).toMatch(/streamingStore\.error\(/);
    expect(body).toMatch(/streaming\.surface\.failed/);
  });
});
