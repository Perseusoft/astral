import { type Component, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { t } from '../../i18n';
import { defaultBrowserStatus, makeDefaultBrowser, refreshDefaultBrowserStatus } from '../../store/default-browser';
import { isTauri } from '../../lib/platform';

/**
 * "Is Astral my default browser?" (#83). The OS owns the answer, so the row asks
 * Rust and shows what it said: yes, no, or "cannot tell" (`isDefault: null`).
 * On Windows the button opens Windows Settings, because Windows does not let an
 * app choose for the user; macOS shows its own confirmation, so the status is
 * read again when the user comes back to Astral.
 */
const DefaultBrowserRow: Component = () => {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  onMount(() => {
    void refreshDefaultBrowserStatus();
    const onFocus = () => void refreshDefaultBrowserStatus();
    window.addEventListener('focus', onFocus);
    onCleanup(() => window.removeEventListener('focus', onFocus));
  });

  const status = defaultBrowserStatus;
  const line = () => {
    const s = status();
    if (!s || s.isDefault === null) return t('settings.default_browser.unknown');
    return s.isDefault ? t('settings.default_browser.yes') : t('settings.default_browser.no');
  };
  const isWindows = () => status()?.platform === 'windows';
  const label = () => (isWindows() ? t('settings.default_browser.open_settings') : t('settings.default_browser.make'));
  // Off Windows, `canSetDirectly: false` means the system call is missing
  // (macOS before 12, Linux without `xdg-settings`): say so, no button.
  const manual = () => {
    const s = status();
    return !!s && !s.canSetDirectly && s.platform !== 'windows' && s.isDefault !== true;
  };
  const showButton = () => status()?.isDefault !== true && !manual();

  const onClick = async () => {
    setBusy(true);
    setError(null);
    try {
      await makeDefaultBrowser();
    } catch (e) {
      // Rust's wording is English and technical; the row says it in the user's language.
      console.warn('[default-browser] could not set:', e);
      setError(t('settings.default_browser.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={isTauri()}>
      <div
        data-testid="default-browser-row"
        style={{
          background: 'var(--surface-1)',
          border: '1px solid var(--border-subtle)',
          'border-radius': '12px',
          padding: '14px 16px',
          display: 'flex',
          'align-items': 'center',
          gap: '12px',
        }}
      >
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.default_browser')}
          </div>
          <div data-testid="default-browser-status" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.4' }}>
            {line()}
          </div>
          <Show when={manual()}>
            <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'margin-top': '4px' }}>
              {t('settings.default_browser.manual')}
            </div>
          </Show>
          <Show when={error()}>
            <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: 'var(--danger, #e5484d)', 'margin-top': '4px' }}>
              {error()}
            </div>
          </Show>
        </div>
        <Show when={showButton()}>
          <button
            type="button"
            disabled={busy()}
            onClick={onClick}
            style={{
              padding: '7px 14px',
              'border-radius': '8px',
              border: '1px solid var(--border-subtle)',
              background: 'transparent',
              color: 'var(--text-secondary)',
              cursor: busy() ? 'default' : 'pointer',
              'font-size': 'var(--font-caption)',
              'font-weight': 'var(--font-weight-bold)',
              'font-family': 'inherit',
              'white-space': 'nowrap',
            }}
          >
            {label()}
          </button>
        </Show>
      </div>
    </Show>
  );
};

export default DefaultBrowserRow;
