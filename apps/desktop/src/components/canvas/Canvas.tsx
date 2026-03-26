import { type Component, Show, For } from 'solid-js';
import { dataStore } from '../../store/data';
import FloatingPanel from './FloatingPanel';
import { t } from '../../i18n';

const Canvas: Component = () => {
  const hasPanels = () => dataStore.panels.length > 0;

  return (
    <div style={{
      position: 'relative',
      width: '100%',
      height: '100%',
      overflow: 'hidden',
    }}>
      <Show when={hasPanels()} fallback={<EmptyCanvas />}>
        <For each={dataStore.panels}>
          {(panel) => <FloatingPanel panel={panel} />}
        </For>
      </Show>
    </div>
  );
};

const EmptyCanvas: Component = () => (
  <div style={{
    display: 'flex',
    "flex-direction": 'column',
    "align-items": 'center',
    "justify-content": 'center',
    height: '100%',
    gap: '8px',
  }}>
    <h1 style={{ "font-size": '28px', "font-weight": '500', color: 'var(--text-primary)' }}>{t('canvas.hello')}</h1>
    <p style={{ "font-size": '13px', color: 'var(--text-muted)' }}>{t('canvas.subtitle')}</p>
    <div class="animate-orb" style={{
      width: '28px', height: '28px', "border-radius": '50%',
      background: 'var(--accent)', opacity: '0.5', "margin-top": '16px',
    }} />
  </div>
);

export default Canvas;
