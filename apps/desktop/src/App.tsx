import { type Component, createSignal, Show, For } from 'solid-js';
import Topbar from './components/shell/Topbar';
import InputBar from './components/shell/InputBar';
import Canvas from './components/canvas/Canvas';
import ChatPanel from './components/panels/ChatPanel';
import CartPanel from './components/panels/CartPanel';
import WelcomeDialog from './components/shell/WelcomeDialog';
import { cartStore } from './store/cart';

// Notification store — shared with Topbar
export const [notifOpen, setNotifOpen] = createSignal(false);

const NOTIFICATIONS = [
  { iconPath: 'M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82z M7 7h.01', title: 'New MacBook Pro M5 available', body: 'Market has new listings for the M5 Pro and M5 Max models.', time: '2m ago', color: '#f59e0b', unread: true },
  { iconPath: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z', title: 'Camila Ruiz sent a message', body: 'Hey, are we still meeting tomorrow?', time: '15m ago', color: '#3b82f6', unread: true },
  { iconPath: 'M12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6', title: 'Payment received', body: 'Salary deposit of $45,000 MXN from TechStartup SA.', time: '1h ago', color: '#22c55e', unread: true },
  { iconPath: 'M4 22h16a2 2 0 002-2V4a2 2 0 00-2-2H8a2 2 0 00-2 2v16a2 2 0 01-2 2zm0 0a2 2 0 01-2-2v-9c0-1.1.9-2 2-2h2 M14 2v6l-2-1-2 1V2', title: 'Breaking: AI regulation update', body: 'Herald: New AI safety framework announced at EU summit.', time: '2h ago', color: '#8b5cf6', unread: false },
  { iconPath: 'M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z', title: 'Order shipped', body: 'Your USB-C hub from Market is on its way.', time: '3h ago', color: '#f97316', unread: false },
  { iconPath: 'M9 18V5l12-2v13 M9 18c0 1.66-1.34 3-3 3s-3-1.34-3-3 1.34-3 3-3 3 1.34 3 3zm12-2c0 1.66-1.34 3-3 3s-3-1.34-3-3 1.34-3 3-3 3 1.34 3 3z', title: 'Weekly Discover playlist', body: 'Lyra created a new personalized playlist for you.', time: '5h ago', color: '#ec4899', unread: false },
];

const App: Component = () => {
  const [chatMode, setChatMode] = createSignal<'sidebar' | 'bubble' | 'hidden'>('sidebar');

  return (
    <div style={{
      display: 'flex', "flex-direction": 'column',
      height: '100vh', width: '100vw', overflow: 'hidden',
      background: 'var(--bg)', color: 'var(--text-primary)',
    }}>
      {/* Single unified top bar — logo + presence + controls */}
      <Topbar chatHidden={chatMode() === 'hidden'} onShowChat={() => setChatMode('sidebar')} />

      {/* Middle: Canvas + Chat sidebar — row on desktop, column on mobile */}
      <div class="astral-main-split" style={{ display: 'flex', "flex-direction": 'row', flex: '1', "min-height": '0', overflow: 'hidden' }}>
        <div class="astral-canvas-wrap" style={{ flex: '1', "min-width": '0', overflow: 'auto' }}>
          <Canvas />
        </div>
        <Show when={chatMode() === 'sidebar'}>
          <ChatPanel mode="sidebar" onModeChange={setChatMode} />
        </Show>
      </div>

      {/* Input Bar — fixed bottom */}
      <InputBar />

      {/* Floating chat bubble — surfaces when the sidebar is hidden.
          Sits above the input bar so it's always a thumb away. */}
      <Show when={chatMode() === 'hidden'}>
        <button
          class="astral-chat-fab"
          onClick={() => setChatMode('sidebar')}
          aria-label="Open chat"
          title="Open chat"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
          </svg>
        </button>
      </Show>

      {/* Welcome dialog — shown on first launch */}
      <WelcomeDialog />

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
            <span style={{ "font-size": '14px', "font-weight": '700', color: 'var(--text-primary)', flex: '1' }}>Notifications</span>
            <button onClick={() => setNotifOpen(false)} style={{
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
            <For each={NOTIFICATIONS}>{(n, i) => (
              <div class="animate-fade-up" style={{
                "animation-delay": `${i() * 50}ms`,
                padding: '12px', "margin-bottom": '4px', "border-radius": '12px',
                background: n.unread ? 'rgba(255,255,255,0.04)' : 'transparent',
                border: `1px solid ${n.unread ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.02)'}`,
                cursor: 'pointer', transition: 'all 150ms ease',
              }}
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
                      <span style={{ "font-size": '12px', "font-weight": n.unread ? '700' : '500', color: 'var(--text-primary)', flex: '1', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{n.title}</span>
                      <span style={{ "font-size": '9px', color: 'var(--text-ghost)', "flex-shrink": '0' }}>{n.time}</span>
                    </div>
                    <div style={{ "font-size": '11px', color: 'var(--text-muted)', "line-height": '1.5' }}>{n.body}</div>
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
