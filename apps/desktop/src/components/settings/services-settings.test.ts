/**
 * The UADP services are still reachable, from their new home.
 *
 * ## Why this file exists at all
 *
 * The services used to headline the ⌘J menu and `connectors-reachable.test.ts`
 * proved they were mounted, bound and drawn. They moved to Settings → Services
 * because fifteen reference deployments at the top of a menu about watching
 * things is what the user called "raro" — but *moved*, not deleted: they are
 * the only screen that answers which services the registry holds, whether
 * discovery reached anything this round, and which services declare a sign-in
 * Astral has not wired.
 *
 * A re-home is exactly the moment a feature quietly stops existing. The old
 * reachability assertions did not transfer by themselves, so they are here, in
 * the same style and for the same reason: this project's recurring defect is
 * "built, tested, unreachable", logged fifteen times, and
 * `lib/connectors.test.ts` would pass in full with this pane mounted nowhere.
 *
 * ## Why a test reads source files as text
 *
 * `components/canvas/minitv-structure.test.ts` set the precedent and gives the
 * argument: when the property being asserted lives in a file the runtime
 * cannot be asked about, the test reads the file.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import en from '../../i18n/en';
import es from '../../i18n/es';
import { SETTINGS_TABS, isSettingsTab } from '../../lib/connector-intents';

const here = dirname(fileURLToPath(import.meta.url));
const read = (relative: string): string => readFileSync(join(here, relative), 'utf8');

const pane = read('ServicesSettings.tsx');
const topbar = read('../shell/Topbar.tsx');
// The sheet and its tab bar moved out of the topbar into their own component (#122).
const sheet = read('SettingsSheet.tsx');
const menu = read('../shell/ConnectorsMenu.tsx');

/** Source with block and line comments stripped, so prose cannot satisfy a test. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('the pane is mounted where a user can find it', () => {
  it('is imported and rendered by the settings sheet', () => {
    expect(sheet).toMatch(/ServicesSettings = lazy\(\(\) => import\('\.\/ServicesSettings'\)\)/);
    expect(code(sheet)).toMatch(/<ServicesSettings\s*\/>/);
  });

  /**
   * A tab that is drawn but never selected, or selectable but never drawn, is
   * the re-home failing silently. Both halves, pinned.
   */
  it('has a tab in the tab bar and a body behind it', () => {
    const body = code(sheet);
    expect(SETTINGS_TABS.map((t) => t.id)).toContain('services');
    expect(body).toMatch(/props\.tab === 'services'/);
    expect(body).toMatch(/For each=\{SETTINGS_TABS\}/);
  });

  /**
   * The tab list is one array because it used to be two hand-written literals
   * — the tab bar's, and the open-event handler's `tab === 'general' || tab ===
   * 'keys'`. Adding a third tab meant remembering both, and forgetting the
   * second would have silently ignored every request to open on Services.
   */
  it('validates an incoming tab against the one list, not a literal union', () => {
    expect(code(topbar)).toMatch(/isSettingsTab\(tab\)/);
    expect(code(topbar)).not.toMatch(/tab === 'general' \|\| tab === 'keys'/);
    expect(isSettingsTab('services')).toBe(true);
    expect(isSettingsTab('general')).toBe(true);
    expect(isSettingsTab('keys')).toBe(true);
    expect(isSettingsTab('nonsense')).toBe(false);
    expect(isSettingsTab(undefined)).toBe(false);
  });

  it('every tab has a label and a tooltip, in both languages', () => {
    for (const tab of SETTINGS_TABS) {
      for (const key of [tab.labelKey, `${tab.labelKey}_tip`]) {
        expect(en[key], `en is missing ${key}`).toBeTruthy();
        expect(es[key], `es is missing ${key}`).toBeTruthy();
      }
    }
  });

  /**
   * And the menu the services left says where they went, with a button that
   * goes there. A feature that moves without a forwarding address is a feature
   * the user concludes was deleted.
   */
  it('is reachable from the menu the services used to live in', () => {
    expect(code(menu)).toMatch(/openSettingsTab\(OPEN_SETTINGS_EVENT, 'services'\)/);
    expect(code(menu)).toMatch(/connectors\.uadp\.moved_action/);
    for (const key of ['connectors.uadp.moved', 'connectors.uadp.moved_action']) {
      expect(en[key], `en is missing ${key}`).toBeTruthy();
      expect(es[key], `es is missing ${key}`).toBeTruthy();
    }
  });
});

