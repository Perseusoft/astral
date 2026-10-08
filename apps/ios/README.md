# Astral — iOS and iPadOS

Native Swift / SwiftUI. Not a webview, not Tauri. (`apps/mobile/` is the older
Tauri shell and is unrelated to this directory.)

This is scaffolding: it builds, the responsive architecture is real and tested,
and the data is stubbed.

```bash
make              # list every command
make verify       # the layout engine + all 15 checks — no Xcode needed
make test         # 21 XCTest cases
make run          # build, install and launch on a simulator
make verify-core  # run the Swift <-> Rust layout contract check on a simulator
```

> **If Xcode commands say "requires Xcode" —** `xcode-select -p` reports what is
> *selected*, not what is *installed*. A machine can have `/Applications/Xcode.app`
> and still be pointed at CommandLineTools. Selecting it needs `sudo`; pointing at
> it does not:
> ```bash
> export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
> ```
> The `Makefile` does this for you when Xcode.app exists. This cost a full
> rebuild of the project's architecture around a constraint that was not real —
> see "What is verified".

---

## The one idea this code is built around

**Device class is an output of measuring the current window, never an input.**

On iPadOS the window your app gets is not the device:

| Situation | Window | Size class | `userInterfaceIdiom` |
|---|---|---|---|
| iPad Pro 12.9" in Slide Over | **320pt** | compact | `.pad` |
| iPad in Stage Manager, dragged | **anything**, continuously | either | `.pad` |
| iPad mini, portrait | 744pt | regular | `.pad` |
| iPhone 15 Pro Max, landscape | **932pt** | regular | `.phone` |

A 12.9" iPad can hand you a narrower window than an iPhone. A phone in landscape
is wider than most iPads in portrait. So `if UIDevice.current.userInterfaceIdiom
== .pad` is wrong in every row of that table, and it is the single most common
way an iPad layout breaks.

Accordingly:

- `WindowMetrics` (in `Sources/AstralLayout/`) is the **only** input to any
  layout decision. It carries a size, the safe-area insets, the two size classes
  and the Dynamic Type step. It deliberately has no `idiom`, no `isPad`, no
  device name — there is nothing on it to branch on.
- `CanvasShape` (`.single` / `.dual` / `.triple`) is the *output* — the measured
  answer to the question `UIDevice` usually gets asked.
- `SourceInvariants.noDeviceChecksInSources()` greps `AstralLayout`,
  `AstralCore` and `AstralUI` for `userInterfaceIdiom`, `UIDevice`,
  `UIScreen.main` and friends, and **fails the build check** if one appears in
  code. The rule is enforced, not remembered.
- `WindowMetricsReader` is the one `GeometryReader` in the app. It sits at the
  root, measures once, and publishes `\.windowMetrics`. Nested geometry readers
  disagreeing with each other is the other way these layouts go wrong.

### Foldables

The brief asked for phones, phablets, tablets and foldables. **Foldables are an
Android reality, not an iOS one** — Apple ships no folding device, there is no
hinge or posture API in iOS/iPadOS, and inventing an "iOS equivalent" would mean
writing code against a situation that cannot occur. The folding-device work
belongs in `apps/android/`.

What iPadOS has instead is the same problem in a different shape, and it is just
as real: **Stage Manager**, where the window resizes continuously while your
views are on screen, plus **Slide Over** and **Split View**. A layout that
handles an arbitrarily resizable window handles a fold too, which is why the
engine is written against a measurement and not against a set of named states.
`LayoutProperties.stageManagerDragIsMonotonic()` drags a window across 1,200
widths one point at a time and asserts the layout never goes backwards.

---

## The numbers are the desktop's

Every constant comes from `apps/desktop/src/lib/panel-layout.ts`, where the
reasoning for each one is in the comments. They are transcribed, not re-derived:

| | | |
|---|---|---|
| `MIN_COLUMN_WIDTH` | 360 | the floor the desktop already applies |
| `MIN_ROW_HEIGHT` | 300 | |
| `MAX_COLUMNS` | 3 | a fourth column makes 288pt cells |
| `PREFERRED_TILE_WIDTH` | 620 | past this a text column stops being comfortable |
| `GAP` | 16 | |
| `EDGE` | 10 | |

