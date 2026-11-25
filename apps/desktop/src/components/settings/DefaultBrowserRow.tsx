import { type Component, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { t } from '../../i18n';
import { defaultBrowserStatus, makeDefaultBrowser, refreshDefaultBrowserStatus } from '../../store/default-browser';
import { isTauri } from '../../lib/platform';
import { Button } from '@astral/astral-ui';
import { SettingsCallout, SettingsRow } from './SettingsLayout';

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
      <SettingsRow
        data-testid="default-browser-row"
        label={t('settings.default_browser')}
        description={<span data-testid="default-browser-status">{line()}</span>}
      >
        <Show when={showButton()}>
          <Button variant="secondary" size="sm" disabled={busy()} onClick={onClick}>
            {label()}
          </Button>
        </Show>
      </SettingsRow>
      <Show when={manual()}>
        <SettingsCallout variant="info">{t('settings.default_browser.manual')}</SettingsCallout>
      </Show>
      <Show when={error()}>
        <SettingsCallout variant="danger">{error()}</SettingsCallout>
      </Show>
    </Show>
  );
};

export default DefaultBrowserRow;
