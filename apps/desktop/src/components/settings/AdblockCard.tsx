/**
 * Settings, General, Content blocking (#19): the global ad and tracker switch, the
 * filter lists with their size and age, and "Update lists now". Rust owns the
 * lists and the setting (`src-tauri/src/adblock/`); this card mirrors them. Site
 * exceptions are not listed: the contract has no way to enumerate them yet.
 */
import { type Component, For, Show, createSignal, onMount } from 'solid-js';
import { Button, Switch } from '@astral/astral-ui';
import { t } from '../../i18n';
import { adblockRefreshLists, adblockSetEnabled, type AdblockList } from '../../lib/adblock';
import { relativeTime } from '../../lib/error-inbox';
import { adblockState, setAdblockStatus, startAdblockStatus } from '../../store/adblock';
import { SettingsGroup, SettingsRow } from './SettingsLayout';

const AdblockCard: Component = () => {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const supported = () => adblockState()?.supported ?? true;
  const ready = () => adblockState() !== null;

  onMount(startAdblockStatus);

  async function toggle(next: boolean) {
    setError(null);
    try {
      setAdblockStatus(await adblockSetEnabled(next));
    } catch (e) {
      setError(String(e));
    }
  }

  async function update() {
    setBusy(true);
    setError(null);
    try {
      setAdblockStatus(await adblockRefreshLists());
    } catch (e) {
      setError(t('adblock.settings.update_failed', { error: String(e) }));
    } finally {
      setBusy(false);
    }
  }

  const listLine = (l: AdblockList) => {
    const parts = [t(`adblock.settings.state.${l.state}`)];
    if (l.state !== 'unsupported') {
      parts.push(l.updatedAt === null ? t('adblock.settings.never_updated') : t('adblock.settings.updated', { when: relativeTime(l.updatedAt) }));
      if (l.ruleCount > 0) parts.push(t('adblock.settings.rules', { n: l.ruleCount.toLocaleString() }));
    }
    return parts.join(' · ');
  };

  return (
    <div data-adblock-card>
      <SettingsGroup label={t('adblock.settings.group')}>
        <SettingsRow
          labelId="adblock-enabled-label"
          label={t('adblock.settings.enabled')}
          description={supported() ? t('adblock.settings.enabled.hint') : t('adblock.settings.unsupported')}
        >
          <Switch
            data-adblock-enabled
            checked={adblockState()?.enabled ?? false}
            disabled={!supported() || !ready()}
            onChange={(next) => void toggle(next)}
            aria-labelledby="adblock-enabled-label"
          />
        </SettingsRow>
        <SettingsRow label={t('adblock.settings.lists')} description={t('adblock.settings.lists.hint')} stacked>
          <div style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2, 8px)', width: '100%' }}>
            <For each={adblockState()?.lists ?? []}>
              {(l) => (
                <div data-adblock-list={l.id} style={{ display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
                  <span style={{ 'font-size': 'var(--font-small)', color: 'var(--text-primary)' }}>{l.name}</span>
                  <span style={{ 'font-size': 'var(--font-caption)', color: l.state === 'failed' ? 'var(--red, #ef4444)' : 'var(--text-muted)' }}>{listLine(l)}</span>
                </div>
              )}
            </For>
            <div style={{ display: 'flex', 'align-items': 'center', gap: 'var(--space-2, 8px)' }}>
              <Button data-adblock-update disabled={!supported() || !ready() || busy()} onClick={() => void update()}>
                {busy() ? t('adblock.settings.updating') : t('adblock.settings.update')}
              </Button>
              <Show when={busy()}>
                <span role="status" data-adblock-progress style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
                  {t('adblock.settings.updating')}
                </span>
              </Show>
            </div>
            <Show when={error() ?? adblockState()?.error}>
              <div role="alert" data-adblock-error style={{ 'font-size': 'var(--font-caption)', color: 'var(--red, #ef4444)' }}>
                {error() ?? adblockState()?.error}
              </div>
            </Show>
          </div>
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
};

export default AdblockCard;