The point is that **Astral makes the same layout decision on every surface**: a
user who sees two panels side by side on an iPad sees the arrangement the desktop
would choose for a canvas of that width. `tile()` is ported from that file line
for line, with the same `floor`s in the same places.

That claim would rot silently, so it is a test:
`SourceInvariants.constantsMatchTheDesktop()` **reads the TypeScript** and
compares. Change 360 on the desktop and this fails here.

Three things iOS adds, all measured:

1. **The safe area comes off first.** A desktop window has no dynamic island or
   home indicator. An iPhone Pro Max in landscape loses 118pt to the sensor
   housing — a third of a readable column.
2. **Dynamic Type scales the floors.** 360pt is readable at the default text
   size. At `.accessibility3` it is not, and the right answer is one column of
   748pt, not two of 366pt. (This is where most apps break: they scale the font
   and leave the grid alone.)
3. **The sidebar comes off before tiling.** The desktop's `planArrival` is handed
   the *canvas*, not the window. Here the canvas is the detail column of a
   `NavigationSplitView`, so the sidebar is subtracted first — which is what makes
   the two surfaces agree at equal *canvas* widths rather than equal window
   widths.

### What each window decides

`make table` prints this live. Two panels:

```
                        window   sidebar shown        sidebar hidden
iPhone SE                 375pt  1 col @355           1 col @355
iPhone Pro Max portrait   430pt  1 col @410           1 col @410
iPhone Pro Max landscape  932pt  scrolls @458         2 cols @389
iPad Slide Over           320pt  1 col @300           1 col @300
Stage Manager             500pt  1 col @480           1 col @480
iPad Split View 50/50     795pt  1 col @439           2 cols @379
iPad portrait             768pt  1 col @412           2 cols @366
iPad landscape           1024pt  1 col @668 (620 cap) 2 cols @494
iPad Pro landscape       1366pt  2 cols @497          3 cols @438
```

Two things in there are worth noticing:

- **Three columns exist on exactly one configuration**: a 12.9" iPad Pro in
  landscape with the sidebar collapsed. Three columns need
  `3 × 360 + 2 × 16 = 1112pt` of canvas; with a sidebar shown that would need
  1448pt of window, and no iPad is that wide.
- **A phone in landscape holds two panels and an iPad in Slide Over holds one.**
  Same code, no device check. That is the whole argument in one row.

### Thresholds, asserted to the point

| | |
|---|---|
| 2 columns | window ≥ **756pt** (asserted at 755 and 756) |
| 3 columns | window ≥ **1132pt** (asserted at 1131 and 1132) |
| a sidebar | window ≥ **716pt** (320 + 16 + 360 + 20), and horizontal size class not compact |

A compact horizontal size class may **veto** a sidebar and can never **grant**
one. The system collapses a `NavigationSplitView` at a compact class whatever the
app asks, so claiming `.splitView` there would mean the reported decision and the
view on screen had drifted apart. It is not a device check: a compact class is
the system telling us the window is narrow, which is a measurement.

---

## Accessibility, from the start

- **Dynamic Type everywhere.** No view hardcodes a point size; the desktop's
  px scale is mapped onto `TextStyle`s (see `AstralTypography.swift`) and the
  system scales from there.
- **The layout survives the accessibility sizes**, which is the part that
  usually does not. Column, row and tile floors all scale, so:
  - iPad portrait at `.accessibility3` **loses its sidebar** (needs 992pt, has
    748) and two panels **scroll** rather than gridding.
  - iPad Pro landscape at `.accessibility1` drops from two columns to one.
  - `largerTextNeverAddsColumns()` asserts monotonicity across all 12 steps.
- **Rows and headers restack at accessibility sizes** rather than truncating.
  Nothing has a `lineLimit` that would clip a wrapped label.
- **VoiceOver**: one element per object row, read as a single utterance
  ("label, author someone-3, 21 likes, 30 minutes ago"); each panel is a
  container so the rotor can jump between them; and the canvas announces the
  *arrangement* ("3 panels, 2 across") because a sighted user can see that and a
  VoiceOver user otherwise cannot.
- **44pt touch targets** via `.astralTouchTarget()`, which sets the frame *and*
  the `contentShape` — without the latter the frame does nothing and only the
  visible 24pt is tappable. Asserted as a constant so it cannot be tidied away.
