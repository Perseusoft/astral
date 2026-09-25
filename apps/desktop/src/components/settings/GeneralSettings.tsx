import { type Component, For } from 'solid-js';
import { demoMode, setDemoMode } from '../../store/demoMode';
import { LANGUAGES, language, setLanguage } from '../../store/language';
import { t } from '../../i18n';

const GeneralSettings: Component = () => {
  return (
    <div style={{
      display: 'flex',
      'flex-direction': 'column',
      gap: '14px',
      padding: '20px',
      'max-width': '640px',
      width: '100%',
      margin: '0 auto',
      'box-sizing': 'border-box',
    }}>
      {/* Section heading */}
      <div>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'margin-bottom': '4px' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
          <span style={{ 'font-size': 'var(--font-h1)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('settings.general.title')}
          </span>
        </div>
        <p style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', margin: '0' }}>
          {t('settings.general.subtitle')}
        </p>
      </div>

      {/* Language row — segmented picker, same card language as Demo Mode.
          This is the single source of truth: UI copy, speech recognition and TTS. */}
      <div style={{
        background: 'var(--surface-1)',
        border: '1px solid var(--border-subtle)',
        'border-radius': '12px',
        padding: '14px 16px',
        display: 'flex',
        'align-items': 'center',
        gap: '12px',
      }}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.language.title')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.language.desc')}
          </div>
        </div>

        {/* Segmented control */}
        <div
          role="radiogroup"
          aria-label={t('settings.language.title')}
          style={{
            'flex-shrink': '0',
            display: 'flex',
            gap: '2px',
            padding: '2px',
            'border-radius': '9px',
            background: 'rgba(255,255,255,0.06)',
          }}
        >
          <For each={LANGUAGES}>
            {(lang) => {
              const active = () => language() === lang.code;
              return (
                <button
                  role="radio"
                  aria-checked={active()}
                  title={lang.hint}
                  onClick={() => setLanguage(lang.code)}
                  style={{
                    padding: '6px 12px',
                    'border-radius': '7px',
                    border: 'none',
                    cursor: 'pointer',
                    'font-size': 'var(--font-caption)',
                    'font-weight': 'var(--font-weight-bold)',
                    'font-family': 'inherit',
                    color: active() ? '#fff' : 'var(--text-secondary)',
                    background: active() ? 'var(--accent)' : 'transparent',
                    transition: 'background 200ms ease, color 200ms ease',
                    'white-space': 'nowrap',
                  }}
                >
                  {lang.label}
                </button>
              );
            }}
          </For>
        </div>
      </div>

      {/* Demo Mode row */}
      <div style={{
        background: 'var(--surface-1)',
        border: demoMode()
          ? '1px solid rgba(0, 201, 219, 0.2)'
          : '1px solid var(--border-subtle)',
        'border-radius': '12px',
        padding: '14px 16px',
        display: 'flex',
        'align-items': 'center',
        gap: '12px',
        transition: 'border-color 200ms ease',
      }}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.demo.title')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.demo.desc')}
          </div>
        </div>

        {/* Toggle switch */}
        <button
          role="switch"
          aria-checked={demoMode()}
          title={t(demoMode() ? 'settings.demo.off_hint' : 'settings.demo.on_hint')}
          aria-label={t(demoMode() ? 'settings.demo.off_hint' : 'settings.demo.on_hint')}
          onClick={() => setDemoMode(!demoMode())}
          style={{
            'flex-shrink': '0',
            width: '40px',
            height: '22px',
            'border-radius': '11px',
            border: 'none',
            cursor: 'pointer',
            background: demoMode() ? 'var(--accent)' : 'rgba(255,255,255,0.12)',
            position: 'relative',
            transition: 'background 200ms ease',
            padding: '0',
          }}
        >
          <div style={{
            position: 'absolute',
            top: '3px',
            left: demoMode() ? '21px' : '3px',
            width: '16px',
            height: '16px',
            'border-radius': '50%',
            background: '#fff',
            transition: 'left 200ms ease',
            'box-shadow': '0 1px 3px rgba(0,0,0,0.3)',
          }} />
        </button>
      </div>
    </div>
  );
};

export default GeneralSettings;
