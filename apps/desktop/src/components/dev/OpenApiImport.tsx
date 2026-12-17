/**
 * Import a whole OpenAPI / Swagger document into a Requests project (#210): the preview (title,
 * base URL and where it came from, the operations by folder with a checkbox each, the variables to
 * define, the notes), the Import button and what it wrote. State lives in `store/requests-openapi`.
 */

import { type Component, For, Show, createEffect, createMemo, on } from 'solid-js';

import { t } from '../../i18n';
import type { OpenApiOperation } from '../../lib/commands';
import { requestsProjectRoot, requestsProjectsList, selectRequestsProject } from '../../store/requests';
import {
  closeOpenApiImport,
  openApiError,
  openApiImporting,
  openApiLoading,
  openApiPreviewOut,
  openApiResult,
  openApiResultProject,
  openApiSelected,
  openApiSession,
  refreshOpenApiPreview,
  runOpenApiImport,
  selectAllOpenApi,
  toggleOpenApiOperation,
} from '../../store/requests-openapi';
import { buttonStyle, chipStyle, inputStyle, primaryButtonStyle, sectionLabelStyle } from './requests-ui';

const groupOps = (ops: readonly OpenApiOperation[]): Array<{ folder: string; items: OpenApiOperation[] }> => {
  const map = new Map<string, OpenApiOperation[]>();
  for (const o of ops) (map.get(o.folder ?? '') ?? map.set(o.folder ?? '', []).get(o.folder ?? '')!).push(o);
  return [...map.entries()].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b))).map(([folder, items]) => ({ folder, items }));
};

