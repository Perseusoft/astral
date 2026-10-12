/**
 * The Mini TV's shape, asserted against the source.
 *
 * ## Why a test reads a `.tsx` file as text
 *
 * The feature is "the video keeps playing", and in Solid that reduces to a
 * structural property: the player element must sit under exactly one
 * conditional, and that conditional's input must be the one signal that means
 * "a video is playing". `store/minitv.test.ts` proves the *signal* behaves —
 * one falsy→truthy flip across a hundred panel mutations. It cannot prove the
 * component still hangs the player off that signal, because a reactivity test
 * cannot see a structural edit.
 *
 * And the structural edit is the likely one. `FloatingPanel.tsx` is 7099 lines
 * and has taken two merges recently; the Mini TV will be touched by whoever
 * next needs a corner of the canvas. The specific regressions this guards
 * against are all one-liners that look harmless in review:
 *
 *   • wrapping the frame in `<Show when={!workspaceOpen()}>` to get it out of
 *     the way of a sidebar — which closes and reopens the video every time the
 *     sidebar is toggled;
 *   • moving the mount inside `Canvas` so it is "with the other canvas things"
 *     — which puts it in the same compiled template as the panel list;
 *   • rendering fullscreen through a `<Portal>` so it escapes `overflow:
 *     hidden` — which reparents the node, and a reparented `<video>` restarts.
 *
 * None of those three fails any other test in this repository. They all fail
 * here.
 *
 * `styles/color-scheme.test.ts` and `styles/theme-contrast.test.ts` set the
 * precedent for reading project files off disk in a test, and for the same
 * reason: the property being asserted lives in a file the runtime cannot be
 * asked about.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (relative: string): string => readFileSync(join(here, relative), 'utf8');

const miniTv = read('MiniTv.tsx');

/**
 * The same file with its prose removed.
 *
 * Needed because this file's own reasoning quotes the things it forbids — the
 * module doc explains at length why a `<Portal>` would restart the video and
 * why a reparented `<video>` goes back to zero. A naive search would then fail
 * on the explanation of the rule rather than on a break of it, which is a test
 * that punishes writing down why.
 *
 * The `//` case guards against `https://`, which is the one place a URL would
 * be mistaken for a comment. There are none in `MiniTv.tsx` today; the guard is
 * what stops that from becoming load-bearing.
 */
const code = miniTv
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, (_match, lead: string) => lead);
const app = read('../../App.tsx');
const canvas = read('Canvas.tsx');
const floatingPanel = read('FloatingPanel.tsx');

/** The gate: the one conditional the player's existence is allowed to hang on. */
const GATE = '<Show when={minitvChannel()}>';

