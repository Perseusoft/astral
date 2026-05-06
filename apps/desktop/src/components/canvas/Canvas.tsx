import { type Component, Show, For } from 'solid-js';
import { dataStore } from '../../store/data';
import FloatingPanel from './FloatingPanel';
import CanvasActionBar from './CanvasActionBar';
import SelectionToolbar from './SelectionToolbar';
import SynthesisActionBar from './SynthesisActionBar';
import { t } from '../../i18n';
import { demoMode } from '../../store/demoMode';

const Canvas: Component = () => {
  const visiblePanels = () => dataStore.panels.filter(p => !p.hidden);
  const hasPanels = () => visiblePanels().length > 0;

  return (
    <div class="astral-canvas" style={{
      position: 'relative',
      width: '100%',
      height: '100%',
      overflow: 'hidden',
    }}>
      <Show when={hasPanels()} fallback={demoMode() ? <EmptyCanvas /> : <EmptyCanvasNonDemo />}>
        <For each={visiblePanels()}>
          {(panel) => <FloatingPanel panel={panel} />}
        </For>
      </Show>
      <CanvasActionBar />
      <SynthesisActionBar />
      <SelectionToolbar />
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
    gap: '12px',
    "user-select": 'none',
  }}>
    {/* Brand logo with glow — full circle + A */}
    <div style={{
      "margin-bottom": '8px',
      animation: 'logoFloat 6s ease-in-out infinite',
      filter: 'drop-shadow(0 0 40px rgba(255,122,61,0.3)) drop-shadow(0 0 80px rgba(255,122,61,0.1))',
    }}>
      <svg viewBox="0 0 300 300" width="96" height="96">
        <defs>
          <linearGradient id="ea-grad" x1="0.5" y1="1" x2="0.5" y2="0">
            <stop offset="0" stop-color="#FFB84D"/>
            <stop offset="0.45" stop-color="#FF7A3D"/>
            <stop offset="1" stop-color="#00C9DB"/>
          </linearGradient>
          <radialGradient id="ea-eye" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#FFFFFF"/>
            <stop offset="0.4" stop-color="#FFB84D"/>
            <stop offset="1" stop-color="#FF7A3D"/>
          </radialGradient>
          <radialGradient id="ea-bg" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#0d0a1a"/>
            <stop offset="1" stop-color="#060612"/>
          </radialGradient>
        </defs>
        <ellipse cx="150" cy="150" rx="110" ry="110" fill="url(#ea-bg)" stroke="rgba(255,122,61,0.15)" stroke-width="1"/>
        <path d="M 65 6 L 125 125 L 101 125 L 65 42 L 29 125 L 5 125 Z" transform="translate(85,85)" fill="url(#ea-grad)"/>
        <ellipse cx="150" cy="180" rx="8" ry="8" fill="url(#ea-eye)"/>
      </svg>
    </div>
    <h1 style={{ "font-size": 'var(--font-display)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "letter-spacing": '0.02em' }}>{t('canvas.hello')}</h1>
    <p style={{ "font-size": 'var(--font-small)', color: 'var(--text-muted)', "max-width": '240px', "text-align": 'center', "line-height": '1.6' }}>{t('canvas.subtitle')}</p>
  </div>
);

const EmptyCanvasNonDemo: Component = () => (
  <div style={{
    display: 'flex',
    "flex-direction": 'column',
    "align-items": 'center',
    "justify-content": 'center',
    height: '100%',
    gap: '12px',
    "user-select": 'none',
  }}>
    <div style={{
      "margin-bottom": '8px',
      animation: 'logoFloat 6s ease-in-out infinite',
      filter: 'drop-shadow(0 0 40px rgba(255,122,61,0.3)) drop-shadow(0 0 80px rgba(255,122,61,0.1))',
    }}>
      <svg viewBox="0 0 300 300" width="96" height="96">
        <defs>
          <linearGradient id="ea-grad2" x1="0.5" y1="1" x2="0.5" y2="0">
            <stop offset="0" stop-color="#FFB84D"/>
            <stop offset="0.45" stop-color="#FF7A3D"/>
            <stop offset="1" stop-color="#00C9DB"/>
          </linearGradient>
          <radialGradient id="ea-eye2" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#FFFFFF"/>
            <stop offset="0.4" stop-color="#FFB84D"/>
            <stop offset="1" stop-color="#FF7A3D"/>
          </radialGradient>
          <radialGradient id="ea-bg2" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#0d0a1a"/>
            <stop offset="1" stop-color="#060612"/>
          </radialGradient>
        </defs>
        <ellipse cx="150" cy="150" rx="110" ry="110" fill="url(#ea-bg2)" stroke="rgba(255,122,61,0.15)" stroke-width="1"/>
        <path d="M 65 6 L 125 125 L 101 125 L 65 42 L 29 125 L 5 125 Z" transform="translate(85,85)" fill="url(#ea-grad2)"/>
        <ellipse cx="150" cy="180" rx="8" ry="8" fill="url(#ea-eye2)"/>
      </svg>
    </div>
    <h1 style={{ "font-size": 'var(--font-display)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "letter-spacing": '0.02em' }}>{t('canvas.hello')}</h1>
    <p style={{ "font-size": 'var(--font-small)', color: 'var(--text-muted)', "max-width": '300px', "text-align": 'center', "line-height": '1.6' }}>
      Astral is ready. Ask me anything, or enable Demo Mode in Settings to see example accounts.
    </p>
  </div>
);

export default Canvas;