- **Safe areas**: the window is measured with the safe area ignored, so the
  insets are visible numbers, then re-applied deliberately. The composer's
  background runs into the bottom inset while nothing tappable sits under the
  home indicator.
- **Keyboard** avoidance is a `.safeAreaInset(edge: .bottom)`, which SwiftUI
  raises with the keyboard. No `UIResponder` notifications anywhere — doing it by
  hand is where the "composer hidden behind the keyboard" bug comes from.

## Appearance

Dark and light follow the system. Values are transcribed from
`apps/desktop/src/index.css` (`:root` is dark, `[data-theme="light"]` is light)
into `AstralPalette.swift`. The light values in particular are not eyeballed
counterparts of the dark ones — that file records that an earlier light palette
measured 2.33:1 to 4.14:1 and failed WCAG AA nearly everywhere, and the current
values were solved against the theme's most demanding surface. Re-deriving them
would have thrown that work away.

They are Swift rather than an asset catalog so a reviewer can put this file and
`index.css` side by side, and so the package builds without Xcode.

Following the system is a deliberate difference from the desktop, which has its
own theme toggle. On iOS the switch is in Settings and an app that ignores it is
the one behaving oddly. An in-app override exists (`AstralAppearance`) and
defaults to `.system`.

---

## The shared core is stubbed

A parallel agent is building the shared Rust core (UADP fetching, prism's
HTML→UADP derivation, the secret store), exposed to Swift through generated
bindings. **Those signatures do not exist yet.**

So `Sources/AstralCore/AstralCore.swift` is a protocol written from the call
sites, and `StubCore` satisfies it with fixture data. The contract that makes the
swap cheap:

- every view reaches it through `@Environment(\.astralCore)` — no view
  constructs a core, and no view imports a bindings module;
- every type crossing the boundary is plain Swift (`Sendable`, `Codable`, no FFI
  handles);
- everything is `async`, and the streaming call is an `AsyncThrowingStream`, so a
  callback-based Rust binding can be adapted at the boundary.

Landing the real core should be **one conforming type and one line in
`App/AstralApp.swift`**. If it needs more, the protocol was wrong and should be
fixed there rather than worked around in a view.

### What is stubbed

| | |
|---|---|
| All UADP data | `StubCore` fixtures: 12 posts, 9 transactions, 5 messages |
| Service list | three fixture manifests, one of them unauthenticated |
| Agent turn | streams plan steps, calls three services, two answer and **one always fails** |
| prism derivation | returns 6 fake articles marked `derived: true` |
| Secret store | an in-memory set of keys |
| Latency | simulated, so loading states are exercised rather than skipped |

Fixture labels are deliberately 40+ characters, because a short label never
reveals that a 300pt column wraps to eleven lines at `.accessibility5`. One
service always fails so the error path is on screen from day one. The running
app shows a banner saying the data is stubbed.

### What is needed from the Rust core

In the order the UI needs them:

1. `fetch(service, action, params) -> UADPResponse` — signed request, token
   injected on the Rust side. Must surface a per-service failure **without**
   failing the whole turn.
2. `connectedServices() -> [UADPManifest]` — for the sidebar; needs the service
   id, a display label, the declared actions and whether a credential exists.
3. `discover(origin) -> UADPManifest?` — `/.well-known/uadp.json`. **`nil` for a
   site with no manifest, not an error**: that is the common case and the one
   prism exists for.
4. `derive(from url) -> UADPResponse` — prism. Takes a URL, not HTML: the fetch,
   parse and derivation all belong on the Rust side. Responses must be flagged
   `derived` so the UI can say so.
5. `runAgent(prompt, history)` — a **stream** of planning steps, service calls,
   per-service responses, prose and a terminal event. Not a single result:
   Astral's design principles require the plan to be visible while it happens.
   A callback-based binding is fine; it will be wrapped.
6. Secret store — `store` / `has` / `delete`, scoped (`"byok"`). **Write-only**:
   there must be no "read secret" binding, so a user's key can never come back
   into Swift.

Shapes that matter: `UADPObject` needs the guaranteed base fields (`uadp_type`,
`id`, `ts`, `label`, `ext`) with `ext` as arbitrary JSON, because the renderer
degrades gracefully on a schema it has never seen by showing `label` plus
whatever in `ext` is text. `ai_hints` should arrive verbatim as JSON.

---

## Why the project file is not in the repository

