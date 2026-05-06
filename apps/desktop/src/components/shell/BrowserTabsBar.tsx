import { type Component, For, Show } from 'solid-js';
import { browserStore } from '../../store/browser';
import type { BrowserTab } from '../../lib/commands';

export const BrowserTabsBar: Component = () => {
  return (
    <Show when={browserStore.tabs.length > 0}>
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
        <For each={browserStore.tabs}>
          {(tab) => <BrowserTabPill tab={tab} />}
        </For>
        <button
          onClick={() => browserStore.openHomepage()}
          title="New tab (Google)"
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

const BrowserTabPill: Component<{ tab: BrowserTab }> = (props) => {
  const displayTitle = () => {
    const t = props.tab.title;
    if (t && t.length > 0 && !t.startsWith('astral-tab')) {
      return t;
    }
    try {
      return new URL(props.tab.url).hostname.replace(/^www\./, '');
    } catch {
      return props.tab.url;
    }
  };

  return (
    <div
      onClick={() => browserStore.focusTab(props.tab.label)}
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
      title={props.tab.url}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'var(--surface-3, var(--surface-2))';
        e.currentTarget.style.borderColor = 'var(--border-default, var(--border-subtle))';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'var(--surface-2)';
        e.currentTarget.style.borderColor = 'var(--border-subtle)';
      }}
    >
      <Favicon url={props.tab.url} />
      <span
        style={{
          overflow: 'hidden',
          'text-overflow': 'ellipsis',
          'white-space': 'nowrap',
        }}
      >
        {displayTitle()}
      </span>
      <button
        onClick={(e) => {
          e.stopPropagation();
          browserStore.closeTab(props.tab.label);
        }}
        aria-label="Close tab"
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
};

const Favicon: Component<{ url: string }> = (props) => {
  let host = '';
  try {
    host = new URL(props.url).hostname;
  } catch {
    // invalid URL — no favicon
  }
  if (!host) return null;

  const faviconUrl = `https://www.google.com/s2/favicons?domain=${host}&sz=32`;

  return (
    <img
      src={faviconUrl}
      width="14"
      height="14"
      style={{
        'flex-shrink': '0',
        'border-radius': '2px',
      }}
      onError={(e) => {
        e.currentTarget.style.display = 'none';
      }}
    />
  );
};
