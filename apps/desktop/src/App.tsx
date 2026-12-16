import { type Component, createSignal, createEffect, onMount, onCleanup, Show, For, Suspense, lazy } from 'solid-js';
import { createStore } from 'solid-js/store';
import { TooltipLayer } from '@astral/astral-ui';
import Topbar from './components/shell/Topbar';
import InputBar from './components/shell/InputBar';
import Canvas from './components/canvas/Canvas';
import MiniTv from './components/canvas/MiniTv';
import { installMiniTvPopoutBridge } from './lib/minitv-popout';
import { installStreamingMediaBridge } from './store/streaming-media';
import { devmcpEnabled, installDevMcpBridge } from './store/devmcp';
import { installDefaultBrowserBridge } from './store/default-browser';
import { SHOW_CHAT_EVENT, installBrowserAgentBridge } from './store/browser-agent';
import { installChatConfirmBridge } from './store/chat-confirm';
import { installDevtoolsErrorsBridge } from './store/devtools-errors';
import { installDevtoolsActivityBridge, toggleDrawer } from './store/devtools-activity';
import { installPluginsBridge } from './store/plugins';
import { setPluginBackend, setTestsBackend } from './lib/commands';
import { installTestsBridge } from './store/saved-tests';
import ChatPanel from './components/panels/ChatPanel';
import CartPanel from './components/panels/CartPanel';
import WorkspaceSidebar, { CopyToast } from './components/panels/WorkspaceSidebar';
import NoteAssistant from './components/shell/NoteAssistant';
const WelcomeDialog = lazy(() => import('./components/shell/WelcomeDialog'));
import LinkOpenDialog from './components/shell/LinkOpenDialog';
const WhatsNewDialog = lazy(() => import('./components/shell/WhatsNewDialog'));
const ErrorReportsNotice = lazy(() => import('./components/shell/ErrorReportsNotice'));
const AgentFilesNotice = lazy(() => import('./components/shell/AgentFilesNotice'));
const UpdateNotice = lazy(() => import('./components/shell/UpdateNotice'));
const BookmarksImportDialog = lazy(() => import('./components/bookmarks/BookmarksImportDialog'));
import { installPrivateWindowShortcut } from './store/browser-profiles';
import { isBookmarkShortcut, toggleStarForPanel } from './components/bookmarks/BookmarkStar';
import { installBookmarksBridge } from './store/bookmarks';
import { installBrowserZoomBridge } from './store/browser-zoom';
import { installBrowserFindBridge } from './store/browser-find';
import { installBrowserReloadBridge } from './store/browser-reload';
import { installTabwinBridge } from './store/tabwin';
const TourGuide = lazy(() => import('./components/shell/TourGuide'));
import { cartStore } from './store/cart';
import { chatStore } from './store/chat';
import { dataStore, frontmostBrowserTabId } from './store/data';
import { installTabShortcuts, tabUrl } from './store/browser-tabs';
import { browserStore } from './store/browser';
const ResourcesView = lazy(() => import('./components/dev/ResourcesView').then((m) => ({ default: m.ResourcesView })));
import { notesStore } from './store/notes';
import { debouncedSave, loadSession } from './store/persist';
import { chatEnabled, adoptExistingByok, setChatEnabled, hasSavedWorkspace } from './store/chat-enabled';
import { chatMode, restoreChatMode, setChatMode } from './store/chat-mode';
import { startupMode } from './store/startup';
import { buildWorkspaceSnapshot, planRestore } from './lib/session-restore';
import { activeArrangement, restoreArrangement } from './store/arrangement';
import { byokLlmHasKey } from './lib/commands';
import { demoMode } from './store/demoMode';
import { useBrowserBlocker } from './store/browser';
import { useNativeOccluderWatch } from './store/native-occlusion';
import { welcomeStore } from './store/welcome';
import { tourStore } from './store/tour';
import { createTourOffer } from './store/tour-offer';
import { introduceAstral } from './store/first-run';
import { notifOpen, setNotifOpen } from './store/notifications';
import { workspaceOpen, setWorkspaceOpen } from './store/workspace';
import { pendingLink } from './store/link-open';
import { routeLink } from './lib/link-router';
import { OPEN_LINK_EVENT, type OpenLinkRequest } from '@astral/uadp-renderer';
import { initVoiceBridge } from './store/voice';
import { startUpdateWatch } from './store/updates';
import { startWhatsNewWatch } from './store/whats-new';
import { startErrorReportsWatch } from './store/error-reports';
import { startAgentFilesWatch } from './store/agent-files';
import { restoreModelChoice } from './lib/model-restore';
import { modelChoice, setModelChoice } from './store/model-choice';
import { isMac, isTauri } from './lib/platform';
import { agentSetModel } from './lib/commands';
import { t } from './i18n';

