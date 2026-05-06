import {
  type Component,
  createSignal,
  onMount,
  onCleanup,
  For,
  Show,
} from 'solid-js';
import { browserStore } from '../../store/browser';
import type { BrowserTab } from '../../store/browser';

// ── Spinner icon ──────────────────────────────────────────────────────────────

const Spinner: Component = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.5"
    stroke-linecap="round"
    style={{
      animation: 'spin 0.8s linear infinite',
      'flex-shrink': '0',
      color: 'var(--accent)',
    }}
  >
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </svg>
);

// ── Favicon / globe fallback ──────────────────────────────────────────────────

const GlobeIcon: Component = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    style={{ 'flex-shrink': '0', color: 'var(--text-muted)' }}
  >
    <circle cx="12" cy="12" r="10" />
    <line x1="2" y1="12" x2="22" y2="12" />
    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
  </svg>
);

// ── Single tab pill ───────────────────────────────────────────────────────────

const TabPill: Component<{ tab: BrowserTab; isActive: boolean }> = (props) => {
  return (
    <div
      onClick={() => browserStore.setActive(props.tab.id)}
      title={props.tab.history[props.tab.current] ?? props.tab.title}
      style={{
        display: 'flex',
        'align-items': 'center',
        gap: '5px',
        padding: '0 8px 0 8px',
        height: '32px',
        'border-radius': '8px',
        border: props.isActive
          ? '1px solid var(--accent)'
          : '1px solid var(--border-subtle)',
        background: props.isActive
          ? 'var(--surface-2)'
          : 'transparent',
        color: props.isActive ? 'var(--text-primary)' : 'var(--text-muted)',
        cursor: 'pointer',
        'flex-shrink': '0',
        'max-width': '180px',
        'min-width': '80px',
        transition: 'all 150ms ease',
        'box-shadow': props.isActive ? '0 0 0 1px var(--accent)' : 'none',
      }}
      onMouseEnter={(e) => {
        if (!props.isActive) {
          e.currentTarget.style.background = 'var(--surface-1)';
          e.currentTarget.style.borderColor = 'var(--border-default, var(--border-subtle))';
        }
      }}
      onMouseLeave={(e) => {
        if (!props.isActive) {
          e.currentTarget.style.background = 'transparent';
          e.currentTarget.style.borderColor = 'var(--border-subtle)';
        }
      }}
    >
      <Show when={props.tab.isLoading} fallback={<GlobeIcon />}>
        <Spinner />
      </Show>

      <span
        style={{
          flex: '1',
          overflow: 'hidden',
          'text-overflow': 'ellipsis',
          'white-space': 'nowrap',
          'font-size': '12px',
          'font-weight': props.isActive ? '600' : '400',
        }}
      >
        {props.tab.title}
      </span>

      {/* Close tab button */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          browserStore.closeTab(props.tab.id);
        }}
        aria-label={`Close ${props.tab.title}`}
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          width: '16px',
          height: '16px',
          'border-radius': '3px',
          border: 'none',
          background: 'transparent',
          color: 'var(--text-ghost)',
          cursor: 'pointer',
          'flex-shrink': '0',
          padding: '0',
          transition: 'all 100ms ease',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = 'rgba(255,255,255,0.15)';
          e.currentTarget.style.color = 'var(--text-primary)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = 'transparent';
          e.currentTarget.style.color = 'var(--text-ghost)';
        }}
      >
        <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
};

// ── Main BrowserChrome component ──────────────────────────────────────────────

