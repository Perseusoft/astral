import { type Component, Show } from 'solid-js';
import { agentStatus } from '../../store/agent-status';

const PresenceStrip: Component = () => {
  const isActive = () => agentStatus.status !== 'idle';

  return (
    <div style={{
      height: '32px',
      "flex-shrink": '0',
      display: 'flex',
      "align-items": 'center',
      "justify-content": 'space-between',
      padding: '0 16px 0 12px',
      background: isActive() ? 'rgba(127,119,221,0.04)' : 'var(--bg)',
      "border-bottom": '1px solid var(--border-subtle)',
      transition: 'background 0.3s ease',
    }}>
      <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
        {/* Orb — pulses faster when active */}
        <div style={{ width: '18px', height: '18px', position: 'relative', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
          <div style={{
            position: 'absolute', inset: '0', "border-radius": '50%',
            border: isActive() ? '1.5px solid var(--accent)' : '1.5px solid rgba(127,119,221,0.3)',
            transition: 'border-color 0.3s ease',
          }} />
          <div
            class={isActive() ? 'animate-orb' : ''}
            style={{
              width: '7px', height: '7px', "border-radius": '50%',
              background: 'var(--accent)',
              opacity: isActive() ? '1' : '0.5',
              transition: 'opacity 0.3s ease',
            }}
          />
        </div>

        <span style={{ "font-size": '11px' }}>
          <span style={{ color: 'var(--accent-text)' }}>Astral</span>
          <span style={{ color: isActive() ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
            {' · '}{agentStatus.text}
          </span>
        </span>
      </div>

      {/* Dots — only show when active */}
      <Show when={isActive()}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '3px' }}>
          <span class="dot-1" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
          <span class="dot-2" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
          <span class="dot-3" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
        </div>
      </Show>
    </div>
  );
};

export default PresenceStrip;
