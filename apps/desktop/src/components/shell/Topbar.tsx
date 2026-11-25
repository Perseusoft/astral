import { type Component, Show, For, Suspense, createSignal, createEffect, lazy, onMount, onCleanup } from 'solid-js';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { t } from '../../i18n';
import { theme, toggleTheme } from '../../store/theme';
import { agentStatus } from '../../store/agent-status';
import { cartStore } from '../../store/cart';
import { dataStore } from '../../store/data';
import { welcomeStore } from '../../store/welcome';
import { useBrowserBlocker } from '../../store/browser';
import { modelChoice, setModelChoice } from '../../store/model-choice';
import { notifOpen, setNotifOpen } from '../../store/notifications';
import { workspaceOpen, setWorkspaceOpen } from '../../store/workspace';
import { demoMode } from '../../store/demoMode';
import { updateAvailable, updateStatus } from '../../store/updates';
import { isTauri } from '../../lib/platform';
import type { TabProfile } from '../../lib/commands';
import { splitStatusText } from '../../lib/status-text';
import { projectDisplayName } from '../../lib/browser-profile';
import { browserProfiles, refreshBrowserProfiles } from '../../store/browser-profiles';
import { closeResourcesView, openResourcesView, resourcesViewOpen } from '../../store/resources';
import {
  CLOSE_SETTINGS_EVENT,
  OPEN_SETTINGS_EVENT,
  OPEN_URL_BAR_EVENT,
} from '../../lib/tour-steps';
const ByokSettings = lazy(() => import('../settings/ByokSettings'));
const GeneralSettings = lazy(() => import('../settings/GeneralSettings'));
const ServicesSettings = lazy(() => import('../settings/ServicesSettings'));
const PluginsSettings = lazy(() => import('../settings/PluginsSettings'));
const DeveloperSettings = lazy(() => import('../settings/DeveloperSettings'));
const PasswordsSettings = lazy(() => import('../settings/PasswordsSettings'));
import { DevMcpTopbarIndicator } from './DevMcpTopbarIndicator';
import ConnectorsMenu from './ConnectorsMenu';
import { StreamingNowPlayingPill } from './StreamingNowPlaying';
import { localStartedAt, streamingNowPlaying, streamingStartedAt } from '../../store/streaming-media';
import { pickNowPlayingSource } from '../../lib/now-playing-source';
import { PluginNowPlayingPill } from '../plugins/PluginNowPlayingPill';
import { pluginNowPlaying, pluginSourceCandidate } from '../../store/plugins';
import {
  SETTINGS_TABS,
  isSettingsTab,
  type OpenSettingsDetail,
  type SettingsTab,
} from '../../lib/connector-intents';

// Tauri serves the app at tauri://localhost so window.location.hostname is
// 'localhost' in BOTH dev and prod. import.meta.env.DEV is the correct flag.
const GATEWAY_URL =
  (import.meta as any).env?.VITE_GATEWAY_URL ||
  (import.meta.env.DEV
    ? 'http://localhost:4030'
    : 'https://astral-gateway.perseusoft.tech');

interface GatewayProvider {
  id: string;
  model?: string;
  cooldown?: boolean;
  cooldown_ms?: number;
}

// Friendly labels for the public provider ids returned by the gateway.
const MODEL_LABELS: Record<string, string> = {
  gemini:   'Gemini',
  qwen:     'Qwen',
  llama:    'Llama',
  gptoss:   'GPT-OSS',
  nemotron: 'Nemotron',
  deepseek: 'DeepSeek',
  turbo:    'Local',   // legacy alias
  openai:   'OpenAI',
  groq:     'Groq',
};

