import { type Component, Show } from 'solid-js';
import { t } from '../../i18n';
import { theme, toggleTheme } from '../../store/theme';
import { agentStatus } from '../../store/agent-status';
import { cartStore } from '../../store/cart';

interface Props {
  chatHidden: boolean;
  onShowChat: () => void;
}

const Topbar: Component<Props> = (props) => {
  const isActive = () => agentStatus.status !== 'idle';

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

      {/* Right: chat toggle + cart + theme toggle + settings */}
      <div style={{ display: 'flex', "align-items": 'center', gap: '2px' }}>
        {/* Show chat button (only when hidden) */}
        <Show when={props.chatHidden}>
          <button
            onClick={props.onShowChat}
            style={{
              width: '28px', height: '28px', "border-radius": '6px',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              background: 'rgba(255,122,61,0.1)', border: '1px solid rgba(255,122,61,0.2)',
              cursor: 'pointer', color: 'var(--accent)',
              transition: 'all 150ms',
              animation: 'fadeIn 0.3s ease',
            }}
            title="Show chat"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
            </svg>
          </button>
        </Show>

        {/* Cart button */}
        <button
          onClick={() => cartStore.toggleCart()}
          style={{
            position: 'relative',
            width: '28px', height: '28px', "border-radius": '6px',
            display: 'flex', "align-items": 'center', "justify-content": 'center',
            background: cartStore.count > 0 ? 'rgba(245,158,11,0.1)' : 'none',
            border: cartStore.count > 0 ? '1px solid rgba(245,158,11,0.2)' : 'none',
            cursor: 'pointer', color: cartStore.count > 0 ? '#f59e0b' : 'var(--text-muted)',
            transition: 'all 150ms',
          }}
          title={`Cart (${cartStore.count})`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="8" cy="21" r="1" /><circle cx="19" cy="21" r="1" />
            <path d="M2.05 2.05h2l2.66 12.42a2 2 0 002 1.58h9.78a2 2 0 001.95-1.57l1.65-7.43H5.12" />
          </svg>
          <Show when={cartStore.count > 0}>
            <span style={{
              position: 'absolute', top: '-2px', right: '-2px',
              "min-width": '14px', height: '14px',
              "border-radius": '7px', "font-size": '9px', "font-weight": '700',
              background: '#f59e0b', color: '#000',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              padding: '0 3px',
              "line-height": '1',
            }}>
              {cartStore.count}
            </span>
          </Show>
        </button>

        <button
          onClick={toggleTheme}
          style={{ width: '28px', height: '28px', "border-radius": '6px', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', "font-size": '13px' }}
          title={theme() === 'dark' ? 'Light mode' : 'Dark mode'}
        >
          {theme() === 'dark' ? '☀' : '☾'}
        </button>
        <button style={{ width: '28px', height: '28px', "border-radius": '6px', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="3" /><path d="M12.22 2h-.44a2 2 0 00-2 2v.18a2 2 0 01-1 1.73l-.43.25a2 2 0 01-2 0l-.15-.08a2 2 0 00-2.73.73l-.22.38a2 2 0 00.73 2.73l.15.1a2 2 0 011 1.72v.51a2 2 0 01-1 1.74l-.15.09a2 2 0 00-.73 2.73l.22.38a2 2 0 002.73.73l.15-.08a2 2 0 012 0l.43.25a2 2 0 011 1.73V20a2 2 0 002 2h.44a2 2 0 002-2v-.18a2 2 0 011-1.73l.43-.25a2 2 0 012 0l.15.08a2 2 0 002.73-.73l.22-.39a2 2 0 00-.73-2.73l-.15-.08a2 2 0 01-1-1.74v-.5a2 2 0 011-1.74l.15-.09a2 2 0 00.73-2.73l-.22-.38a2 2 0 00-2.73-.73l-.15.08a2 2 0 01-2 0l-.43-.25a2 2 0 01-1-1.73V4a2 2 0 00-2-2z" /></svg>
        </button>
      </div>
    </div>
  );
};

export default Topbar;