**Decision: a Swift package holds all the code; `Astral.xcodeproj` is generated
from `project.yml` by XcodeGen and is gitignored.**

The three options and why this one:

- **A committed `.xcodeproj`** is a known source of merge pain. `project.pbxproj`
  is a generated-looking blob where two people adding a file on different
  branches conflict, and the conflict cannot be read or safely hand-resolved.
  With three agents working in parallel on this repo right now, that cost is not
  hypothetical.
- **A Swift package alone** cannot produce a signed `.app` or run on a
  simulator. It needs an app target.
- **A generated project** is a build step a newcomer has to discover — the real
  objection, and the only one, so it is answered directly rather than argued
  away:
  - `make` with no arguments prints every command, and `make open` generates and
    opens in one step;
  - `.gitignore` names `Astral.xcodeproj/` with a comment pointing here, so the
    *absence* of a project file explains itself;
  - `make project` checks for `xcodegen` and prints the `brew install` line
    rather than failing cryptically;
  - and critically, **you do not need the project for most work**. The layout
    engine, the theme, the core interface and all 15 checks build and run with
    `make verify` and the Swift toolchain alone.

That last point is what settles it: the generated file is small because almost
nothing is in it. The app target is `App/AstralApp.swift`, `App/Info.plist` and
signing settings. There is very little to merge, and a thing worth regenerating
rather than storing.

Two `Info.plist` keys are load-bearing and easy to lose: `UIRequiresFullScreen`
must be **false** (otherwise iPadOS gives the app the whole screen and no Slide
Over or Split View at all) and `UIApplicationSupportsMultipleScenes` must be
**true** (otherwise no Stage Manager). Either one wrong makes the entire
responsive layer unreachable. They are in `App/Info.plist` with comments.

---

## Layout

```
apps/ios/
  Package.swift            all the code lives here
  project.yml              the Xcode app target, as a manifest (generated, gitignored)
  Makefile                 start here
  App/                     the whole Xcode target: entry point + Info.plist
  Sources/
    AstralLayout/          pure arithmetic. No SwiftUI, no UIKit. Fully tested.
    AstralCore/            the protocol to the Rust core, plus StubCore
    AstralUI/              SwiftUI views, all stateless
    AstralAppShell/        the code that requires Xcode (see below)
    AstralLayoutChecks/    the expectation table, shared by both test runners
  Tools/LayoutCheck/       `swift run astral-layout-check` — a runner needing no Xcode
  Tests/AstralLayoutTests/ XCTest over the same table
```

`AstralUI` views are **stateless**: each is a function of `@Environment` and its
bindings, and none declares `@State`, `@AppStorage` or `@FocusState`. That is a
design rule worth having anyway — it is what lets every view be previewed at an
arbitrary window size, and it keeps state in one place — and it has a second
benefit, below.

`AstralAppShell` is the two views that own state (`AstralRootView`,
`CanvasScreen`) plus the previews. It is small on purpose.

---

## What is verified

Everything below was executed on this machine. Xcode 27, iOS 27 SDK, simulators.

| | |
|---|---|
| `AstralLayout`, `AstralContracts`, `AstralUI` compile | ✅ Swift 6, complete concurrency, zero warnings |
| 15 layout checks, 31 window cases, 8 properties | ✅ **15/15** — `swift run astral-layout-check` |
| The same table under XCTest | ✅ **21 tests, 0 failures** — `swift test` |
| Constant parity with the desktop TypeScript | ✅ a check that reads the `.ts` |
| No device checks in the sources | ✅ a check that greps them |
| **The app, built as an iOS `.app`** | ✅ `xcodebuild` — **BUILD SUCCEEDED** |
| **The app, running on a simulator** | ✅ iPhone 17 and iPad Pro 13", light and dark |
| **The app shell and the 14 previews** | ✅ type-check (they are in the built target) |
| **Swift ↔ Rust layout contract** | ✅ **20/20 agree** — `make verify-core`, on a simulator |
| The real core wired in end to end | ✅ launches and runs with `-astral-real-core` |

### What rendering found that nothing else could

Three defects survived a clean compile, 15 passing layout checks and 21 passing
tests, and died to a screenshot:

1. **The stub banner was an `.overlay`**, so it floated on top of the first line
   of the transcript. Correct arithmetic, correct types, wrong picture.