export const OpenApiImport: Component = () => {
  // Which operations already exist depends on the project.
  createEffect(on(requestsProjectRoot, () => void refreshOpenApiPreview(), { defer: true }));

  const groups = createMemo(() => groupOps(openApiPreviewOut()?.operations ?? []));
  const existing = createMemo(() => new Set(openApiPreviewOut()?.existing ?? []));
  const chosen = () => openApiSelected().length;
  const hasProject = () => requestsProjectRoot() !== null;
  const small = { 'font-size': 'var(--font-small)' } as const;
  const caption = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' } as const;

  return (
    <Show when={openApiSession()}>
      <section
        data-openapi-import
        aria-label={t('openapi.title')}
        style={{ 'border-bottom': '1px solid var(--border)', padding: 'var(--space-2) var(--space-3)', display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)', 'max-height': '60%', 'overflow-y': 'auto', 'flex-shrink': '0' }}
      >
        <div style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center' }}>
          <span style={{ ...sectionLabelStyle, flex: '1' }}>{t('openapi.title')}</span>
          <button type="button" data-openapi-close onClick={() => closeOpenApiImport()} style={buttonStyle}>{t('common.close')}</button>
        </div>

        <Show when={openApiLoading()}>
          <div data-openapi-loading style={{ ...small, color: 'var(--text-muted)' }}>{t('openapi.loading')}</div>
        </Show>
        <Show when={openApiError()}>
          <div role="alert" data-openapi-error style={{ ...small, color: 'var(--red)', 'white-space': 'pre-wrap' }}>{t('openapi.error', { error: openApiError() ?? '' })}</div>
        </Show>

        <Show when={openApiPreviewOut()}>
          {(p) => (
            <>
              <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px 8px', 'align-items': 'baseline', ...small }}>
                <strong data-openapi-name>{p().title}</strong>
                <span style={chipStyle}>{p().version}</span>
                <span style={chipStyle}>{p().spec}</span>
              </div>
              <div data-openapi-base style={small}>
                <Show when={p().baseUrl.source !== 'none'} fallback={<span style={{ color: 'var(--amber)' }}>{t('openapi.base_none')}</span>}>
                  <span style={{ color: 'var(--text-secondary)' }}>{t('openapi.base')} </span>
                  <span class="mono">{p().baseUrl.value}</span>
                  <span style={caption}> ({t(`openapi.base_${p().baseUrl.source}`)})</span>
                </Show>
              </div>
              <Show when={p().truncated}>
                <div data-openapi-truncated style={{ ...small, color: 'var(--amber)' }}>{t('openapi.truncated', { shown: String(p().operations.length), total: String(p().totalOperations) })}</div>
              </Show>

              <Show when={!openApiResult()}>
                <div style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                  <label style={{ display: 'flex', gap: '4px', 'align-items': 'center', ...small }}>
                    <input
                      type="checkbox"
                      data-openapi-all
                      checked={chosen() === p().operations.length && chosen() > 0}
                      onChange={(e) => selectAllOpenApi(e.currentTarget.checked)}
                    />
                    {t('openapi.selected', { n: String(chosen()), total: String(p().operations.length) })}
                  </label>
                </div>
                <div data-openapi-operations style={{ display: 'flex', 'flex-direction': 'column', 'max-height': '260px', 'overflow-y': 'auto' }}>
                  <For each={groups()}>
                    {(g) => (
                      <div role="group" data-openapi-folder={g.folder}>
                        <Show when={g.folder !== ''}><div style={{ ...sectionLabelStyle, padding: '6px 0 2px' }}>{g.folder}</div></Show>
                        <For each={g.items}>
                          {(o) => (
                            <label data-openapi-op={o.id} style={{ display: 'flex', gap: '6px', 'align-items': 'center', padding: '2px 0', ...small }}>
                              <input type="checkbox" checked={openApiSelected().includes(o.id)} onChange={() => toggleOpenApiOperation(o.id)} />
                              <span class="mono" style={{ 'min-width': '48px', 'font-size': 'var(--font-caption)', 'font-weight': '700', color: 'var(--text-secondary)' }}>{o.method}</span>
                              <span class="mono" style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }} title={o.summary || o.path}>{o.path}</span>
                              <Show when={o.deprecated}><span data-openapi-deprecated style={{ ...chipStyle, color: 'var(--amber)' }}>{t('openapi.deprecated')}</span></Show>
                              <Show when={existing().has(o.id)}><span data-openapi-existing style={chipStyle}>{t('openapi.will_update')}</span></Show>
                            </label>
                          )}
                        </For>
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={p().variables.length > 0}>
                <div data-openapi-vars style={small}>
                  <div style={{ color: 'var(--text-secondary)' }}>{t('openapi.variables')}</div>
                  <For each={p().variables}>{(v) => <div><span class="mono" style={{ 'font-weight': '600' }}>{v.name}</span> <span style={{ color: 'var(--text-muted)' }}>{v.hint}</span></div>}</For>
                </div>
              </Show>
              <For each={p().notes ?? []}>{(n) => <div data-openapi-note style={caption}>{n}</div>}</For>

              <Show when={!openApiResult()}>
                <div style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                  <Show when={requestsProjectsList().length > 0}>
                    <select
                      data-openapi-project
                      aria-label={t('requests.project')}
                      value={requestsProjectRoot() ?? ''}
                      onChange={(e) => void selectRequestsProject(e.currentTarget.value)}
                      style={inputStyle}
                    >
                      <For each={requestsProjectsList()}>{(pr) => <option value={pr.root} selected={pr.root === requestsProjectRoot()}>{pr.name}</option>}</For>
                    </select>
                  </Show>
                  <button
                    type="button"
                    data-openapi-run
                    disabled={!hasProject() || chosen() === 0 || openApiImporting()}
                    onClick={() => void runOpenApiImport()}
                    style={primaryButtonStyle}
                  >
                    {openApiImporting() ? t('openapi.importing') : t('openapi.import', { n: String(chosen()) })}
                  </button>
                </div>
                <Show when={!hasProject()}>
                  <div data-openapi-no-project style={{ ...small, color: 'var(--amber)' }}>{t('openapi.no_project')} {t('requests.no_projects_hint')}</div>
                </Show>
              </Show>
            </>
          )}
        </Show>

        <Show when={openApiResult()}>
          {(r) => (
            <div data-openapi-result role="status" style={{ background: 'var(--accent-bg)', 'border-left': '3px solid var(--accent)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', ...small, display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
              <div data-openapi-done style={{ 'font-weight': '600' }}>
                {t('openapi.done', {
                  n: String(r().created.length + r().updated.length),
                  project: openApiResultProject(),
                  detail: [
                    r().created.length > 0 || r().updated.length === 0 ? t('openapi.done_new', { n: String(r().created.length) }) : '',
                    r().updated.length > 0 ? t('openapi.done_updated', { n: String(r().updated.length) }) : '',
                  ].filter(Boolean).join(', '),
                })}
              </div>
              <Show when={r().failed.length > 0}>
                <div>{t('openapi.result', { created: String(r().created.length), updated: String(r().updated.length), failed: String(r().failed.length) })}</div>
              </Show>
              <For each={r().failed}>{(f) => <div data-openapi-failed={f.id} style={{ color: 'var(--red)' }}><span class="mono">{f.id}</span>: {f.error}</div>}</For>
            </div>
          )}
        </Show>
      </section>
    </Show>
  );
};

export default OpenApiImport;