// Demo notification fixtures. A store (not a plain array) so opening one can
// reactively mark it read. Text is held as i18n keys and rendered through
// `t()` at read time, so a language switch updates them in place.
const [allNotifications, setAllNotifications] = createStore([
  { iconPath: 'M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82z M7 7h.01', key: 'notif.macbook', timeKey: 'time.ago_m', timeN: '2', color: '#f59e0b', unread: true },
  { iconPath: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z', key: 'notif.message', timeKey: 'time.ago_m', timeN: '15', color: '#3b82f6', unread: true },
  { iconPath: 'M12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6', key: 'notif.payment', timeKey: 'time.ago_h', timeN: '1', color: '#22c55e', unread: true },
  { iconPath: 'M4 22h16a2 2 0 002-2V4a2 2 0 00-2-2H8a2 2 0 00-2 2v16a2 2 0 01-2 2zm0 0a2 2 0 01-2-2v-9c0-1.1.9-2 2-2h2 M14 2v6l-2-1-2 1V2', key: 'notif.news', timeKey: 'time.ago_h', timeN: '2', color: '#8b5cf6', unread: false },
  { iconPath: 'M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z', key: 'notif.shipped', timeKey: 'time.ago_h', timeN: '3', color: '#f97316', unread: false },
  { iconPath: 'M9 18V5l12-2v13 M9 18c0 1.66-1.34 3-3 3s-3-1.34-3-3 1.34-3 3-3 3 1.34 3 3zm12-2c0 1.66-1.34 3-3 3s-3-1.34-3-3 1.34-3 3-3 3 1.34 3 3z', key: 'notif.playlist', timeKey: 'time.ago_h', timeN: '5', color: '#ec4899', unread: false },
]);

// Demo-gated notifications: only shown when demoMode is ON
const NOTIFICATIONS = () => demoMode() ? allNotifications : [];

// Full-content dialog for a clicked notification — null when closed.
const [openNotifIdx, setOpenNotifIdx] = createSignal<number | null>(null);

const MAX_PERSISTED_MESSAGES = 100;

// Same rule as `isDevtoolsShortcut` in components/dev/DevtoolsDrawer.tsx,
// kept here so the shortcut works without loading the drawer's chunk.
// `code`, not `key`: Option turns `i` into `ˆ` on a Mac keyboard.
function isDevtoolsShortcut(e: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>): boolean {
  const isI = e.code === 'KeyI' || e.key.toLowerCase() === 'i';
  return isI && e.altKey && !e.shiftKey && (isMac() ? e.metaKey : e.ctrlKey || e.metaKey);
}

const App: Component = () => {
  // The chat's position is `store/chat-mode.ts` (saved), and whether the chat
  // exists at all is `store/chat-enabled.ts` (#209). Every place that shows it
  // below checks `chatEnabled()` first.
  // Saving the workspace is held back until the restore below has run, so an
  // empty canvas at startup cannot overwrite the saved one.
  let workspaceRestored = false;

  // ── Hide native browser webviews when overlays open ─────────────────
  // Native webviews always render above HTML (OS layer), so any modal/sheet/
  // dropdown would be covered by them. These blockers move them off-screen
  // while the corresponding overlay is visible.
  useBrowserBlocker('notifications', () => notifOpen());
  useBrowserBlocker('cart', () => cartStore.open);
  useBrowserBlocker('welcome', () => welcomeStore.open);
  // A native webview renders above all HTML, so a browser panel would sit on top
  // of the tour. Same treatment as every other overlay.
  useBrowserBlocker('tour', () => tourStore.active);
  // The link chooser is the overlay this matters most for, and the reason is
  // circular in a way that is easy to miss: one of the two things it offers is
  // "open a browser panel", so by the second link the user clicks there is
  // already a native webview on screen — covering the dialog that asked. A
  // modal nobody can see, with the keyboard trapped inside it, is worse than no
  // modal. Verified by hand with a browser panel open underneath; see the
  // report.
  useBrowserBlocker('link-open', () => pendingLink() !== null);
  // Menus, popovers and toolbars that are not full-screen: hide only the
  // native webviews they actually cross, not every one (store/native-occlusion.ts).
  useNativeOccluderWatch();

  // ── Session persistence ───────────────────────────────────────────
  onMount(() => {
    // Talk mode: speak the agent's replies aloud when enabled. A no-op while
    // the loop is withheld (TALK_MODE_ENABLED in lib/features.ts) — the call
    // stays so the wiring is here, and intact, when it is turned back on.
    initVoiceBridge();

    // ── The model the user already picked ─────────────────────────────
    // `model-choice` restores the pick from localStorage into the signal, which
    // lights up the tick; nothing used to tell RUST. So after a restart — and
    // installing a new build is a restart — the picker showed DeepSeek while
    // `AstralMind::model_override` was still `None`, every BYOK turn went to
    // the default model, and web mode could not even report the substitution
    // because it did not know a pick existed. See `lib/model-restore.ts`.
    void restoreModelChoice({
      isTauri,
      stored: modelChoice,
      setModel: agentSetModel,
      clear: () => setModelChoice(''),
      onRefused: ({ id, reason }) =>
        console.error('[astral] stored model refused, reset to Auto:', id, reason),
    });

    // The updater's only ambient behaviour: one quiet check a few seconds after
    // launch, whose entire visible effect is a dot on the settings button. No
    // dialog — Tauri 2 has no built-in one, and a prompt on every launch is how
    // people learn to dismiss prompts unread. The offer lives in Settings →
    // General, beside the version number. A no-op outside a Tauri host.
    onCleanup(startUpdateWatch());

    // Release notes after an update: one local read shortly after launch. The
    // dialog itself waits for the welcome dialog and the tour (see its
    // `suppressed` below). Never throws; a no-op outside a Tauri host.
    onCleanup(startWhatsNewWatch());

    // Error reports (#94): a non-modal notice when a report waits for a decision.
    onCleanup(startErrorReportsWatch());

    // Agent files Astral installed (#167): what a startup refresh updated, or what is still old.
    onCleanup(startAgentFilesWatch());

    // Restore chat
    const savedChat = loadSession<{ messages: any[] }>('chat');
    if (savedChat?.messages?.length) {
      chatStore.restoreMessages(savedChat.messages);
      if (import.meta.env.DEV) console.log(`[session] Restored ${savedChat.messages.length} chat messages`);
    }
    // Restore workspace panels: same tabs, same order, the same one in front,
    // each browser tab at the URL it was on. "Start fresh" restores none.
    // Read before anything can overwrite it: a saved workspace means this is not a new install.
    const hadWorkspace = hasSavedWorkspace(localStorage);
    const savedWork = loadSession<{ panels: any[]; nextZ: number; activeId?: string | null; arrangement?: any }>('workspace');
    const plan = planRestore(startupMode(), savedWork);
    if (plan) {
      dataStore.restorePanels(plan.panels, plan.nextZ);
      if (plan.activeId) dataStore.bringToFront(plan.activeId);
      if (plan.arrangement) restoreArrangement(plan.arrangement);
      if (import.meta.env.DEV) console.log(`[session] Restored ${plan.panels.length} panels`);
    }
    // The chat's position follows the same setting.
    if (startupMode() === 'continue') restoreChatMode();
    workspaceRestored = true;

    // Chat on for users who saved a BYOK key before the setting existed (#209).
    void adoptExistingByok(byokLlmHasKey).then((found) => {
      if (found) setChatEnabled(true);
    });
    // Restore notes/todos/clipboard
    const savedNotes = loadSession<{ items: any[] }>('notes');
    if (savedNotes?.items?.length) {
      notesStore.restore(savedNotes.items);
      if (import.meta.env.DEV) console.log(`[session] Restored ${savedNotes.items.length} notes/todos/clipboard items`);
    }

    // ── First run: Astral renders Astral ──────────────────────────────
    // After the restores, never before: the introduction only happens on an
    // empty canvas, and whether the canvas is empty is not known until the
    // session has had its chance to fill it. Self-guarded and never throws —
    // see `store/first-run.ts`.
    // "Start fresh" for someone who already has a workspace is a choice, not a first run.
    if (!(startupMode() === 'fresh' && hadWorkspace)) void introduceAstral();

    // ── "Read in agentic mode" — transforms a web URL into a UADP object ──
    // Strategy, in order:
    //   0. Ask the gateway's shared cache (`/v1/prism/refract`): one trusted
    //      prism, run once for everyone, in Valkey. A hit is ~1 ms and the
    //      object says `derived.by: "gateway"` with its retrieval time, so the
    //      badge can show the age of a copy made for someone else (§24.8).
    //      A URL that is itself a secret is never sent; every failure — gateway
    //      down, service not deployed, site blocking datacentre addresses, the
    //      floor — falls through to step 1 in bounded time.
    //   1. Fetch HTML locally via Tauri command (user's machine, Chrome-like
    //      headers, residential IP → passes bot detection), then
    //   2. refract it with `prism` on this machine: what the page DECLARES
    //      (JSON-LD, OpenGraph) or is built like becomes a typed object —
    //      article, product, video, post — with a `derived` mark (§24) and no
    //      model involved. Only when prism's honest answer is the floor
    //      (`uadp:web_page`: nothing on the page says what it is) does
    //   3. the raw HTML go to the gateway for Readability parsing, which reads
    //      the page's shape more aggressively and marks its result the same
    //      way. Falls back to gateway-side fetch if Tauri invoke is unavailable
    //      (playground, web).
    const handleReadAgentic = async (e: Event) => {
      const { url } = (e as CustomEvent).detail;
      if (!url) return;
      if (import.meta.env.DEV) console.log(`[agentic] Extracting article from ${url}`);

      const gw =
        (import.meta as any).env.VITE_GATEWAY_URL ||
        (import.meta.env.DEV
          ? 'http://localhost:4030'
          : 'https://astral-gateway.perseusoft.tech');

      try {
        // Step 0: the shared cache. Anything but a typed gateway derivation
        // means "do it here", which is what every step below does.
        try {
          const { refractViaGateway } = await import('./lib/prism-remote');
          const { language, resolveLanguage } = await import('./store/language');
          let shareable: ((u: string) => Promise<boolean>) | null = null;
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            shareable = (u) => invoke<boolean>('prism_shareable', { url: u });
          } catch {
            shareable = null;
          }
          const remote = await refractViaGateway(url, {
            gatewayUrl: gw,
            language: resolveLanguage(language()),
            shareable,
          });
          if (import.meta.env.DEV) console.log(`[agentic] gateway prism: ${remote.status}${remote.detail ? ` (${remote.detail})` : ''}`);
          if (remote.object) {
            dataStore.spawnDetailPanel({
              id: remote.object.id as string,
              serviceId: 'prism-gateway',
              uadpType: remote.object.uadp_type as string,
              data: remote.object,
              receivedAt: Date.now(),
            });
            return;
          }
        } catch (remoteErr) {
          if (import.meta.env.DEV) console.log('[agentic] gateway prism unavailable, deriving locally:', (remoteErr as any)?.message);
        }

        // Step 1: try local fetch via Tauri (bypasses bot detection)
        let html: string | null = null;
        try {
          const { fetchUrlInUserLanguage } = await import('./lib/content-language');
          html = await fetchUrlInUserLanguage(url);
          if (import.meta.env.DEV) console.log(`[agentic] Local fetch OK (${(html.length / 1024).toFixed(0)} KB)`);
        } catch (localErr) {
          if (import.meta.env.DEV) console.log(`[agentic] Local fetch unavailable, using gateway:`, (localErr as any)?.message);
        }

        // Step 2: refract on-device. A typed result is the answer; the page
        // never leaves the machine. The floor falls through to step 3.
        if (html) {
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            const derived = await invoke<Record<string, unknown>>('prism_refract', { url, html });
            const uadpType = derived.uadp_type as string;
            if (import.meta.env.DEV) {
              const mark = derived.derived as { method?: string; signals?: string[] } | undefined;
              console.log(`[agentic] prism: ${uadpType} via ${mark?.method} (${(mark?.signals ?? []).slice(0, 3).join(', ')})`);
            }
            if (uadpType && uadpType !== 'uadp:web_page') {
              dataStore.spawnDetailPanel({
                id: derived.id as string,
                serviceId: 'prism',
                uadpType,
                data: derived,
                receivedAt: Date.now(),
              });
              return;
            }
          } catch (prismErr) {
            if (import.meta.env.DEV) console.log('[agentic] prism unavailable, using gateway:', (prismErr as any)?.message);
          }
        }

        // Step 3: send to gateway for Readability parsing
        // Signed like every other gateway route that costs the server
        // something. Here the cost is its network position: `{ url }` with no
        // `html` makes the GATEWAY fetch, and a server that fetches what it is
        // told is a capability worth keeping strangers away from.
        const { gatewayFetch } = await import('./lib/gateway-fetch');
        const { gatewayRefusalMessage } = await import('./lib/gateway-refusal');
        const { capReadabilityHtml } = await import('./lib/readability-html');
        const res = await gatewayFetch(`${gw}/v1/agent/readability`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The gateway refuses bodies over its limit (413); cap what is sent.
          body: JSON.stringify(html ? { url, html: capReadabilityHtml(html) } : { url }),
        });
        const refusal = await gatewayRefusalMessage(res);
        if (refusal) {
          console.warn('[agentic] The gateway turned this install away:', refusal);
          return;
        }
        // A 413, a proxy error page or any other non-JSON answer is a failed
        // extraction, not an exception.
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !json.data) {
          console.warn('[agentic] Extraction failed:', res.status, json?.error);
          return;
        }
        const article = json.data;
        const item = {
          id: article.id,
          serviceId: 'web-agentic',
          uadpType: article.uadp_type,
          data: article,
          receivedAt: Date.now(),
        };
        dataStore.spawnDetailPanel(item);
      } catch (err) {
        console.error('[agentic] Failed to extract article:', err);
      }
    };
    window.addEventListener('astral:read-agentic', handleReadAgentic);
    onCleanup(() => window.removeEventListener('astral:read-agentic', handleReadAgentic));

    // ── Links open inside Astral ──────────────────────────────────────
    // `@astral/uadp-renderer` cannot import this app, so a component that
    // wants a link opened says so with an event and this decides where it
    // goes: the UADP read, an Astral browser panel, the chooser, or — only
    // when asked for by name — the operating system.
    //
    // `preventDefault()` is not a formality. The renderer treats a cancelled
    // event as "a host is handling this" and an uncancelled one as "I am on my
    // own, fall back to the OS opener", which is what keeps links alive in the
    // playground and in a plain Vite page. Remove this line and every link in
    // the app silently goes back to Safari — the exact behaviour this change
    // exists to end, restored invisibly.
    const handleOpenLink = (e: Event) => {
      const detail = (e as CustomEvent<OpenLinkRequest>).detail;
      if (!detail?.url) return;
      e.preventDefault();
      const active = document.activeElement;
      routeLink({
        ...detail,
        // Where to put focus back if this opens the chooser and the user then
        // dismisses it. `body` is not somewhere to return to.
        returnFocus:
          active instanceof HTMLElement && active !== document.body ? active : null,
      });
    };
    window.addEventListener(OPEN_LINK_EVENT, handleOpenLink);
    onCleanup(() => window.removeEventListener(OPEN_LINK_EVENT, handleOpenLink));

    // `astral:minitv-popout` — the Mini TV asking for the always-on-top window.
    //
    // Routed here for the same reason `astral:read-agentic` and
    // `OPEN_LINK_EVENT` are: the store must not import the PiP window's
    // transport, because that imports `@tauri-apps/api` and the Mini TV has to
    // work in web mode where no second window can be opened at all.
    //
    // Until this line existed the store dispatched this event and nothing
    // listened, while `openPipWindowVerified` sat on the other side with no
    // callers — both halves built, both tested, the feature impossible.
    onCleanup(installMiniTvPopoutBridge());

    // What a streaming service is playing (`streaming:nowplaying`), who the OS
    // media keys belong to (`media:key`), and "a service started with sound,
    // pause ours" (`media:source-started`). Asks Rust once at boot too, since
    // an HMR reload misses every event sent before it listened.
    onCleanup(installStreamingMediaBridge());
    // Developer mode / MCP: settings, shared tabs, connected agents, and the
    // browser panels an agent asks to open (`store/devmcp.ts`).
    onCleanup(installDevMcpBridge());
    // Links the OS opens with Astral as the default browser (#83).
    onCleanup(installDefaultBrowserBridge());
    // The chat's browser mode (#17): live `chat-browser:step` events, and
    // "show the chat" when the mode is turned on, since its steps render there.
    onCleanup(installBrowserAgentBridge());
    // The browsing agent's "allow this?" prompts (`chat:confirm-request`).
    onCleanup(installChatConfirmBridge());
    // With the agentic chat off nothing may reveal it: the event is ignored.
    const showChat = () => {
      if (chatEnabled()) setChatMode('sidebar');
    };
    window.addEventListener(SHOW_CHAT_EVENT, showChat);
    onCleanup(() => window.removeEventListener(SHOW_CHAT_EVENT, showChat));
    onCleanup(installDevtoolsErrorsBridge());
    // DevTools drawer (#16): live network / console for watched tabs.
    onCleanup(installDevtoolsActivityBridge());

    // Option+Cmd+I / Ctrl+Alt+I — toggle the DevTools drawer of the frontmost
    // browser panel. Like the hard-reload shortcut, only
    // reaches here while Astral's own UI has keyboard focus.
    const onDevtoolsShortcut = (e: KeyboardEvent) => {
      if (!isDevtoolsShortcut(e)) return;
      const id = frontmostBrowserTabId(dataStore.panels);
      if (!id) return;
      e.preventDefault();
      toggleDrawer(id);
    };
    window.addEventListener('keydown', onDevtoolsShortcut);
    onCleanup(() => window.removeEventListener('keydown', onDevtoolsShortcut));

    // Local app plugins (issue #30): `plugin:presence` / `plugin:state`, then
    // `plugins_list`. A dev build started with VITE_ASTRAL_PLUGIN_FIXTURES=1
    // drives the whole plugin UI from an in-memory broker instead of Rust.
    // The branch is dead code in a production build, so the fixtures are not
    // even bundled there.
    if (import.meta.env.DEV && import.meta.env.VITE_ASTRAL_PLUGIN_FIXTURES === '1') {
      let stop: (() => void) | null = null;
      let disposed = false;
      void import('./lib/plugin-fixtures').then(({ createFixtureBackend }) => {
        if (disposed) return;
        const fixtures = createFixtureBackend({ tickMs: 1000 });
        setPluginBackend(fixtures);
        const unbridge = installPluginsBridge();
        stop = () => {
          unbridge();
          fixtures.dispose();
          setPluginBackend(null);
        };
      });
      onCleanup(() => {
        disposed = true;
        stop?.();
      });
    } else {
      onCleanup(installPluginsBridge());
    }

    // Saved tests (issue #32): `tests:progress` / `tests:finished` /
    // `tests:open`. A dev build started with VITE_ASTRAL_TESTS_FIXTURES=1
    // drives the Tests panel and Settings → Projects from an in-memory backend
    // (`lib/tests-fixtures.ts`); dead code in a production build.
    if (import.meta.env.DEV && import.meta.env.VITE_ASTRAL_TESTS_FIXTURES === '1') {
      let stop: (() => void) | null = null;
      let disposed = false;
      void import('./lib/tests-fixtures').then(({ createTestsFixtureBackend }) => {
        if (disposed) return;
        const fixtures = createTestsFixtureBackend({ tickMs: 1200 });
        setTestsBackend(fixtures);
        const unbridge = installTestsBridge();
        stop = () => {
          unbridge();
          fixtures.dispose();
          setTestsBackend(null);
        };
      });
      onCleanup(() => {
        disposed = true;
        stop?.();
      });
    } else {
      onCleanup(installTestsBridge());
    }

    // Tabs (#214): Cmd+T / Ctrl+T a new tab in the focused browser panel (else a
    // new browser panel, as before), Cmd+W / Ctrl+W close its shown tab,
    // Cmd+Shift+] / [ and Ctrl+Tab move between its tabs. Like the other
    // shortcuts here, only while Astral's own UI has keyboard focus.
    onCleanup(installTabShortcuts());

    // Cmd+Shift+N / Ctrl+Shift+N — a new private window (#213). Like Cmd+T it
    // needs Astral's own UI to have keyboard focus.
    onCleanup(installPrivateWindowShortcut());

    // Reload (#169): the native menu's Cmd+R / Shift+Cmd+R, and the keydown fallback.
    onCleanup(installBrowserReloadBridge());

    // Local bookmarks (#35): the tree, and `bookmarks:changed`.
    onCleanup(installBookmarksBridge());

    // Page zoom (#105): remembered per site, and the native menu's Cmd/Ctrl +/-/0.
    onCleanup(installBrowserZoomBridge());

    // Find in page (#156): the native menu's Cmd/Ctrl+F/G and the page-loaded re-run.
    onCleanup(installBrowserFindBridge());

    // Panels pulled out into their own windows (#165): the events, and one sync at startup.
    onCleanup(installTabwinBridge());

    // Cmd+D / Ctrl+D — the frontmost browser panel's ☆/★: bookmark the page
    // (Bookmarks bar) and open the edit popover, or open it on the existing
    // bookmark; pressed again, close it. Like the other tab shortcuts, only
    // reaches here while Astral's own UI has keyboard focus.
    const onBookmarkShortcut = (e: KeyboardEvent) => {
      if (!isBookmarkShortcut(e)) return;
      const id = frontmostBrowserTabId(dataStore.panels);
      if (!id) return;
      e.preventDefault();
      const url = tabUrl(id);
      void toggleStarForPanel(id, url).then((error) => {
        if (error) console.warn('[bookmarks] could not bookmark the page:', error);
      });
    };
    window.addEventListener('keydown', onBookmarkShortcut);
    onCleanup(() => window.removeEventListener('keydown', onBookmarkShortcut));
  });

  // ── Offering the tour ─────────────────────────────────────────────
  // The tour follows the welcome dialog rather than racing it: two overlays
  // explaining the same app at the same time is one too many, and a tour that
  // starts while a dialog covers the thing it is pointing at teaches nothing.
  //
  // `offered: true` marks it seen the moment it is shown. Offered once, on
  // purpose — whatever the user then does with it, it does not come back by
  // itself, and the welcome dialog keeps a button for anyone who wants it again.
  createTourOffer();

  // Auto-save chat on change (debounced 500ms)
  createEffect(() => {
    const msgs = chatStore.messages;
    const _len = msgs.length; // track reactivity
    if (_len === 0) return;
    debouncedSave('chat', { messages: msgs.slice(-MAX_PERSISTED_MESSAGES) });
  });

  // Auto-save notes on change
  createEffect(() => {
    const items = notesStore.items;
    const _len = items.length;
    if (_len === 0) return;
    debouncedSave('notes', { items });
  });

  // Auto-save workspace on change (debounced 800ms — panels change more often).
  // Tracks what the snapshot reads: geometry, stacking (the active tab), each
  // browser tab's live URL and the active arrangement. An empty canvas is saved
  // too (after the restore), otherwise closing the last tab brought it back.
  const workspaceSnapshot = () =>
    buildWorkspaceSnapshot(dataStore.panels, dataStore.nextZ, {
      currentUrl: (id) => browserStore.currentUrl(id),
      arrangement: activeArrangement(),
    });
  createEffect(() => {
    const snap = workspaceSnapshot();
    // Track a light signature, not the panels' contents: refreshing a panel's
    // data is not a reason to rewrite the session (the unload handler covers it).
    void snap.panels
      .map((p) => `${p.id}:${p.x}:${p.y}:${p.width}:${p.height}:${p.minimized}:${p.hidden}:${p.zIndex}:${p.browserUrl ?? ''}:${p.activeTabId ?? ''}:${(p.browserTabs ?? []).map((tab) => tab.url).join(',')}`)
      .join('|');
    void activeArrangement();
    if (!workspaceRestored) return;
    debouncedSave('workspace', snap, 800);
  });

  // Save before page unload
  if (typeof window !== 'undefined') {
    const onBeforeUnload = () => {
      try {
        const msgs = chatStore.messages.slice(-MAX_PERSISTED_MESSAGES);
        if (msgs.length) localStorage.setItem('astral:session:chat', JSON.stringify({ v: 1, ts: Date.now(), data: { messages: msgs } }));
        if (workspaceRestored) localStorage.setItem('astral:session:workspace', JSON.stringify({ v: 1, ts: Date.now(), data: workspaceSnapshot() }));
        const notes = notesStore.items;
        if (notes.length) localStorage.setItem('astral:session:notes', JSON.stringify({ v: 1, ts: Date.now(), data: { items: notes } }));
      } catch {}
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    onCleanup(() => window.removeEventListener('beforeunload', onBeforeUnload));
  }

  return (
    <div style={{
      display: 'flex', "flex-direction": 'column',
      height: '100vh', width: '100vw', overflow: 'hidden',
      background: 'var(--bg)', color: 'var(--text-primary)',
    }}>
      {/* Every `title` in the app, drawn. WebKit hands tooltip text to the
          embedding app through a delegate Tauri does not implement, so on the
          desktop build the attribute reached the platform and stopped — which
          is why an icon-only top bar explained nothing. Mounted at the root
          because it adopts by hover, not by call site: one listener covers the
          shell, the panels and `packages/uadp-renderer` alike. */}
      <TooltipLayer />

      {/* Resources (RAM/CPU) — opened from a panel's chip, its Dev menu or the top bar. */}
      <Show when={devmcpEnabled()}><Suspense><ResourcesView /></Suspense></Show>

      {/* Single unified top bar — logo + presence + controls */}
      <Topbar chatHidden={chatMode() === 'hidden'} onShowChat={() => setChatMode('sidebar')} />

      {/* Middle: Workspace sidebar + Canvas + Chat sidebar */}
      <div class="astral-main-split" style={{ display: 'flex', "flex-direction": 'row', flex: '1', "min-height": '0', overflow: 'hidden' }}>
        <WorkspaceSidebar open={workspaceOpen()} onClose={() => setWorkspaceOpen(false)} />
        <div class="astral-canvas-wrap" style={{ flex: '1', "min-width": '0', overflow: 'hidden' }}>
          <Canvas />
        </div>
        <Show when={chatEnabled() && chatMode() === 'sidebar'}>
          <ChatPanel mode="sidebar" onModeChange={setChatMode} />
        </Show>
      </div>

      {/* Note/Todo assistant — slides up above input bar */}
      <NoteAssistant />

      {/* Input Bar — fixed bottom */}
      <InputBar />

      {/* Floating chat bubble — surfaces when the sidebar is hidden.
          Sits above the input bar so it's always a thumb away. */}
      <Show when={chatEnabled() && chatMode() === 'hidden'}>
        <button
          class="astral-chat-fab"
          data-native-shell
          onClick={() => setChatMode('sidebar')}
          aria-label={t('chat.open')}
          title={t('chat.open')}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
          </svg>
        </button>
      </Show>

      {/* The floating Mini TV.
          Mounted here, at the app root, and this position is the feature. The
          video has to survive panels opening, closing and rearranging, so the
          element that holds it must live outside the panel tree entirely — one
          `<video>`, created once, moved by CSS. Inside `.astral-canvas-wrap` it
          would be clipped by that element's `overflow: hidden` when fullscreen,
          and inside `Canvas` it would share a parent with the panel list.
          `MiniTv` is always mounted; only its contents are conditional, on the
          one signal that means "a video is playing". See its module doc. */}
      <MiniTv />

      {/* Clipboard copy toast */}
      <CopyToast />

      {/* Welcome dialog — shown on first launch */}
      <Suspense><WelcomeDialog /></Suspense>

      {/* "Read it, or open it in Astral's browser?" — raised by any link click
          that the user's preference has not already answered. Mounted last and
          blocked against native webviews above; it has to outrank everything
          including a browser panel, because a browser panel is one of the two
          things it offers. */}
      <LinkOpenDialog />

      {/* "What's new in Astral {version}" — after an update, once onboarding is
          out of the way; or on demand from Settings → General. Tracked against
          native webviews by `useNativeOccluderWatch` through its role="dialog". */}
      <Suspense>
        <BookmarksImportDialog />
        <WhatsNewDialog suppressed={welcomeStore.open || tourStore.active || pendingLink() !== null} />
        <ErrorReportsNotice />
        <UpdateNotice />
        <AgentFilesNotice />
      </Suspense>

      {/* Guided tour — spotlight + bubble over the live app */}
      <Suspense><TourGuide /></Suspense>

      {/* Notifications panel — slide in from right with backdrop */}
      <Show when={notifOpen()}>
        <div onClick={() => setNotifOpen(false)} style={{
          position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.4)',
          "z-index": '9996', "backdrop-filter": 'blur(2px)',
        }} />
        <div class="animate-slide-right" style={{
          position: 'fixed', top: '0', right: '0', bottom: '0',
          width: '340px', "z-index": '9997',
          display: 'flex', "flex-direction": 'column',
          background: 'var(--bg)', "border-left": '1px solid var(--border-subtle)',
          "box-shadow": '-12px 0 40px rgba(0,0,0,0.4)',
        }}>
          <div style={{ padding: '16px 18px', display: 'flex', "align-items": 'center', "border-bottom": '1px solid var(--border-subtle)' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-primary)" stroke-width="1.5" style={{ "margin-right": '8px' }}>
              <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/>
            </svg>
            <span style={{ "font-size": '14px', "font-weight": '700', color: 'var(--text-primary)', flex: '1' }}>{t('topbar.notifications')}</span>
            <button onClick={() => setNotifOpen(false)} title={t('notif.close')} aria-label={t('notif.close')} style={{
              background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)',
              "border-radius": '8px', cursor: 'pointer', color: 'var(--text-muted)',
              padding: '4px 8px', display: 'flex', transition: 'background 150ms',
            }}
              onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.1)'}
              onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          </div>
          <div style={{ flex: '1', overflow: 'auto', padding: '8px' }}>
            <For each={NOTIFICATIONS()}>{(n, i) => (
              <div class="animate-fade-up" style={{
                "animation-delay": `${i() * 50}ms`,
                padding: '12px', "margin-bottom": '4px', "border-radius": '12px',
                background: n.unread ? 'rgba(255,255,255,0.04)' : 'transparent',
                border: `1px solid ${n.unread ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.02)'}`,
                cursor: 'pointer', transition: 'all 150ms ease',
              }}
                title={t('notif.open_detail')}
                onClick={() => { setAllNotifications(i(), 'unread', false); setOpenNotifIdx(i()); }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.07)'; e.currentTarget.style.transform = 'translateX(-2px)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = n.unread ? 'rgba(255,255,255,0.04)' : 'transparent'; e.currentTarget.style.transform = 'translateX(0)'; }}
              >
                <div style={{ display: 'flex', "align-items": 'flex-start', gap: '10px' }}>
                  <div style={{
                    width: '32px', height: '32px', "border-radius": '10px', "flex-shrink": '0',
                    background: `${n.color}18`, display: 'flex', "align-items": 'center', "justify-content": 'center',
                  }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={n.color} stroke-width="1.5"><path d={n.iconPath}/></svg>
                  </div>
                  <div style={{ flex: '1', "min-width": '0' }}>
                    <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '2px' }}>
                      <span style={{ "font-size": '12px', "font-weight": n.unread ? '700' : '500', color: 'var(--text-primary)', flex: '1', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{t(`${n.key}.title`)}</span>
                      <span style={{ "font-size": '9px', color: 'var(--text-ghost)', "flex-shrink": '0' }}>{t(n.timeKey, { n: n.timeN })}</span>
                    </div>
                    <div style={{ "font-size": '11px', color: 'var(--text-muted)', "line-height": '1.5' }}>{t(`${n.key}.body`)}</div>
                  </div>
                  <Show when={n.unread}>
                    <div style={{ width: '6px', height: '6px', "border-radius": '50%', background: n.color, "flex-shrink": '0', "margin-top": '6px' }} />
                  </Show>
                </div>
              </div>
            )}</For>
          </div>
        </div>
      </Show>

      {/* Notification detail dialog — opened by clicking a row above */}
      <Show when={openNotifIdx() !== null && allNotifications[openNotifIdx()!]}>
        {(n) => (
          <>
            <div onClick={() => setOpenNotifIdx(null)} style={{
              position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.5)',
              "z-index": '9998', "backdrop-filter": 'blur(2px)',
            }} />
            <div class="animate-scale-in" style={{
              position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
              width: '360px', "max-width": 'calc(100vw - 40px)',
              "z-index": '9999',
              background: 'var(--panel-bg)', "backdrop-filter": 'var(--panel-blur)',
              border: '1px solid var(--border-subtle)', "border-radius": '16px',
              "box-shadow": 'var(--shadow-panel)',
              overflow: 'hidden',
            }}>
              <div style={{ padding: '18px', display: 'flex', "flex-direction": 'column', gap: '12px' }}>
                <div style={{ display: 'flex', "align-items": 'flex-start', gap: '10px' }}>
                  <div style={{
                    width: '36px', height: '36px', "border-radius": '10px', "flex-shrink": '0',
                    background: `${n().color}18`, display: 'flex', "align-items": 'center', "justify-content": 'center',
                  }}>
                    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={n().color} stroke-width="1.5"><path d={n().iconPath}/></svg>
                  </div>
                  <div style={{ flex: '1', "min-width": '0' }}>
                    <div style={{ "font-size": '14px', "font-weight": '700', color: 'var(--text-primary)' }}>{t(`${n().key}.title`)}</div>
                    <div style={{ "font-size": '10px', color: 'var(--text-ghost)', "margin-top": '2px' }}>{t(n().timeKey, { n: n().timeN })}</div>
                  </div>
                  <button onClick={() => setOpenNotifIdx(null)} title={t('common.close')} aria-label={t('common.close')} style={{
                    background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)',
                    "border-radius": '8px', cursor: 'pointer', color: 'var(--text-muted)',
                    padding: '4px 8px', display: 'flex', "flex-shrink": '0',
                  }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
                  </button>
                </div>
                <div style={{ "font-size": '13px', color: 'var(--text-secondary)', "line-height": '1.6' }}>
                  {t(`${n().key}.body`)}
                </div>
              </div>
            </div>
          </>
        )}
      </Show>

      {/* Cart overlay */}
      <Show when={cartStore.open}>
        <div
          onClick={() => cartStore.setOpen(false)}
          style={{
            position: 'fixed', inset: '0',
            background: 'rgba(0,0,0,0.5)',
            "z-index": '9998',
          }}
        />
        <CartPanel />
      </Show>
    </div>
  );
};

export default App;