2. **Panels were not clipped to their cells.** A panel with more rows than its
   cell is tall overflowed into the grid row below and drew over the panel living
   there — a failed "Inbox" panel landed on top of a timeline. The layout
   assertions pass either way, because the *arithmetic* was right; only the
   compositing was wrong. The code comment claiming cells clip had been there
   since the first commit and was simply not true.
3. **Dynamic Type at `.accessibility5`** — verified by eye rather than by
   arithmetic: header, field rows and composer all restack, nothing truncates.

Two more died to actually running the tests: `XCTAssertFalse(try await …)` does
not compile (`XCTAssert*` takes an autoclosure, which cannot be `async`), and
`PanelFailure` had no public initialiser.

### Screenshots

`make demo` reproduces these.

| | |
|---|---|
| iPhone 17, 402×874pt | 1 column at 382pt — exactly `402 − 20` of edge inset |
| iPad Pro 13", portrait | 2 columns, sidebar collapsed, panels clipped to their cells |
| iPad Pro 13", `.accessibility5` | sidebar gone, 1 full-width column, everything restacked |

### Still not verified

| | |
|---|---|
| A physical device | only simulators were available |
| Stage Manager and Slide Over **by hand** | asserted at 1,201 widths in code, and the whole engine is width-driven, but no one has dragged a real window |
| VoiceOver read aloud | labels are set and reviewed; the speech was not heard |
| Anything against a live UADP service | the fixture hosts do not resolve; transport and policy are the core's and are unit-tested there |

---

## The shared Rust core is wired up

`crates/mobile-core` (branch `feat/mobile-core`) now exists. **This branch is
rebased onto it**, and `Bridge/` holds the integration: a `URLSession` transport,
a Keychain vault, and `MobileCoreAdapter` conforming to the protocol the views
were written against.

```bash
(cd ../../crates/mobile-core && ./generate-bindings.sh ios)   # the xcframework is gitignored
make verify-core
```

### Did "one conforming type and no view changes" hold?

**The views, yes.** Not one view changed. `UADPObject`, `UADPResponse` and
`UADPManifest` survived unaltered, because the core returns JSON and these were
already JSON-shaped.

**The protocol, no — in five places.** Recorded because a prediction that was
only half right is worth more written down than quietly patched:

1. **`connectedServices()` has no counterpart.** The core answers
   `serviceInfo(service:)` for one service and has no enumerate-all — correctly,
   since which services a user connected is app state. The adapter keeps the list
   and fans out.
2. **`UadpAnswer.itemsJson` is `[String]`.** The core does not model every UADP
   schema; decoding is the app's job. The right split, and more work than the
   stub implied.
3. **`RefractedObject` is an opaque handle, not a record.** No initialiser, and
   `json()` is its only field accessor — so content and provenance are the same
   read and a derived object cannot be passed on as though it were declared.
   `derive(from:)` had assumed a constructible struct. **The core is right and
   the protocol was wrong.**
4. **Secrets are synchronous.** Harmless, but drift.
5. **`runAgent` has no counterpart and should not.** The core has no agent loop
   by design. It stays on the stub until the gateway is wired, and the app's
   "stub data" banner still tells the truth.

### Two integration hazards worth knowing about

- **The module name collided with the generated class name.** UniFFI generates
  `class AstralCore`; this app's contracts module was also called `AstralCore`.
  Inside the app target the class shadows the module, making the protocol
  unreachable and the generated file fail with *"'AstralCore' inherits from
  itself"*. The generated name is not ours to change, so **the module is now
  `AstralContracts`**. Anything else binding this core will hit the same wall.
- **The generated Swift does not compile in Swift 6 language mode.**
  `uniffiTraitInterfaceCallAsync` passes an escaping closure as a `sending`
  parameter — an error, not a tunable warning, and unavoidable for anyone
  implementing `HttpTransport` (an async protocol written in Swift, called from
  Rust). Rather than drop the app to Swift 5, the generated file lives in its own
  `MobileCoreBindings` framework target at `SWIFT_VERSION: 5.0`; everything
  Astral wrote stays Swift 6 with complete concurrency checking. **This is
  upstream codegen to fix**; when it is, delete that target.

### Two layout engines, and why that is now safe

`crates/mobile-core/src/layout.rs` implements the same contract this package
does. Three implementations of one rule — TypeScript, Rust, Swift — is three
chances to drift, and drift here is invisible: each keeps passing its own tests
while the surfaces stop agreeing.