export const BrowserChrome: Component = () => {
  let urlInputRef: HTMLInputElement | undefined;
  const [urlDraft, setUrlDraft] = createSignal('');
  const [urlFocused, setUrlFocused] = createSignal(false);

  // Sync URL bar with active tab when not focused
  const displayUrl = () => {
    if (urlFocused()) return urlDraft();
    const tab = browserStore.activeTab;
    if (!tab) return '';
    return tab.history[tab.current] ?? '';
  };

  const handleUrlKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      browserStore.navigate(urlDraft());
      (e.target as HTMLInputElement).blur();
    }
    if (e.key === 'Escape') {
      (e.target as HTMLInputElement).blur();
    }
  };

  const handleUrlFocus = (e: FocusEvent) => {
    setUrlFocused(true);
    const tab = browserStore.activeTab;
    if (tab) {
      setUrlDraft(tab.history[tab.current] ?? '');
    }
    setTimeout(() => (e.target as HTMLInputElement).select(), 0);
  };

  const handleUrlBlur = () => {
    setUrlFocused(false);
    setUrlDraft('');
  };

  // Global keyboard shortcuts
  onMount(() => {
    const isMac = navigator.platform.toUpperCase().includes('MAC');

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod) return;

      switch (e.key.toLowerCase()) {
        case 't':
          e.preventDefault();
          browserStore.openHomepage();
          break;
        case 'w':
          e.preventDefault();
          if (browserStore.activeTabId) {
            browserStore.closeTab(browserStore.activeTabId);
          }
          break;
        case 'l':
          e.preventDefault();
          urlInputRef?.focus();
          break;
        case 'r':
          e.preventDefault();
          browserStore.reload();
          break;
        case '[':
          e.preventDefault();
          browserStore.back();
          break;
        case ']':
          e.preventDefault();
          browserStore.forward();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    onCleanup(() => window.removeEventListener('keydown', onKeyDown));
  });

  const canBack = () => {
    const tab = browserStore.activeTab;
    return tab ? tab.current > 0 : false;
  };

  const canForward = () => {
    const tab = browserStore.activeTab;
    return tab ? tab.current < tab.history.length - 1 : false;
  };

  const hasActiveTab = () => browserStore.activeTab !== null;

  const navBtnStyle = (enabled: boolean) => ({
    display: 'flex',
    'align-items': 'center',
    'justify-content': 'center',
    width: '28px',
    height: '28px',
    'border-radius': '6px',
    border: '1px solid transparent',
    background: 'transparent',
    color: enabled ? 'var(--text-secondary)' : 'var(--text-ghost)',
    cursor: enabled ? 'pointer' : 'default',
    'flex-shrink': '0',
    transition: 'all 100ms ease',
    opacity: enabled ? '1' : '0.35',
    padding: '0',
  });

  return (
    <div
      style={{
        display: 'flex',
        'flex-direction': 'column',
        'flex-shrink': '0',
        background: 'var(--bg)',
        'border-bottom': '1px solid var(--border-subtle)',
        'user-select': 'none',
      }}
    >
      {/* ── Row 1: tabs + new tab + hide (88px total / 44px this row) ── */}
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '4px',
          padding: '0 10px',
          height: '44px',
          'overflow-x': 'auto',
          'scrollbar-width': 'none',
          'border-bottom': '1px solid var(--border-subtle)',
          background: 'var(--surface-1)',
        }}
      >
        <For each={browserStore.tabs}>
          {(tab) => (
            <TabPill tab={tab} isActive={tab.id === browserStore.activeTabId} />
          )}
        </For>

        {/* New tab button */}
        <button
          onClick={() => browserStore.openHomepage()}
          title="New tab (Cmd+T)"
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
            padding: '0',
            transition: 'all 100ms ease',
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
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>

        {/* Spacer */}
        <div style={{ flex: '1' }} />

        {/* Back to canvas / hide button */}
        <button
          onClick={() => browserStore.hide()}
          title="Back to canvas"
          aria-label="Back to canvas"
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
            padding: '0',
            transition: 'all 100ms ease',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'rgba(239,68,68,0.12)';
            e.currentTarget.style.color = '#ef4444';
            e.currentTarget.style.borderColor = 'rgba(239,68,68,0.3)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.color = 'var(--text-secondary)';
            e.currentTarget.style.borderColor = 'var(--border-subtle)';
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* ── Row 2: nav buttons + URL bar + devtools (44px) ── */}
      <div
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '4px',
          padding: '0 10px',
          height: '44px',
          background: 'var(--bg)',
        }}
      >
        {/* Back */}
        <button
          onClick={() => browserStore.back()}
          disabled={!canBack()}
          title="Back (Cmd+[)"
          aria-label="Back"
          style={navBtnStyle(canBack())}
          onMouseEnter={(e) => {
            if (canBack()) e.currentTarget.style.background = 'var(--surface-1)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        {/* Forward */}
        <button
          onClick={() => browserStore.forward()}
          disabled={!canForward()}
          title="Forward (Cmd+])"
          aria-label="Forward"
          style={navBtnStyle(canForward())}
          onMouseEnter={(e) => {
            if (canForward()) e.currentTarget.style.background = 'var(--surface-1)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>

        {/* Reload */}
        <button
          onClick={() => browserStore.reload()}
          disabled={!hasActiveTab()}
          title="Reload (Cmd+R)"
          aria-label="Reload"
          style={navBtnStyle(hasActiveTab())}
          onMouseEnter={(e) => {
            if (hasActiveTab()) e.currentTarget.style.background = 'var(--surface-1)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
        </button>

        {/* URL bar */}
        <div
          style={{
            flex: '1',
            'min-width': '0',
            position: 'relative',
            display: 'flex',
            'align-items': 'center',
          }}
        >
          <input
            ref={urlInputRef}
            type="text"
            spellcheck={false}
            value={displayUrl()}
            onInput={(e) => setUrlDraft(e.currentTarget.value)}
            onFocus={handleUrlFocus}
            onBlur={handleUrlBlur}
            onKeyDown={handleUrlKeyDown}
            placeholder="Search or enter URL"
            style={{
              width: '100%',
              height: '30px',
              padding: '0 10px',
              'border-radius': '8px',
              border: urlFocused()
                ? '1px solid var(--accent)'
                : '1px solid var(--border-subtle)',
              background: 'var(--surface-1)',
              color: 'var(--text-primary)',
              'font-size': '13px',
              outline: 'none',
              'box-shadow': urlFocused() ? '0 0 0 2px var(--accent-dim, rgba(249,115,22,0.2))' : 'none',
              transition: 'border-color 150ms, box-shadow 150ms',
            }}
          />
        </div>

        {/* DevTools toggle */}
        <button
          onClick={() => browserStore.toggleDevtools()}
          disabled={!hasActiveTab()}
          title="Toggle DevTools"
          aria-label="Toggle DevTools"
          style={navBtnStyle(hasActiveTab())}
          onMouseEnter={(e) => {
            if (hasActiveTab()) e.currentTarget.style.background = 'var(--surface-1)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
          </svg>
        </button>
      </div>

      {/* Spin keyframe — injected once */}
      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
};
