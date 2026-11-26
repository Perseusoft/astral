/**
 * Settings, General, History (#132): the "Save history" switch and "Clear
 * history" with an inline confirmation (no window.confirm). The history is a
 * local database; this card never reads it back, it only switches it and clears it.
 */
import { type Component, Show, createSignal, onMount } from 'solid-js';
import { Button, Switch } from '@astral/astral-ui';
import { historyClear, historyEnabledGet, historyEnabledSet } from '../../lib/commands';
import { t } from '../../i18n';
import { SettingsGroup, SettingsRow } from './SettingsLayout';

type ClearState = 'idle' | 'confirm' | 'busy' | 'done' | 'error';

const HistoryCard: Component = () => {
  const [enabled, setEnabled] = createSignal(true);
  const [clear, setClear] = createSignal<ClearState>('idle');

  onMount(() => {
    historyEnabledGet().then(setEnabled).catch(() => {});
  });

  function toggle(next: boolean) {
    const before = enabled();
    setEnabled(next);
    historyEnabledSet(next).catch(() => setEnabled(before));
  }

  async function doClear() {
    setClear('busy');
    try {
      await historyClear();
      setClear('done');
    } catch {
      setClear('error');
    }
  }

  return (
    <SettingsGroup label={t('settings.history.group')}>
      <SettingsRow
        labelId="history-enabled-label"
        label={t('settings.history.enabled')}
        description={t('settings.history.enabled.hint')}
      >
        <Switch
          data-history-enabled
          checked={enabled()}
          onChange={toggle}
          aria-labelledby="history-enabled-label"
        />
      </SettingsRow>
      <SettingsRow label={t('settings.history.clear')} description={t('settings.history.clear.hint')}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: 'var(--space-2, 8px)' }}>
          <Show
            when={clear() === 'confirm' || clear() === 'busy'}
            fallback={
              <>
                <Show when={clear() === 'done'}>
                  <span data-history-cleared role="status" style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>
                    {t('settings.history.cleared')}
                  </span>
                </Show>
                <Show when={clear() === 'error'}>
                  <span data-history-error role="alert" style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>
                    {t('settings.history.error')}
                  </span>
                </Show>
                <Button variant="secondary" size="sm" data-history-clear onClick={() => setClear('confirm')}>
                  {t('settings.history.clear.action')}
                </Button>
              </>
            }
          >
            <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-primary)' }}>{t('settings.history.clear.confirm')}</span>
            <Button variant="secondary" size="sm" data-history-clear-cancel disabled={clear() === 'busy'} onClick={() => setClear('idle')}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="sm" data-history-clear-confirm disabled={clear() === 'busy'} onClick={() => void doClear()}>
              {t('settings.history.clear.yes')}
            </Button>
          </Show>
        </div>
      </SettingsRow>
    </SettingsGroup>
  );
};

export default HistoryCard;
