/**
 * Settings → Developer → Upload folders (issue #151): the folders, besides the
 * MCP client's project root, that an agent's `upload` may read files from.
 *
 * Rust owns the list and validates every path (the home folder, the filesystem
 * root, Astral's data folder, relative or missing paths are refused with a
 * reason); this card shows that reason inline. Nothing here is a security
 * boundary. Hidden files are never uploaded, so a fixed note says so.
 */
import { type Component, For, Show, createSignal, onMount } from 'solid-js';
import { Switch } from '@astral/astral-ui';

import { t } from '../../i18n';
import { type UploadFolder, pickFolder, uploadFoldersAdd, uploadFoldersList, uploadFoldersRemove } from '../../lib/commands';
import { SettingsGroup, SettingsRow } from './SettingsLayout';

const HINT = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' } as const;

const BTN = {
  padding: '5px 10px',
  'border-radius': '7px',
  border: '1px solid var(--border-default)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': 'var(--font-caption)',
  'font-weight': 'var(--font-weight-semibold)',
  'font-family': 'inherit',
  'white-space': 'nowrap',
} as const;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const UploadFoldersCard: Component = () => {
  const [folders, setFolders] = createSignal<UploadFolder[] | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  async function refresh() {
    try {
      setFolders(await uploadFoldersList());
    } catch (err) {
      setFolders((current) => current ?? []);
      setError(t('uploadfolders.list_failed', { error: message(err) }));
    }
  }

  async function run(key: string, work: () => Promise<void>) {
    if (busy()) return;
    setBusy(true);
    try {
      await work();
      setError(null);
      await refresh();
    } catch (err) {
      setError(t(key, { error: message(err) }));
    } finally {
      setBusy(false);
    }
  }

  async function choose() {
    if (busy()) return;
    let picked: string | null;
    try {
      picked = await pickFolder(t('uploadfolders.pick_title'));
    } catch (err) {
      setError(t('uploadfolders.pick_failed', { error: message(err) }));
      return;
    }
    if (picked) await run('uploadfolders.add_failed', () => uploadFoldersAdd(picked, false));
  }

  onMount(() => void refresh());

  return (
    <SettingsGroup data-upload-folders-card label={t('uploadfolders.title')}>
      <SettingsRow
        label={<span id="upload-folders-title">{t('uploadfolders.title')}</span>}
        description={t('uploadfolders.desc')}
      />
      <div data-settings-row style={{ display: 'flex', 'flex-direction': 'column', gap: '12px', padding: '12px 16px', 'box-sizing': 'border-box' }}>
        <div data-upload-folders-note style={HINT}>{t('uploadfolders.hidden_note')}</div>

        <Show when={error()}>
          {(text) => (
            <div role="alert" data-upload-folders-error style={{ 'font-size': 'var(--font-caption)', color: 'var(--danger)' }}>
              {text()}
            </div>
          )}
        </Show>

        <Show when={folders()} fallback={<div style={HINT}>{t('common.loading')}</div>}>
          {(list) => (
            <Show when={list().length > 0} fallback={<div data-upload-folders-empty style={HINT}>{t('uploadfolders.empty')}</div>}>
              <ul aria-labelledby="upload-folders-title" style={{ 'list-style': 'none', margin: '0', padding: '0' }}>
                <For each={list()}>
                  {(folder) => (
                    <li
                      data-upload-folder={folder.path}
                      data-exists={folder.exists ? 'true' : 'false'}
                      style={{ 'border-top': '1px solid var(--border-subtle)', padding: '8px 0', display: 'flex', 'flex-direction': 'column', gap: '6px' }}
                    >
                      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
                        <code
                          class="mono"
                          title={folder.path}
                          style={{ flex: '1', 'min-width': '0', 'font-size': '11px', color: 'var(--text-secondary)', 'overflow-wrap': 'anywhere' }}
                        >
                          {folder.path}
                        </code>
                        <Show when={!folder.exists}>
                          <span
                            data-upload-folder-missing
                            style={{
                              'font-size': '10px',
                              'font-weight': '600',
                              'text-transform': 'uppercase',
                              color: 'var(--warning)',
                              border: '1px solid color-mix(in srgb, var(--warning) 40%, transparent)',
                              padding: '1px 6px',
                              'border-radius': '999px',
                              'white-space': 'nowrap',
                            }}
                          >
                            {t('uploadfolders.missing')}
                          </span>
                        </Show>
                        <button
                          type="button"
                          data-upload-folder-remove
                          disabled={busy()}
                          style={BTN}
                          aria-label={t('uploadfolders.remove_named', { path: folder.path })}
                          onClick={() => void run('uploadfolders.remove_failed', () => uploadFoldersRemove(folder.path))}
                        >
                          {t('uploadfolders.remove')}
                        </button>
                      </div>
                      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                        <Switch
                          checked={folder.allowIgnored}
                          disabled={busy()}
                          aria-label={t('uploadfolders.allow_ignored_named', { path: folder.path })}
                          title={t('uploadfolders.allow_ignored')}
                          data-upload-folder-ignored
                          onChange={() =>
                            void run('uploadfolders.update_failed', () => uploadFoldersAdd(folder.path, !folder.allowIgnored))
                          }
                        />
                        <span style={{ ...HINT, color: 'var(--text-secondary)' }}>{t('uploadfolders.allow_ignored')}</span>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          )}
        </Show>

        <div>
          <button
            type="button"
            data-upload-folders-pick
            onClick={() => void choose()}
            disabled={busy()}
            style={{ ...BTN, color: 'var(--text-primary)', background: 'var(--surface-2)', opacity: busy() ? '0.5' : '1' }}
          >
            {t('uploadfolders.pick')}
          </button>
        </div>
      </div>
    </SettingsGroup>
  );
};

export default UploadFoldersCard;
