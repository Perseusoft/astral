import { type Component, Show, createSignal, onMount, onCleanup } from 'solid-js';
import { t } from '../../i18n';
import { theme, toggleTheme } from '../../store/theme';
import { searchMode, toggleMode } from '../../store/search-mode';
import { agentStatus } from '../../store/agent-status';
import { cartStore } from '../../store/cart';
import { dataStore } from '../../store/data';
import { welcomeStore } from '../../store/welcome';
import { notifOpen, setNotifOpen } from '../../App';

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

  const updateNp = () => setNp((window as any).__astral_now_playing || null);

  onMount(() => {
    window.addEventListener('astral:nowplaying', updateNp);
    // Poll for elapsed updates
    const interval = setInterval(updateNp, 1000);
    onCleanup(() => {
      window.removeEventListener('astral:nowplaying', updateNp);
      clearInterval(interval);
    });
  });

  return (
    <div style={{
      height: '40px', "flex-shrink": '0',
      display: 'flex', "align-items": 'center', "justify-content": 'space-between',
      padding: '0 12px 0 12px',
      background: isActive() ? 'rgba(255,122,61,0.03)' : 'var(--bg)',
      "border-bottom": '1px solid var(--border-subtle)',
      transition: 'background 0.3s ease',
    }}>
      {/* Left: Logo + Orb + Status */}
      <div style={{ display: 'flex', "align-items": 'center', gap: '10px' }}>
        {/* Astral brand logo */}
        <div style={{ width: '24px', height: '24px', "border-radius": '6px', background: 'var(--accent-bg)', display: 'flex', "align-items": 'center', "justify-content": 'center', padding: '3px' }}>
          <svg viewBox="0 0 64 64" width="16" height="16">
            <defs>
              <linearGradient id="a-grad-tb" x1="0.5" y1="1" x2="0.5" y2="0">
                <stop offset="0" stop-color="#FFB84D"/>
                <stop offset="0.5" stop-color="#FF7A3D"/>
                <stop offset="1" stop-color="#00C9DB"/>
              </linearGradient>
            </defs>
            <path d="M 32 6 L 58 58 L 46 58 L 32 23 L 18 58 L 6 58 Z" fill="url(#a-grad-tb)"/>
            <ellipse cx="32" cy="45" rx="4" ry="4" fill="#FFB84D"/>
          </svg>
        </div>

        <div style={{ width: '1px', height: '14px', background: 'var(--border-subtle)' }} />

        {/* Presence orb */}
        <div style={{ width: '16px', height: '16px', position: 'relative', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
          <div style={{
            position: 'absolute', inset: '0', "border-radius": '50%',
            border: isActive() ? '1.5px solid var(--accent)' : '1.5px solid rgba(255,122,61,0.25)',
            transition: 'border-color 0.3s ease',
          }} />
          <div
            class={isActive() ? 'animate-orb' : ''}
            style={{ width: '6px', height: '6px', "border-radius": '50%', background: 'var(--accent)', opacity: isActive() ? '1' : '0.4' }}
          />
        </div>

        {/* Status text */}
        <span style={{ "font-size": '11px' }}>
          <span style={{ color: 'var(--accent-text)', "font-weight": '500' }}>Astral</span>
          <span style={{ color: isActive() ? 'var(--text-secondary)' : 'var(--text-muted)' }}> · {agentStatus.text}</span>
        </span>

        {/* Dots when active */}
        <Show when={isActive()}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '3px', "margin-left": '2px' }}>
            <span class="dot-1" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
            <span class="dot-2" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
            <span class="dot-3" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
          </div>
        </Show>
      </div>

      {/* Center: Mini music player (when a track is loaded) */}
      <Show when={np()}>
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
                title="Click to show music panel"
              >
                <Show when={np()!.cover}>
                  <img src={np()!.cover} style={{
                    width: '24px', height: '24px', "border-radius": '4px', "object-fit": 'cover',
                    "box-shadow": np()!.playing ? `0 0 8px ${np()!.color}40` : 'none',
                    transition: 'box-shadow 300ms ease',
                  }} />
                </Show>
                <div style={{ "min-width": '0', "max-width": '120px' }}>
                  <div style={{ "font-size": '10px', "font-weight": '500', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                    {np()!.title}
                  </div>
                  <div style={{ "font-size": '9px', color: 'var(--text-muted)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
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
                <button class="icon-btn" aria-label="Previous track" style={{ width: '20px', height: '20px' }} onClick={np()!.onPrev}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M19 20L9 12l10-8v16zM5 19V5h2v14H5z"/></svg>
                </button>
                <button class="icon-btn" aria-label={np()!.playing ? 'Pause' : 'Play'} style={{ width: '24px', height: '24px', background: `${np()!.color}15`, "border-radius": '50%' }} onClick={np()!.onToggle}>
                  {np()!.playing
                    ? <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
                    : <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  }
                </button>
                <button class="icon-btn" aria-label="Next track" style={{ width: '20px', height: '20px' }} onClick={np()!.onNext}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M5 4l10 8-10 8V4zm12-1h2v18h-2V3z"/></svg>
                </button>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* Right: chat toggle + cart + theme toggle + settings */}
      <div style={{ display: 'flex', "align-items": 'center', gap: '2px' }}>
        {/* Show chat button (only when hidden) */}
        <Show when={props.chatHidden}>
          <button class="icon-btn" onClick={props.onShowChat} title="Show chat"
            style={{ background: 'rgba(255,122,61,0.1)', border: '1px solid rgba(255,122,61,0.2)', color: 'var(--accent)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
            </svg>
          </button>
        </Show>

        {/* Cart button */}
        <button class="icon-btn" onClick={() => cartStore.toggleCart()} title={`Cart (${cartStore.count})`}
          style={{ position: 'relative', ...(cartStore.count > 0 ? { background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.2)', color: '#f59e0b' } : {}) }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="8" cy="21" r="1" /><circle cx="19" cy="21" r="1" />
            <path d="M2.05 2.05h2l2.66 12.42a2 2 0 002 1.58h9.78a2 2 0 001.95-1.57l1.65-7.43H5.12" />
          </svg>
          <Show when={cartStore.count > 0}>
            <span style={{
              position: 'absolute', top: '-4px', right: '-4px',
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
        <button class="icon-btn" onClick={() => setNotifOpen(v => !v)} title="Notifications" style={{ position: 'relative' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/>
          </svg>
          <span style={{
            position: 'absolute', top: '-4px', right: '-4px',
            "min-width": '16px', height: '16px',
            "border-radius": '8px', "font-size": '9px', "font-weight": '700',
            background: '#ef4444', color: '#fff',
            display: 'flex', "align-items": 'center', "justify-content": 'center',
            padding: '0 4px', "line-height": '1',
            "box-shadow": '0 1px 4px rgba(0,0,0,0.3)',
          }}>3</span>
        </button>

        {/* Theme toggle */}
        <button class="icon-btn" onClick={toggleTheme}
          title={theme() === 'dark' ? 'Light mode' : 'Dark mode'}
          style={{ "font-size": '13px' }}>
          {theme() === 'dark' ? '☀' : '☾'}
        </button>

        {/* Search mode toggle: UADP vs Web */}
        <button
          class="icon-btn"
          onClick={toggleMode}
          title={searchMode() === 'uadp' ? 'UADP Mode' : 'Web Mode'}
          style={searchMode() === 'uadp'
            ? { background: 'rgba(255,122,61,0.15)', border: '1px solid rgba(255,122,61,0.3)', color: 'var(--accent)' }
            : { background: 'rgba(0,201,219,0.12)', border: '1px solid rgba(0,201,219,0.25)', color: '#00C9DB' }
          }
        >
          {searchMode() === 'uadp'
            ? (
              /* UADP mode: simplified Astral triangular protocol icon */
              <svg width="14" height="14" viewBox="0 0 64 64" fill="none">
                <path d="M 32 6 L 58 58 L 46 58 L 32 23 L 18 58 L 6 58 Z" fill="currentColor" />
                <ellipse cx="32" cy="45" rx="4" ry="4" fill="currentColor" opacity="0.7" />
              </svg>
            )
            : (
              /* Web mode: globe icon */
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <circle cx="12" cy="12" r="10" />
                <path d="M2 12h20" />
                <path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z" />
              </svg>
            )
          }
        </button>

        {/* Help / Guide button */}
        <button class="icon-btn" onClick={() => welcomeStore.show()} title={t('welcome.help_tooltip')}
          style={{ "font-size": '13px', "font-weight": '700' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="12" cy="12" r="10"/>
            <path d="M9.09 9a3 3 0 015.83 1c0 2-3 3-3 3"/>
            <circle cx="12" cy="17" r="0.5" fill="currentColor"/>
          </svg>
        </button>

        {/* Settings */}
        <button class="icon-btn" title="Settings">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="3" /><path d="M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.1a2 2 0 011 1.72v.51a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.39a2 2 0 00-.73-2.73l-.15-.08a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2z" /></svg>
        </button>
      </div>
    </div>
  );
};

export default Topbar;
