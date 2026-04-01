import { type Component, createSignal, Show } from 'solid-js';
import Topbar from './components/shell/Topbar';
import InputBar from './components/shell/InputBar';
import Canvas from './components/canvas/Canvas';
import ChatPanel from './components/panels/ChatPanel';
import CartPanel from './components/panels/CartPanel';
import WelcomeDialog from './components/shell/WelcomeDialog';
import { cartStore } from './store/cart';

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

      {/* Middle: Canvas + Chat sidebar */}
      <div style={{ display: 'flex', "flex-direction": 'row', flex: '1', "min-height": '0', overflow: 'hidden' }}>
        <div style={{ flex: '1', "min-width": '0', overflow: 'auto' }}>
          <Canvas />
        </div>
        <Show when={chatMode() === 'sidebar'}>
          <ChatPanel mode="sidebar" onModeChange={setChatMode} />
        </Show>
      </div>

      {/* Input Bar — fixed bottom */}
      <InputBar />

      {/* Welcome dialog — shown on first launch */}
      <WelcomeDialog />

      {/* Cart overlay */}
      <Show when={cartStore.open}>
        {/* Backdrop */}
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
