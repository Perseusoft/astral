import { type Component, Show } from 'solid-js';
import { browserStore } from '../../store/browser';

/**
 * BrowserTabsBar — simplified for the single-window multi-webview architecture.
 *
 * Shows one pill ("Astral Browser") when the browser window is open, plus a
 * "+" button to open a new tab inside the browser chrome.  A "×" button on
 * the pill closes the browser window entirely.
 *
 * Internal tab state lives inside the browser-chrome.html webview; we don't
 * replicate it here to avoid polling/event complexity in v1.
 */
export const BrowserTabsBar: Component = () => {
  return (
    <Show when={browserStore.windowOpen}>
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '6px',
          padding: '6px 12px',
          background: 'var(--surface-1)',
          'border-bottom': '1px solid var(--border-subtle)',
          'overflow-x': 'auto',
          'min-height': '36px',
          'scrollbar-width': 'none',
          'flex-shrink': '0',
        }}
      >
        {/* Single browser window pill */}
        <BrowserWindowPill />

        {/* New tab button — emits browser:new-tab to chrome webview */}
        <button
          onClick={() => browserStore.newTab()}
          title="New tab"
          aria-label="New tab"
          style={{
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'center',
            width: '28px',
            height: '28px',
            'border-radius': '6px',
            border: '1px solid var(--border-subtle)',
            background: 'transparent',
            color: 'var(--text-secondary)',
            cursor: 'pointer',
            'flex-shrink': '0',
            transition: 'all 150ms ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'var(--surface-2)';
            e.currentTarget.style.color = 'var(--text-primary)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.color = 'var(--text-secondary)';
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
      </div>
    </Show>
  );
};

const BrowserWindowPill: Component = () => (
  <div
    onClick={() => browserStore.openWindow()}
    style={{
      display: 'flex',
      'align-items': 'center',
      gap: '6px',
      padding: '4px 10px 4px 8px',
      'border-radius': '6px',
      border: '1px solid var(--border-subtle)',
      background: 'var(--surface-2)',
      color: 'var(--text-primary)',
      'font-size': 'var(--font-caption)',
      'font-weight': 'var(--font-weight-medium)',
      cursor: 'pointer',
      'flex-shrink': '0',
      'max-width': '180px',
      transition: 'all 150ms ease',
    }}
    title="Astral Browser"
    onMouseEnter={(e) => {
      e.currentTarget.style.background = 'var(--surface-3, var(--surface-2))';
      e.currentTarget.style.borderColor = 'var(--border-default, var(--border-subtle))';
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.background = 'var(--surface-2)';
      e.currentTarget.style.borderColor = 'var(--border-subtle)';
    }}
  >
    {/* Globe icon */}
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      style={{ 'flex-shrink': '0' }}
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>

    <span
      style={{
        overflow: 'hidden',
        'text-overflow': 'ellipsis',
        'white-space': 'nowrap',
      }}
    >
      Astral Browser
    </span>

    {/* Close window button */}
    <button
      onClick={(e) => {
        e.stopPropagation();
        browserStore.closeWindow();
      }}
      aria-label="Close browser"
      style={{
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'center',
        width: '16px',
        height: '16px',
        'border-radius': '3px',
        border: 'none',
        background: 'transparent',
        color: 'var(--text-muted)',
        cursor: 'pointer',
        'margin-left': '2px',
        'flex-shrink': '0',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'var(--border-default, rgba(255,255,255,0.15))';
        e.currentTarget.style.color = 'var(--text-primary)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'transparent';
        e.currentTarget.style.color = 'var(--text-muted)';
      }}
    >
      <svg
        width="9"
        height="9"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
      >
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </button>
  </div>
);