function labelFor(id: string): string {
  return MODEL_LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

interface Props {
  chatHidden: boolean;
  onShowChat: () => void;
}

interface NowPlaying {
  title: string;
  artist: string;
  cover: string;
  playing: boolean;
  elapsed: number;
  duration: number;
  color: string;
  panelId?: string;
  onToggle: () => void;
  onNext: () => void;
  onPrev: () => void;
}

const Topbar: Component<Props> = (props) => {
  const isActive = () => agentStatus.status !== 'idle';
  const [np, setNp] = createSignal<NowPlaying | null>(null);
  const [providers, setProviders] = createSignal<GatewayProvider[]>([]);
  const [pickerOpen, setPickerOpen] = createSignal(false);
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [settingsTab, setSettingsTab] = createSignal<SettingsTab>('general');
  // Hide native browser webviews while the settings sheet or model picker are open.
  useBrowserBlocker('settings', () => settingsOpen());
  useBrowserBlocker('model-picker', () => pickerOpen());
  /** Motion: true while agent:discovering is active — drives orb teal pulse. */
  const [isDiscovering, setIsDiscovering] = createSignal(false);
  const topbarUnlisteners: UnlistenFn[] = [];

  // The player announces every change through `astral:nowplaying`. The 1 s
  // timer only exists while a track is playing, to keep the elapsed bar
  // moving if an announcement is missed; nothing runs while idle.
  let npTimer: ReturnType<typeof setInterval> | undefined;
  const stopNpTimer = () => {
    if (npTimer !== undefined) { clearInterval(npTimer); npTimer = undefined; }
  };
  const updateNp = () => {
    const next = (window as any).__astral_now_playing || null;
    setNp(next);
    if (next?.playing) {
      npTimer ??= setInterval(updateNp, 1000);
    } else {
      stopNpTimer();
    }
  };

  /**
   * Which pill: the in-app music player's, a streaming service's or a local
   * app plugin's. The one that last started playing with sound, which is
   * Rust's rule for the media keys too (`lib/now-playing-source.ts`).
   */
  const pillSource = () => {
    const sn = streamingNowPlaying();
    const music = np();
    return pickNowPlayingSource(
      { present: !!sn, playing: !!sn?.playing && !sn.muted, startedAt: streamingStartedAt() },
      { present: !!music, playing: !!music?.playing, startedAt: localStartedAt('music:') },
      // A local app plugin (HomeFi in its own window): decides what the pill
      // shows, never what plays (docs/Astral_Plugins.md §7.1).
      pluginSourceCandidate(),
    );
  };

  onMount(() => {
    window.addEventListener('astral:nowplaying', updateNp);
    updateNp(); // pick up a track that started before this component mounted

    // Load available models (aliased — never exposes internal provider names).
    // Inside Tauri the chat goes through Rust, not the gateway chain (see
    // InputBar), so there is nothing to poll. In web mode, fetch only while
    // the picker is open, refreshing every 15 s so cooldown badges clear.
    const loadProviders = () => {
      fetch(`${GATEWAY_URL}/v1/chat/providers`)
        .then((r) => r.json())
        .then((data: { providers: GatewayProvider[] }) => setProviders(data.providers ?? []))
        .catch(() => setProviders([]));
    };
    if (!isTauri()) {
      createEffect(() => {
        if (!pickerOpen()) return;
        loadProviders();
        const refresh = setInterval(loadProviders, 15_000);
        onCleanup(() => clearInterval(refresh));
      });
    }

    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-model-picker]')) setPickerOpen(false);
    };
    document.addEventListener('click', onDocClick);

    // The settings sheet's open state is local to this component, so anything
    // outside it asks by event rather than by reaching in. The guided tour is the
    // first caller; a command palette would be the second.
    // The tour asks for the sheet and does not care which tab; a Conectores
    // BYOK row asks for the Keys tab specifically, and landing on General
    // instead is the "the button worked but did nothing you asked for" failure
    // the menu exists to remove. An absent detail keeps the old behaviour.
    const openSettings = (e: Event) => {
      setSettingsOpen(true);
      const tab = (e as CustomEvent<OpenSettingsDetail | undefined>).detail?.tab;
      // Validated against the one list of tabs rather than against a literal
      // union written here: a third tab (Services) was added and a hand-written
      // `=== 'general' || === 'keys'` is exactly the check that silently drops
      // the new one and lands the user on whichever tab was last shown.
      if (isSettingsTab(tab)) setSettingsTab(tab);
    };
    const closeSettings = () => setSettingsOpen(false);
    window.addEventListener(OPEN_SETTINGS_EVENT, openSettings);
    window.addEventListener(CLOSE_SETTINGS_EVENT, closeSettings);

    // Motion: agent:discovering — teal orb pulse
    if (isTauri()) {
      listen<{ status: string }>('agent:discovering', (e) => {
        const s = e.payload.status;
        if (s === 'searching' || s === 'probing') {
          setIsDiscovering(true);
        } else if (s === 'found' || s === 'none_found') {
          setIsDiscovering(false);
        }
      }).then((u) => { topbarUnlisteners.push(u); });

      // Clear discovering state when flow terminates
      const clearDiscover = () => setIsDiscovering(false);
      listen('agent:response', clearDiscover).then((u) => { topbarUnlisteners.push(u); });
      listen('agent:action_result', clearDiscover).then((u) => { topbarUnlisteners.push(u); });
      listen('agent:error', clearDiscover).then((u) => { topbarUnlisteners.push(u); });
    }

    onCleanup(() => {
      window.removeEventListener('astral:nowplaying', updateNp);
      stopNpTimer();
      document.removeEventListener('click', onDocClick);
      window.removeEventListener(OPEN_SETTINGS_EVENT, openSettings);
      window.removeEventListener(CLOSE_SETTINGS_EVENT, closeSettings);
      topbarUnlisteners.forEach((fn) => fn());
    });
  });

  const currentLabel = () => {
    const choice = modelChoice();
    return choice ? labelFor(choice) : t('input.model.auto');
  };

  return (
    <>
    <div
      data-tauri-drag-region
      class="astral-topbar"
      style={{
        height: '40px', "flex-shrink": '0',
        display: 'flex', "align-items": 'center',
        padding: '0 12px 0 12px',
        background: isActive() ? 'rgba(255,122,61,0.03)' : 'var(--bg)',
        "border-bottom": '1px solid var(--border-subtle)',
        transition: 'background 0.3s ease',
      }}
    >
      {/* macOS traffic-lights spacer — keeps content clear of window controls (~78px) */}
      <div style={{ width: '78px', "flex-shrink": '0' }} aria-hidden="true" />

      {/* Left: Workspace toggle + Logo + Orb + Status */}
      <div style={{ display: 'flex', "align-items": 'center', gap: '10px', "min-width": '0', "flex-shrink": '1' }}>
        {/* Workspace sidebar toggle */}
        <button
          data-tour="workspace"
          onClick={() => setWorkspaceOpen(!workspaceOpen())}
          title={t(workspaceOpen() ? 'topbar.workspace_hide' : 'topbar.workspace_show')}
          aria-label={t(workspaceOpen() ? 'topbar.workspace_hide' : 'topbar.workspace_show')}
          style={{
            width: '28px', height: '28px', "border-radius": '6px',
            background: 'none', border: 'none', cursor: 'pointer',
            color: 'var(--text-muted)', display: 'flex',
            "align-items": 'center', "justify-content": 'center',
            transition: 'background 120ms, color 120ms',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-1)'; e.currentTarget.style.color = 'var(--text-primary)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; e.currentTarget.style.color = 'var(--text-muted)'; }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
          </svg>
        </button>

        <div style={{ width: '1px', height: '14px', background: 'var(--border-subtle)', "flex-shrink": '0' }} />

        {/* Presence orb */}
        <div style={{ width: '16px', height: '16px', position: 'relative', display: 'flex', "align-items": 'center', "justify-content": 'center', "flex-shrink": '0' }}>
          <div style={{
            position: 'absolute', inset: '0', "border-radius": '50%',
            border: isActive() ? '1.5px solid var(--accent)' : '1.5px solid rgba(255,122,61,0.25)',
            transition: 'border-color 0.3s ease',
          }} />
          <div
            class={isDiscovering() ? 'orb-discovering' : (isActive() ? 'animate-orb' : '')}
            style={{ width: '6px', height: '6px', "border-radius": '50%', background: 'var(--accent)', opacity: isActive() ? '1' : '0.4' }}
          />
        </div>

        {/* Status text. One line always: when the bar runs short the hint after
            the dash goes first (container query in index.css), then the text
            is cut with an ellipsis. The full line stays in `title` and in the
            accessible name. */}
        <span
          class="astral-topbar-status"
          role="group"
          title={`Astral · ${agentStatus.text}`}
          aria-label={`Astral · ${agentStatus.text}`}
          style={{ "font-size": 'var(--font-caption)' }}
        >
          <span style={{ color: 'var(--accent-text)', "font-weight": '500' }}>Astral</span>
          <span style={{ color: isActive() ? 'var(--text-secondary)' : 'var(--text-muted)' }}> · {splitStatusText(agentStatus.text).head}</span>
          <Show when={splitStatusText(agentStatus.text).hint}>
            <span class="astral-topbar-hint" style={{ color: 'var(--text-muted)' }}> — {splitStatusText(agentStatus.text).hint}</span>
          </Show>
        </span>

        {/* Dots when active */}
        <Show when={isActive()}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '3px', "margin-left": '2px', "flex-shrink": '0' }}>
            <span class="dot-1" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
            <span class="dot-2" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
            <span class="dot-3" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
          </div>
        </Show>

        {/* ── URL bar — elegant expandable pill ──────────────────────── */}
        <UrlPill />

        {/* ── Conectores — every way Astral can connect, ⌘J ──────────── */}
        {/* Next to the URL pill on purpose: ⌘L is how the user was told to
            reach a site before this existed, and this is the labelled version
            of the same capability plus the other three families. */}
        <ConnectorsMenu />
      </div>

      {/* Center: what a streaming service is playing, when it played last */}
      <Show when={pillSource() === 'streaming' ? streamingNowPlaying() : null}>
        {(sn) => <StreamingNowPlayingPill np={sn()} />}
      </Show>

      {/* Center: what a local app plugin is playing, in its own window */}
      <Show when={pillSource() === 'plugin' ? pluginNowPlaying() : null}>
        {(pn) => <PluginNowPlayingPill np={pn()} />}
      </Show>

      {/* Center: Mini music player (when a track is loaded) */}
      <Show when={pillSource() === 'local' && np()}>
        {(() => {
          const progress = () => np()!.duration > 0 ? (np()!.elapsed / np()!.duration) * 100 : 0;
          const formatTime = (s: number) => {
            const m = Math.floor(s / 60);
            const sec = Math.floor(s % 60);
            return `${m}:${sec < 10 ? '0' : ''}${sec}`;
          };

          return (
            <div style={{
              display: 'flex', "align-items": 'center', gap: '8px',
              padding: '0 12px', "max-width": '380px',
              animation: 'fadeIn 0.3s ease',
            }}>
              {/* Cover art + track info — click to restore/reopen panel */}
              <div
                style={{ display: 'flex', "align-items": 'center', gap: '8px', cursor: 'pointer' }}
                onClick={() => {
                  const id = np()?.panelId;
                  if (id) {
                    // Check if panel still exists
                    const exists = dataStore.panels.some(p => p.id === id);
                    if (exists) {
                      // Panel exists — un-minimize and bring to front
                      const panel = dataStore.panels.find(p => p.id === id);
                      if (panel?.minimized) dataStore.toggleMinimize(id);
                      dataStore.bringToFront(id);
                    }
                    // If panel was closed, the now_playing is already cleared
                  }
                }}
                title={t('topbar.music.show')}
              >
                <Show when={np()!.cover}>
                  <img src={np()!.cover} style={{
                    width: '24px', height: '24px', "border-radius": '4px', "object-fit": 'cover',
                    "box-shadow": np()!.playing ? `0 0 8px ${np()!.color}40` : 'none',
                    transition: 'box-shadow 300ms ease',
                  }} />
                </Show>
                <div style={{ "min-width": '0', "max-width": '120px' }}>
                  <div style={{ "font-size": 'var(--font-small)', "font-weight": '500', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                    {np()!.title}
                  </div>
                  <div style={{ "font-size": 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                    {np()!.artist}
                  </div>
                </div>
              </div>

              {/* Progress bar + time */}
              <div style={{ display: 'flex', "align-items": 'center', gap: '4px', "min-width": '80px', flex: '1' }}>
                <span style={{ "font-size": '8px', color: 'var(--text-muted)', "font-variant-numeric": 'tabular-nums', width: '24px', "text-align": 'right' }}>
                  {formatTime(np()!.elapsed)}
                </span>
                <div style={{
                  flex: '1', height: '3px', "border-radius": '1.5px',
                  background: 'var(--border-subtle)', overflow: 'hidden',
                  cursor: 'pointer', position: 'relative',
                }}>
                  <div style={{
                    width: `${progress()}%`, height: '100%',
                    "border-radius": '1.5px',
                    background: np()!.color || 'var(--accent)',
                    transition: np()!.playing ? 'width 1s linear' : 'width 100ms ease',
                  }} />
                </div>
                <span style={{ "font-size": '8px', color: 'var(--text-muted)', "font-variant-numeric": 'tabular-nums', width: '24px' }}>
                  {formatTime(np()!.duration)}
                </span>
              </div>

              {/* Controls */}
              <div style={{ display: 'flex', "align-items": 'center', gap: '2px' }}>
                <button class="icon-btn" title={t('player.prev')} aria-label={t('player.prev')} style={{ width: '20px', height: '20px' }} onClick={np()!.onPrev}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M19 20L9 12l10-8v16zM5 19V5h2v14H5z"/></svg>
                </button>
                <button class="icon-btn" title={np()!.playing ? t('player.pause') : t('player.play')} aria-label={np()!.playing ? t('player.pause') : t('player.play')} style={{ width: '24px', height: '24px', background: `${np()!.color}15`, "border-radius": '50%' }} onClick={np()!.onToggle}>
                  {np()!.playing
                    ? <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
                    : <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  }
                </button>
                <button class="icon-btn" title={t('player.next')} aria-label={t('player.next')} style={{ width: '20px', height: '20px' }} onClick={np()!.onNext}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M5 4l10 8-10 8V4zm12-1h2v18h-2V3z"/></svg>
                </button>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* Drag-region flex spacer — fills unused topbar space, allows window dragging */}
      <div data-tauri-drag-region style={{ flex: '1', "align-self": 'stretch' }} />

      {/* Right: chat toggle + cart + theme toggle + settings */}
      <div style={{ display: 'flex', "align-items": 'center', gap: '2px' }}>
        {/* Show-chat moved to a floating bubble (FAB) in App.tsx so the
            topbar stays clean when the sidebar is collapsed. */}

        {/* Developer mode: an AI agent is connected. Only drawn while one is. */}
        <DevMcpTopbarIndicator onOpen={() => { setSettingsTab('developer'); setSettingsOpen(true); }} />

        {/* Resources: memory and CPU of Astral, its panels and pages. */}
        <button
          class="icon-btn"
          data-resources-open
          onClick={() => (resourcesViewOpen() ? closeResourcesView() : openResourcesView())}
          title={t('resources.topbar_tip')}
          aria-label={t('resources.topbar_tip')}
          aria-pressed={resourcesViewOpen()}
          style={resourcesViewOpen() ? { background: 'var(--surface-1)', color: 'var(--text-primary)' } : {}}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="6" width="16" height="12" rx="2" />
            <path d="M8 10v4M12 10v4M16 10v4M4 18v2M20 18v2M4 4v2M20 4v2" />
          </svg>
        </button>

        {/* Cart button */}
        <button class="icon-btn" data-tour="cart" onClick={() => cartStore.toggleCart()} title={t('topbar.cart', { count: String(cartStore.count) })} aria-label={t('topbar.cart', { count: String(cartStore.count) })}
          style={{ position: 'relative', ...(cartStore.count > 0 ? { background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.2)', color: '#f59e0b' } : {}) }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="8" cy="21" r="1" /><circle cx="19" cy="21" r="1" />
            <path d="M2.05 2.05h2l2.66 12.42a2 2 0 002 1.58h9.78a2 2 0 001.95-1.57l1.65-7.43H5.12" />
          </svg>
          <Show when={cartStore.count > 0}>
            <span style={{
              position: 'absolute', top: '0px', right: '-4px',
              "min-width": '16px', height: '16px',
              "border-radius": '8px', "font-size": '9px', "font-weight": '700',
              background: '#f59e0b', color: '#000',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              padding: '0 4px', "line-height": '1',
              "box-shadow": '0 1px 4px rgba(0,0,0,0.3)',
            }}>
              {cartStore.count}
            </span>
          </Show>
        </button>

        {/* Notifications bell */}
        <button class="icon-btn" data-tour="notifications" onClick={() => setNotifOpen(v => !v)} title={t('topbar.notifications')} aria-label={t('topbar.notifications')} style={{ position: 'relative' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/>
          </svg>
          <Show when={demoMode()}>
            <span style={{
              position: 'absolute', top: '0px', right: '-4px',
              "min-width": '16px', height: '16px',
              "border-radius": '8px', "font-size": '9px', "font-weight": '700',
              background: '#ef4444', color: '#fff',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              padding: '0 4px', "line-height": '1',
              "box-shadow": '0 1px 4px rgba(0,0,0,0.3)',
            }}>3</span>
          </Show>
        </button>

        {/* Theme toggle */}
        <button class="icon-btn" data-tour="theme" onClick={toggleTheme}
          title={theme() === 'dark' ? t('topbar.theme.light') : t('topbar.theme.dark')}
          aria-label={theme() === 'dark' ? t('topbar.theme.light') : t('topbar.theme.dark')}>
          {theme() === 'dark'
            ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="4"/>
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
              </svg>
            )
            : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
              </svg>
            )
          }
        </button>

        {/* Search mode toggle moved to InputBar (next to send button) with
            a clearer segmented control + help popover. */}

        {/* Settings / BYOK button.
            The entire ambient surface of the updater: a dot, on a button that
            already exists. The background check may put it there and may do
            nothing else — no dialog, no toast, no focus stolen from whatever the
            user is in the middle of. It is only drawn for `available`; a .deb
            install or a failed check has nothing to press and gets no badge. */}
        <button
          class="icon-btn"
          data-tour="settings"
          onClick={() => setSettingsOpen(v => !v)}
          title={updateAvailable()
            ? t('topbar.update_available', { version: updateStatus()?.available?.version ?? '' })
            : t('topbar.settings')}
          aria-label={updateAvailable()
            ? t('topbar.update_available', { version: updateStatus()?.available?.version ?? '' })
            : t('topbar.settings')}
          style={{
            ...(settingsOpen() ? { background: 'var(--surface-1)', color: 'var(--text-primary)' } : {}),
            position: 'relative',
          }}
        >
          <Show when={updateAvailable()}>
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: '3px',
                right: '3px',
                width: '7px',
                height: '7px',
                'border-radius': '50%',
                background: 'var(--accent)',
                'box-shadow': '0 0 0 2px var(--surface-0, rgba(0,0,0,0.6))',
              }}
            />
          </Show>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </button>

        {/* Help / Guide button */}
        <button class="icon-btn" data-tour="help" onClick={() => welcomeStore.show()} title={t('welcome.help_tooltip')} aria-label={t('welcome.help_tooltip')}
          style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-bold)' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="12" cy="12" r="10"/>
            <path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3"/>
            <circle cx="12" cy="17" r="0.5" fill="currentColor"/>
          </svg>
        </button>

        {/* Model picker moved to InputBar (inline with the Astral logo),
            matching the UX of other chat clients like Claude / ChatGPT. */}
        <Show when={false}>
        <div data-model-picker style={{ position: 'relative' }}>
            <button
              class="icon-btn"
              title={t('topbar.model', { model: currentLabel() })}
              onClick={(e) => {
                e.stopPropagation();
                setPickerOpen(!pickerOpen());
              }}
              style={{
                "min-width": '64px',
                padding: '0 10px',
                "font-size": 'var(--font-caption)',
                "font-weight": '600',
                "letter-spacing": '0.02em',
                display: 'flex',
                "align-items": 'center',
                gap: '6px',
                color: modelChoice() ? 'var(--accent)' : 'var(--text-muted)',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M12 2L2 7l10 5 10-5-10-5z" />
                <path d="M2 17l10 5 10-5" />
                <path d="M2 12l10 5 10-5" />
              </svg>
              <span>{currentLabel()}</span>
            </button>

            <Show when={pickerOpen()}>
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  right: '0',
                  "min-width": '160px',
                  background: 'var(--panel-bg)',
                  "backdrop-filter": 'var(--panel-blur)',
                  border: '1px solid var(--border-subtle)',
                  "border-radius": '10px',
                  "box-shadow": '0 10px 30px rgba(0,0,0,0.35)',
                  padding: '6px',
                  "z-index": '100',
                  display: 'flex',
                  "flex-direction": 'column',
                  gap: '2px',
                }}
              >
                <button
                  onClick={() => { setModelChoice(''); setPickerOpen(false); }}
                  title={t('topbar.model_auto_tip')}
                  style={{
                    display: 'flex', "align-items": 'center', "justify-content": 'space-between',
                    padding: '8px 10px', "border-radius": '6px', border: 'none',
                    background: modelChoice() === '' ? 'rgba(255,122,61,0.12)' : 'transparent',
                    color: modelChoice() === '' ? 'var(--accent)' : 'var(--text-primary)',
                    "font-size": 'var(--font-small)', "font-weight": '500', cursor: 'pointer',
                    "text-align": 'left',
                  }}
                >
                  <span>{t('input.model.auto')}</span>
                  <span style={{ "font-size": '10px', color: 'var(--text-muted)' }}>{t('topbar.fallback')}</span>
                </button>

                <For each={providers()}>
                  {(p) => {
                    const isHot = () => !!p.cooldown;
                    const isSelected = () => modelChoice() === p.id;
                    return (
                      <button
                        onClick={() => {
                          // Allow selecting even if in cooldown — maybe the user
                          // wants to retry manually. The gateway will surface
                          // the provider's real error if still 429.
                          setModelChoice(p.id);
                          setPickerOpen(false);
                        }}
                        title={t(isHot() ? 'topbar.model_cooldown_tip' : 'topbar.model_select_tip', { model: labelFor(p.id) })}
                        style={{
                          display: 'flex', "align-items": 'center', "justify-content": 'space-between',
                          padding: '8px 10px', "border-radius": '6px', border: 'none',
                          background: isSelected() ? 'rgba(255,122,61,0.12)' : 'transparent',
                          color: isSelected()
                            ? 'var(--accent)'
                            : isHot() ? 'var(--text-muted)' : 'var(--text-primary)',
                          "font-size": 'var(--font-small)', "font-weight": '500', cursor: 'pointer',
                          "text-align": 'left',
                          opacity: isHot() ? '0.65' : '1',
                        }}
                      >
                        <span style={{ display: 'inline-flex', "align-items": 'center', gap: '6px' }}>
                          <span>{labelFor(p.id)}</span>
                          <Show when={isHot()}>
                            <span style={{
                              "font-size": '9px', "font-weight": '700',
                              "letter-spacing": '0.04em', "text-transform": 'uppercase',
                              padding: '1px 5px', "border-radius": '4px',
                              background: 'rgba(226,75,74,0.15)',
                              color: '#e2555a',
                              border: '1px solid rgba(226,75,74,0.3)',
                            }}>
                              {t('topbar.quota_out')}
                            </span>
                          </Show>
                        </span>
                        <Show when={isSelected()}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                            <path d="M20 6L9 17l-5-5" />
                          </svg>
                        </Show>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </div>

    {/* Settings side-sheet — slides in from the right when settingsOpen() */}
    <Show when={settingsOpen()}>
      <div
        onClick={() => setSettingsOpen(false)}
        style={{
          position: 'fixed', inset: '0',
          background: 'rgba(0,0,0,0.45)',
          'z-index': '9996',
          'backdrop-filter': 'blur(2px)',
        }}
      />
      <div
        class="animate-slide-right"
        style={{
          position: 'fixed', top: '0', right: '0', bottom: '0',
          width: '680px', 'max-width': '100vw',
          'z-index': '9997',
          display: 'flex', 'flex-direction': 'column',
          background: 'var(--bg)',
          'border-left': '1px solid var(--border-subtle)',
          'box-shadow': '-12px 0 40px rgba(0,0,0,0.4)',
        }}
      >
        {/* Sheet header */}
        <div style={{
          padding: '14px 18px',
          display: 'flex', 'align-items': 'center',
          'border-bottom': '1px solid var(--border-subtle)',
          'flex-shrink': '0',
        }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style={{ 'margin-right': '8px' }}>
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
          <span style={{ 'font-size': 'var(--font-body)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', flex: '1' }}>
            {t('settings.title')}
          </span>
          <button
            onClick={() => setSettingsOpen(false)}
            title={t('settings.close')}
            aria-label={t('settings.close')}
            style={{
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.08)',
              'border-radius': '8px',
              cursor: 'pointer',
              color: 'var(--text-muted)',
              padding: '4px 8px',
              display: 'flex',
              transition: 'background 150ms',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.1)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.06)'; }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M18 6 6 18M6 6l12 12"/>
            </svg>
          </button>
        </div>

        {/* Tab bar */}
        <div style={{
          display: 'flex', gap: '4px', padding: '10px 18px 0', 'flex-shrink': '0',
          'border-bottom': '1px solid var(--border-subtle)',
        }}>
          <For each={SETTINGS_TABS}>
            {(tab) => {
              const active = () => settingsTab() === tab.id;
              return (
                <button
                  onClick={() => setSettingsTab(tab.id)}
                  title={t(`${tab.labelKey}_tip`)}
                  style={{
                    padding: '8px 14px 10px', border: 'none', background: 'transparent',
                    cursor: 'pointer', 'font-size': 'var(--font-small)',
                    'font-weight': active() ? 'var(--font-weight-bold)' : 'var(--font-weight-medium)',
                    color: active() ? 'var(--accent)' : 'var(--text-muted)',
                    'border-bottom': `2px solid ${active() ? 'var(--accent)' : 'transparent'}`,
                    'margin-bottom': '-1px', transition: 'color 120ms ease',
                  }}
                  onMouseEnter={(e) => { if (!active()) e.currentTarget.style.color = 'var(--text-primary)'; }}
                  onMouseLeave={(e) => { if (!active()) e.currentTarget.style.color = 'var(--text-muted)'; }}
                >
                  {t(tab.labelKey)}
                </button>
              );
            }}
          </For>
        </div>

        {/* Scrollable content */}
        <div style={{ flex: '1', overflow: 'auto' }}>
          <Suspense>
          <Show when={settingsTab() === 'general'}><GeneralSettings /></Show>
          <Show when={settingsTab() === 'services'}><ServicesSettings /></Show>
          <Show when={settingsTab() === 'plugins'}><PluginsSettings /></Show>
          <Show when={settingsTab() === 'keys'}><ByokSettings /></Show>
          <Show when={settingsTab() === 'passwords'}><PasswordsSettings /></Show>
          <Show when={settingsTab() === 'developer'}><DeveloperSettings /></Show>
          </Suspense>
        </div>
      </div>
    </Show>
    </>
  );
};

/**
 * UrlPill — a subtle expandable URL input that lives in the topbar.
 * Collapsed: a small pill with globe icon + "URL" hint.
 * Expanded: a narrow input field (240px). Enter opens a webview panel.
 * Keyboard shortcut: ⌘L / Ctrl+L to open from anywhere.
 */
const UrlPill: Component = () => {
  const [expanded, setExpanded] = createSignal(false);
  const [value, setValue] = createSignal('');
  let inputRef: HTMLInputElement | undefined;

  function open() {
    setExpanded(true);
    setProfileChoice('default');
    void refreshBrowserProfiles();
    setTimeout(() => inputRef?.focus(), 50);
  }

  function close() {
    setExpanded(false);
    setValue('');
  }

  /** `default` | `ephemeral` | `project:<id>` — the jar the new panel opens on. */
  const [profileChoice, setProfileChoice] = createSignal('default');
  let pillRef: HTMLDivElement | undefined;

  function chosenProfile(): TabProfile | undefined {
    const v = profileChoice();
    if (v === 'ephemeral') return { kind: 'ephemeral' };
    if (v.startsWith('project:')) {
      const id = v.slice('project:'.length);
      const known = browserProfiles()?.find((p) => p.id === id);
      return { kind: 'project', id, ...(known && known.label !== id ? { label: known.label } : {}) };
    }
    return undefined;
  }

  function submit() {
    const raw = value().trim();
    // Spawn a new browser FloatingPanel — normalizeUserUrl handles empty/search/domain
    dataStore.spawnBrowserPanel(raw, { profile: chosenProfile() });
    close();
  }

  onMount(() => {
    // Same reasoning as the settings sheet: this pill owns its own open state,
    // so the tour asks for it instead of duplicating it in a store.
    const onOpenRequest = () => open();
    window.addEventListener(OPEN_URL_BAR_EVENT, onOpenRequest);
    onCleanup(() => window.removeEventListener(OPEN_URL_BAR_EVENT, onOpenRequest));

    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        open();
      }
      if (e.key === 'Escape' && expanded()) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    onCleanup(() => window.removeEventListener('keydown', onKey));
  });

  return (
    <div style={{
      display: 'flex', "align-items": 'center', gap: '6px',
      padding: expanded() ? '3px 10px' : '3px 9px',
      "border-radius": '999px',
      background: expanded() ? 'var(--surface-2)' : 'var(--surface-1)',
      border: `1px solid ${expanded() ? 'var(--accent)' : 'var(--border-subtle)'}`,
      transition: 'all 200ms cubic-bezier(0.22, 1, 0.36, 1)',
      cursor: expanded() ? 'text' : 'pointer',
      "margin-left": '4px', "flex-shrink": '0', "white-space": 'nowrap',
    }}
      ref={pillRef}
      data-tour="url"
      title={expanded() ? undefined : t('topbar.url.tip')}
      onClick={() => { if (!expanded()) open(); }}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={expanded() ? 'var(--accent)' : 'var(--text-muted)'} stroke-width="1.8"
        style={{ transition: 'stroke 200ms ease', "flex-shrink": '0' }}>
        <circle cx="12" cy="12" r="10"/>
        <line x1="2" y1="12" x2="22" y2="12"/>
        <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"/>
      </svg>

      <Show when={expanded()} fallback={
        <div style={{
          display: 'flex', "align-items": 'center', gap: '6px',
          "font-size": '10px', color: 'var(--text-muted)', "font-weight": '500',
        }}>
          <span>{t('topbar.url.open')}</span>
          <span class="astral-topbar-kbd" style={{
            padding: '1px 4px', "border-radius": '3px',
            background: 'var(--border-subtle)', color: 'var(--text-ghost)',
            "font-size": '9px', "font-family": 'ui-monospace, monospace',
          }}>⌘L</span>
        </div>
      }>
        <input
          ref={inputRef}
          type="text"
          value={value()}
          onInput={(e) => setValue(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); submit(); }
            if (e.key === 'Escape') { e.preventDefault(); close(); }
          }}
          onBlur={(e) => {
            // Moving to the profile picker beside it is not leaving the pill.
            const next = e.relatedTarget as Node | null;
            if (next && pillRef?.contains(next)) return;
            if (!value().trim()) close();
          }}
          placeholder={t('topbar.url.placeholder')}
          style={{
            background: 'transparent', border: 'none', outline: 'none',
            color: 'var(--text-primary)', "font-size": 'var(--font-caption)',
            width: '240px', padding: '0',
            "font-family": 'inherit',
          }}
        />
        <select
          data-url-profile
          aria-label={t('topbar.url.profile_label')}
          title={t('topbar.url.profile_label')}
          value={profileChoice()}
          onChange={(e) => {
            setProfileChoice(e.currentTarget.value);
            inputRef?.focus();
          }}
          onBlur={(e) => {
            const next = e.relatedTarget as Node | null;
            if (next && pillRef?.contains(next)) return;
            if (!value().trim()) close();
          }}
          style={{
            background: 'transparent', border: 'none', outline: 'none',
            color: profileChoice() === 'default' ? 'var(--text-muted)' : 'var(--accent)',
            "font-size": '10px', "font-family": 'inherit', "max-width": '110px', cursor: 'pointer',
          }}
        >
          <option value="default">{t('profile.default')}</option>
          <option value="ephemeral">{t('profile.ephemeral')}</option>
          <For each={browserProfiles() ?? []}>
            {(p) => <option value={`project:${p.id}`}>{t('profile.project', { name: projectDisplayName(p) })}</option>}
          </For>
        </select>
      </Show>
    </div>
  );
};

export default Topbar;