describe('one conditional above the player', () => {
  it('hangs the player off minitvChannel() and nothing else', () => {
    expect(miniTv.split(GATE).length - 1, `expected exactly one \`${GATE}\``).toBe(1);
  });

  it('puts no other conditional between that gate and the player', () => {
    const gateAt = miniTv.indexOf(GATE);
    // The player-availability check is the boundary: its condition is the
    // module constant `MiniTvPlayer`, which is resolved once at import and can
    // never change, so it cannot cause a remount.
    const playerConditionAt = miniTv.indexOf('when={MiniTvPlayer}');
    expect(gateAt, 'the gate is missing').toBeGreaterThan(-1);
    expect(playerConditionAt, 'the player-availability check is missing').toBeGreaterThan(gateAt);
    // Back up to the tag the condition belongs to: prettier puts `<Show` and
    // its `when` on separate lines once the props no longer fit on one.
    const playerGateAt = miniTv.lastIndexOf('<Show', playerConditionAt);

    const between = miniTv.slice(gateAt + GATE.length, playerGateAt);
    const conditionals = [...between.matchAll(/<(Show|Switch|Match|For|Index)\b/g)].map(
      (m) => m[1],
    );
    expect(
      conditionals,
      `conditional(s) between the gate and the player: ${conditionals.join(', ')}. ` +
        'Anything reactive here recreates the <video> and restarts playback.',
    ).toEqual([]);
  });

  it('takes the player from its barrel, not from the component file', () => {
    // The barrel doc is explicit: "only what is exported here is promised;
    // everything else in this directory is internal and may change without
    // warning." Importing `MiniTvPlayer.tsx` would reach past the contract into
    // a file that is allowed to move.
    expect(code).toMatch(/import\('\.\.\/video'\)/);
    expect(code).not.toMatch(/['"]\.\.\/video\/MiniTvPlayer['"]/);
  });

  it('loads the player through a checked import, with no cast', () => {
    // This is the line the integration cared about most. While the player
    // arrived through `import.meta.glob` plus `as Component<MiniTvPlayerProps>`,
    // the window's props and the player's props were genuinely incompatible and
    // `tsc --noEmit -p apps/desktop` still reported **zero errors** — the cast
    // is where the divergence hid. Asserting the same two types through a
    // static import produced `TS2719: Two different types with this name exist,
    // but they are unrelated`.
    //
    // So: no glob, and no assertion on the way in. A static specifier inside a
    // dynamic import keeps the code-splitting the glob provided while letting
    // the compiler check the props, which it now does — a bogus prop on the
    // player was verified to fail the build.
    expect(code).not.toMatch(/import\.meta\.glob/);
    expect(code).not.toMatch(/as\s+(?:MiniTvPlayerModule|Component<MiniTvPlayerProps>)/);
    // Still lazy: the player and hls.js must stay out of the main chunk.
    expect(code).toMatch(/lazy\(async \(\) => \{/);
  });

  it('keeps the player-missing escape reachable', () => {
    // The escape used to hang off `<Show when={MiniTvPlayer}>`, which a static
    // import makes permanently true — so the notice and its "open the original"
    // button became unreachable. A dynamically imported chunk can still 404
    // behind a stale cache and a module can still throw while evaluating, and
    // both arrive as a thrown error rather than a falsy value, so the boundary
    // is what can still catch them.
    expect(code).toMatch(/<ErrorBoundary/);
    expect(code).not.toMatch(/when=\{MiniTvPlayer\}/);
  });

  it('has its pop-out routed to something that opens a window', () => {
    // `popOutMiniTv` dispatches `astral:minitv-popout`, and
    // `pip/transport.ts`'s `openPipWindowVerified` opens the window. At the
    // point the branches were merged, nothing connected them: the event had no
    // listener anywhere and the opener had no callers anywhere. Both halves
    // built, both halves tested, the feature impossible — pressing "float it
    // over everything" dispatched into an empty room and logged nothing,
    // because from the store's side the dispatch had succeeded.
    //
    // The listener is installed in `App.tsx`, next to `astral:read-agentic`
    // and `OPEN_LINK_EVENT`, which cross a module boundary the same way and
    // for the same reason: the store must not import `@tauri-apps/api`,
    // because the Mini TV has to work in web mode.
    const app = read('../../App.tsx');
    expect(app).toMatch(/installMiniTvPopoutBridge/);
    expect(app).toMatch(/onCleanup\(installMiniTvPopoutBridge\(\)\)/);
  });

  it('tells the player how much room its corner grips take', () => {
    // The grips are invisible, 12px, and painted above everything, because a
    // resize that works from two of four corners feels broken. The contract
    // states the other half of that — "the player must not place an
    // interactive control within `MINITV_GRIP_SIZE` pixels of a frame corner"
    // — and the player's control bar was padding 6px, so the outermost 6x6
    // pixels of its leftmost and rightmost buttons were a resize handle.
    //
    // The number travels as a prop rather than being imported by the player,
    // because the window owns layout: the PiP window has no grips and passes
    // nothing.
    expect(code).toMatch(/controlInset=\{MINITV_GRIP_SIZE\}/);
  });

  it('turns the player\u2019s own native-PiP button off', () => {
    // The window draws one "float it over everything" button that tries native
    // PiP and falls back to Astral's always-on-top window. The player's own
    // button would be a second control for the same intention with a worse
    // fallback story, and its doc says to turn it off in exactly this case.
    expect(code).toMatch(/nativePip=\{false\}/);
  });

  it('does not reimplement the player\u2019s snapshot conversion', () => {
    // `initialStateFromSnapshot` encodes two judgements that belong to the
    // player — that a live stream has no position worth resuming, and what
    // `preferredLevel: null` becomes. A second copy is a second place for it to
    // be wrong, so it is taken off the barrel.
    expect(code).toMatch(/playerModule\.initialStateFromSnapshot/);
    expect(code).not.toMatch(/snapshot\.live \?/);
  });

  it('polls nothing', () => {
    // `snapshot()` is synchronous by the player's contract, so anything that
    // needs a position takes one at the moment it needs it. A timer here would
    // mean a resume position up to a second stale, and a store write per tick.
    expect(code).not.toMatch(/setInterval/);
  });

  it('resolves the player once, at module scope', () => {
    // `const MiniTvPlayer = ...` at the top level. A per-render resolution —
    // `createMemo`, a signal, a prop — would be a reactive condition wearing
    // the boundary's clothes.
    expect(miniTv).toMatch(/^const MiniTvPlayer = /m);
  });
});

describe('the frame is never reparented', () => {
  it('does not use a Portal', () => {
    // Fullscreen is CSS on the element that already exists. A Portal is the
    // tempting way to escape `.astral-canvas-wrap`'s `overflow: hidden`, and
    // it moves the node, and moving the node restarts the video.
    expect(code).not.toMatch(/\bPortal\b/);
  });

  it('positions itself fixed, so no ancestor can clip it', () => {
    expect(miniTv).toMatch(/position: 'fixed'/);
  });

  it('expresses fullscreen as style on the same element', () => {
    // The two sides of the fullscreen ternary live in one style object, which
    // is what makes it impossible to express as two different elements.
    expect(miniTv).toMatch(/left: full \?/);
    expect(miniTv).toMatch(/width: full \?/);
  });
});

describe('nothing panel-shaped is imported', () => {
  it('reads no canvas or panel state at all', () => {
    // Every one of these changes when a panel arrives, moves, or is closed.
    // An import of any of them is the first half of a remount.
    for (const forbidden of [
      '../../store/data',
      '../../store/arrangement',
      '../../store/selection',
      '../../store/workspace',
      '../../store/chat',
      '../../store/cart',
    ]) {
      expect(miniTv, `MiniTv.tsx must not import ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('owns no playback: the player is rendered, not implemented', () => {
    // The file ownership line between this window and the player branch, as a
    // test. A `<video>` or an hls.js import appearing here means the two have
    // started doing each other's jobs.
    expect(code).not.toMatch(/<video\b/);
    expect(code).not.toMatch(/\bhls\b/);
    expect(code).not.toMatch(/<iframe\b/);
  });
});

describe('where it is mounted', () => {
  it('is mounted exactly once, in App.tsx', () => {
    expect(app.split('<MiniTv />').length - 1).toBe(1);
  });

  it('is mounted outside the panel tree', () => {
    // `Canvas` renders the panel list and `FloatingPanel` is one panel. A mount
    // in either puts the player in the same compiled template as the panels,
    // which is the one place it must never be.
    expect(canvas).not.toContain('MiniTv');
    expect(floatingPanel).not.toContain('<MiniTv');
  });

  it('is mounted after the main split, not inside it', () => {
    // `.astral-main-split` holds the workspace sidebar, the canvas wrap and the
    // chat sidebar, and the canvas wrap is `overflow: hidden`. `<InputBar />`
    // is the first thing after that row closes, so a mount below it is
    // provably outside all three.
    const inputBarAt = app.indexOf('<InputBar />');
    const miniTvAt = app.indexOf('<MiniTv />');
    expect(inputBarAt).toBeGreaterThan(-1);
    expect(miniTvAt).toBeGreaterThan(inputBarAt);
  });
});

describe('the drag gesture', () => {
  it('refuses to start inside the player’s own controls', () => {
    // The contract's selector, used rather than a local copy of it.
    expect(miniTv).toContain('MINITV_NO_DRAG_SELECTOR');
    expect(miniTv).toMatch(/closest\(MINITV_NO_DRAG_SELECTOR\)/);
  });

  it('only becomes a drag past the threshold', () => {
    // Under the threshold the press must reach whatever was underneath, which
    // over the video is play/pause.
    expect(miniTv).toContain('MINITV_DRAG_THRESHOLD');
  });

  it('tracks on the window, not the frame', () => {
    // A fast drag outruns the element under the cursor; a listener on the frame
    // stops receiving moves and the frame sticks mid-flight.
    expect(miniTv).toMatch(/window\.addEventListener\('pointermove'/);
  });

  it('listens for pointer events rather than OS drag-and-drop', () => {
    // `tauri.conf.json` sets `dragDropEnabled: false`, so there are no native
    // drag events to hear.
    expect(code).not.toMatch(/\bonDrag|\bdragstart\b|\bdragover\b|\bonDrop\b/);
  });
});

describe('it can always be closed', () => {
  it('draws its own close button rather than relying on the player', () => {
    expect(miniTv).toMatch(/label=\{t\('minitv\.close'\)\}/);
  });

  it('has a keyboard way out of fullscreen', () => {
    // At the document, in capture: focus may be inside a native webview, which
    // is a surface outside this document, and then an element handler never
    // fires. `LinkOpenDialog` found that the hard way.
    expect(miniTv).toMatch(/document\.addEventListener\('keydown', onKey, true\)/);
    expect(miniTv).toMatch(/event\.key !== 'Escape'/);
  });
});