describe('the pane keeps no list of its own', () => {
  /**
   * Which UADP services exist is discovery's *live* result and changes while
   * the process runs. A TypeScript copy is a second source of truth for a fact
   * that moves, and it fails the worst way: a pane listing a service Astral
   * cannot reach, or omitting one it can, with nothing on screen to say which.
   */
  it('reads the catalog from the module that owns it', () => {
    expect(pane).toMatch(/from '\.\.\/\.\.\/lib\/connector-catalog'/);
    expect(code(pane)).toMatch(/connectorCatalog\(\)/);
  });

  it('writes down no service of its own', () => {
    const body = code(pane);
    // The reference deployment's service names. None of them belongs in a
    // component — they arrive from Rust or they do not arrive.
    for (const id of ['nova', 'atlas', 'beacon', 'echo', 'flame', 'herald', 'orbit', 'zinc']) {
      expect(body, `${id} is written into the pane`).not.toContain(id);
    }
  });

  it('makes every judgement with the shared pure functions', () => {
    expect(pane).toMatch(/from '\.\.\/\.\.\/lib\/connectors'/);
    const body = code(pane);
    expect(body).toMatch(/uadpRows\(/);
    expect(body).toMatch(/catalogVerdict\(/);
    expect(body).toMatch(/catalogIsLegacy\(/);
  });
});

describe('the three-way verdict survived the move', () => {
  /**
   * `mind.rs:817-830` records what it cost when "nothing is registered" and
   * "I reached nothing" shared one representation: a user whose network had
   * eaten every manifest probe got a cheerful chat reply. `catalogVerdict`
   * keeps them apart and adds a third for "nobody said"; this pane must render
   * whichever one it is rather than collapsing them into an empty list.
   */
  it('renders the verdict rather than an unqualified empty state', () => {
    const body = code(pane);
    expect(body).toMatch(/catalogVerdict\(c\)/);
    expect(body).toMatch(/case 'unknown'/);
    // A bare length check in place of the verdict is the regression.
    expect(body).not.toMatch(/services\.length === 0 \?/);
  });

  it('still admits when it is reading the older command', () => {
    expect(code(pane)).toMatch(/catalogIsLegacy\(catalog\(\)!\)/);
    expect(code(pane)).toMatch(/connectors\.uadp\.legacy_notice/);
  });

  /** A shape complaint from Rust is news the user is owed, never a silent list. */
  it('shows the catalog module’s own sentence when the fetch fails', () => {
    const body = code(pane);
    expect(body).toMatch(/catalogError\(\)/);
    // The retry is the callout's own button, wired to the same reload; the raw sentence sits behind Details.
    expect(body).toMatch(/onRetry=\{reload\}/);
    expect(body).toMatch(/details=\{catalogError\(\)\}/);
  });
});

describe('the actions are the ones that already existed', () => {
  /**
   * Astral has no "fetch this service" for a screen to call —
   * `lib/service-navigation.ts` establishes that activating a UADP destination
   * puts a question to the agent in the user's own words. A new fetch path here
   * would be a second way to do the same thing, and the second way rots.
   */
  it('asks the agent, and opens the publisher site in a browser panel', () => {
    const body = code(pane);
    expect(body).toMatch(/astral:submit-query/);
    expect(body).toMatch(/connectors\.uadp\.intent/);
    expect(body).toMatch(/dataStore\.spawnBrowserPanel\(/);
  });

  /**
   * Both actions leave the sheet. A chat answer or a browser panel appearing
   * behind a full-height settings sheet is the "the button worked and nothing
   * happened" failure, one layer up.
   */
  it('closes the settings sheet behind whichever action was pressed', () => {
    const body = code(pane);
    expect(body).toMatch(/CLOSE_SETTINGS_EVENT/);
    // Twice: once per action.
    expect(body.match(/CLOSE_SETTINGS_EVENT/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });
});