So they are pinned to each other, two different ways:

- `SourceInvariants.constantsMatchTheDesktop()` **reads** the TypeScript and
  compares the six constants.
- `LayoutContractCheck` **runs** the Rust engine and the Swift one against the
  same nine viewports and compares columns and widths. **20/20 agree**, verified
  on a simulator.

They agree because they are the same arithmetic, not because they were tuned to
match. Worth noting what each engine knows that the other does not, since that is
where a future divergence would be legitimate rather than a bug: Rust models
**folds** (hinge regions, forbidden bands) and Material-style window classes;
Swift models **Dynamic Type scaling** and the `NavigationSplitView` sidebar
threshold, which are iOS concerns the core should not carry.

If iOS ever needs more than capacity and column width from the layout, the right
move is to adopt `planLayout` as the source of truth and keep the Swift layer as
the iOS-specific overlay. Today the overlap is small enough that the contract
check is cheaper than the indirection.

### Foldables, revisited

Unchanged, and now with evidence: the Rust core carries real fold support
(`Fold`, `FoldPosture`, `Plan.regions`, `Plan.forbidden`) and **iOS passes
`fold: nil` because Apple ships no folding device and there is no posture API to
read one from.** That code is for `apps/android/`. iPadOS's analogous problem is
Stage Manager, handled as an arbitrarily resizable window throughout.

---

## Why the project file is not in the repository

**Decision: a Swift package holds all the code; `Astral.xcodeproj` is generated
from `project.yml` by XcodeGen and is gitignored.**

**Re-examined after Xcode turned out to be available, and kept — but one of the
three original reasons has to be withdrawn.**

What I argued before was partly a rationalisation of a constraint: "most work
needs no project at all" was true when no project could be opened. It is weaker
now. The project is also no longer nearly empty — it has two targets, an
xcframework dependency and a deliberate Swift-version exception.

What survives, and is stronger than before:

- **Merge pain.** `project.pbxproj` is a blob where two people adding a file on
  different branches conflict unresolvably. With two targets and framework
  references that churn is larger than it was, not smaller. Three agents are
  working in this repo right now.
- **A manifest can explain itself.** `project.yml` carries the comment saying
  *why* `MobileCoreBindings` is pinned to Swift 5 and when to delete it. That
  reasoning is the single most important thing in the build configuration and
  there is nowhere to put it in a pbxproj. This is the argument that actually
  decides it, and I did not have it the first time — it only appeared once the
  build had a non-obvious setting in it.
- **Discovery is answered by experience, not assertion.** `make project` printed
  the `brew install xcodegen` line; one command later it worked.

A committed `.xcodeproj` would be defensible if the project were elaborate and
rarely changed. It is neither.

---

## Layout

```
apps/ios/
  Package.swift            all the platform-independent code
  project.yml              the Xcode targets, as a commented manifest (generated, gitignored)
  Makefile                 start here
  App/                     entry point + Info.plist
  Bridge/                  the shared Rust core: transport, keychain, adapter, contract check
  Sources/
    AstralLayout/          pure arithmetic. No SwiftUI, no UIKit. Fully tested.
    AstralContracts/       the protocol to the Rust core, plus StubCore
    AstralUI/              SwiftUI views, all stateless
    AstralAppShell/        the two views that own state, plus the previews
    AstralLayoutChecks/    the expectation table, shared by both test runners
  Tools/LayoutCheck/       `swift run astral-layout-check` — a runner needing no Xcode
  Tests/AstralLayoutTests/ XCTest over the same table
```

`AstralUI` views are **stateless**: each is a function of `@Environment` and its
bindings. `AstralAppShell` owns the state. `Bridge/` is in the app target rather
than the package because it needs the xcframework, and a SwiftPM `binaryTarget`
pointing at a generated artefact would break `swift build` on any checkout that
had not run `generate-bindings.sh`.

## Next

1. Replace the remaining stub: `runAgent` is the only method still fixtures, and
   it belongs to the gateway rather than the core.
2. Type-specific renderers per UADP schema. The generic row degrades gracefully
   meanwhile, which is what the protocol asks for.
3. Drive Stage Manager and Slide Over by hand on a real iPad.
4. Passkey sign-in through `identity-broker`.
