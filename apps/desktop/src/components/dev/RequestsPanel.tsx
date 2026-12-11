/**
 * The Requests panel (#173): saved API requests of the projects added in Astral. List, edit,
 * import (curl / JSON / HAR), send with repeat, assertions, history and evidence export.
 *
 * A developer feature: the sidebar row and the floating panel exist only while Developer mode is
 * on. Rust owns files, variables, sending and history; native confirmations (a write on a
 * protected env, an undeclared local port) are drawn by Rust, so this panel only awaits. Secret
 * values are write-only here: typed into a password field, sent once, cleared.
 */

import { type Component, For, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { RequestPanelRect, RequestVarInfo } from '../../lib/commands';
import { FolderPlusIcon, SaveIcon, SendIcon, SidebarIcon } from '../../lib/icons';
import { diffRuns, formatMs, statusFamily, STATUS_COLOR } from '../../lib/requests';
import {
  currentEnvInfo,
  currentProject,
  loadRequestsProjects,
  loadRequestsRecents,
  newRequest,
  openRecent,
  openRequest,
  openRun,
  requestsBriefs,
  requestsDemo,
  requestsDraft,
  requestsEnv,
  requestsError,
  requestsHistoryList,
  requestsImportError,
  requestsImported,
  requestsProjectRoot,
  requestsProjectsList,
  requestsRecentList,
  requestsResult,
  requestsVarError,
  selectRequestsProject,
  saveDraft,
  sendRequest,
  setRequestsDemo,
  setRequestsEnv,
  setSecretVar,
} from '../../store/requests';
import {
  loadCollections,
  refreshCollection,
  requestCollectionId,
  requestCollections,
  requestsView,
  setRequestsView,
} from '../../store/requests-collections';
import { requestsPanelNarrow, setRequestsPanelWidth } from '../../store/requests-layout';
import { importOpenApiUrl, importPastedText } from '../../store/requests-openapi';
import { IconButton, RQ_CSS } from './IconButton';
import OpenApiImport from './OpenApiImport';
import { RequestCollectionsList, RequestCollectionView } from './RequestCollections';
import RequestEditor from './RequestEditor';
import RequestResponse from './RequestResponse';
import { RequestsTree } from './RequestsTree';
import { buttonStyle, chipStyle, fitButtonStyle, inputStyle, monoInputStyle, sectionLabelStyle } from './requests-ui';

/** One variable row: set / unset, and "Set secret…" for a keychain, env or local one. */
const VarRow: Component<{ info: RequestVarInfo; env?: string }> = (props) => {
  const [editing, setEditing] = createSignal(false);
  const [value, setValue] = createSignal('');
  const secret = () => props.info.source !== 'plain';
  const submit = async () => {
    const v = value();
    // Cleared first: the value is never kept past the call, whatever the outcome.
    setValue('');
    if (v === '') return;
    if (await setSecretVar(props.info.name, v, props.env)) setEditing(false);
  };
  return (
    <div data-requests-var-row={props.info.name} style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
      <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
        <span class="mono" style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'font-size': 'var(--font-small)' }}>{props.info.name}</span>
        <span style={chipStyle}>{props.info.source}</span>
        <Show when={secret()}>
          <span data-requests-var-state={props.info.set ? 'set' : 'unset'} style={{ ...chipStyle, color: props.info.set ? 'var(--green)' : 'var(--amber)' }}>{props.info.set ? t('requests.var_set') : t('requests.var_unset')}</span>
          <button type="button" data-requests-var-edit onClick={() => setEditing(!editing())} style={buttonStyle}>{t('requests.set_secret')}</button>
        </Show>
      </div>
      <Show when={editing()}>
        <form
          style={{ display: 'flex', gap: '4px' }}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input
            data-requests-secret-input
            type="password"
            autocomplete="off"
            aria-label={t('requests.secret_value', { name: props.info.name })}
            placeholder={t('requests.secret_placeholder')}
            value={value()}
            onInput={(e) => setValue(e.currentTarget.value)}
            style={{ ...monoInputStyle, flex: '1' }}
          />
          <button type="submit" data-requests-secret-store style={buttonStyle}>{t('requests.secret_store')}</button>
        </form>
      </Show>
    </div>
  );
};

export const RequestsPanel: Component = () => {
  let root!: HTMLDivElement;
  const [needle, setNeedle] = createSignal('');
  const [pasting, setPasting] = createSignal(false);
  const [pasted, setPasted] = createSignal('');
  const [openApiUrl, setOpenApiUrl] = createSignal('');
  const [urlError, setUrlError] = createSignal(false);

  /** The list column as an overlay drawer, only while the panel is narrow. */
  const [drawer, setDrawer] = createSignal(false);
  const narrow = requestsPanelNarrow;
  createEffect(() => {
    if (!narrow()) setDrawer(false);
  });

  onMount(() => {
    // The panel's own width decides the layout, not the window's: panels are smaller than the window.
    setRequestsPanelWidth(Math.round(root.getBoundingClientRect().width));
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect.width ?? root.getBoundingClientRect().width;
        setRequestsPanelWidth(Math.round(w));
      });
      observer.observe(root);
      onCleanup(() => observer.disconnect());
    }
    onCleanup(() => setRequestsPanelWidth(0));
    void loadRequestsProjects();
    void loadRequestsRecents();
    // The page keeps calling while the panel is open.
    const timer = setInterval(() => void loadRequestsRecents(), 4000);
    onCleanup(() => clearInterval(timer));
    // An agent or an editor may have rewritten the open collection while the window was in the background.
    const onFocus = () => void refreshCollection();
    window.addEventListener('focus', onFocus);
    onCleanup(() => window.removeEventListener('focus', onFocus));
  });

  const [newFolder, setNewFolder] = createSignal(false);

  // Collections live in the project: reload them when it changes, and re-read the open one when the list
  // reloads (a folder rename or a move rewrites the ids its items point to).
  createEffect(on(requestsProjectRoot, () => void loadCollections()));
  createEffect(on(requestsBriefs, () => void refreshCollection(), { defer: true }));
  const project = currentProject;
  const envVars = () => project()?.envVars[requestsEnv() ?? ''] ?? [];

  /** The panel's rectangle in window coordinates, for the screenshot. */
  const rect = (): RequestPanelRect => {
    const r = root.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };

  const demoVars = () =>
    requestsDemo() ? { '--font-ui': '17px', '--font-small': '16px', '--font-caption': '14px', '--font-body': '19px' } : {};

  return (
    <div
      ref={root}
      data-requests-panel
      data-demo={requestsDemo() ? 'true' : 'false'}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          void sendRequest();
        }
      }}
      style={{ flex: '1', 'min-height': '0', 'min-width': '0', overflow: 'hidden', display: 'flex', 'flex-direction': 'column', background: 'var(--surface-1)', color: 'var(--text-primary)', ...demoVars() }}
    >
      <style>{RQ_CSS}</style>
      <div style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', padding: 'var(--space-2) var(--space-3)', 'border-bottom': '1px solid var(--border)', 'flex-wrap': 'wrap' }}>
        <Show when={requestsProjectsList().length > 0}>
          <select
            data-requests-project
            aria-label={t('requests.project')}
            value={requestsProjectRoot() ?? ''}
            onChange={(e) => void selectRequestsProject(e.currentTarget.value)}
            style={inputStyle}
          >
            <For each={requestsProjectsList()}>{(p) => <option value={p.root} selected={p.root === requestsProjectRoot()}>{p.name}</option>}</For>
          </select>
          <Show when={(project()?.envs.length ?? 0) > 0}>
            <select
              data-requests-env
              aria-label={t('requests.env')}
              value={requestsEnv() ?? ''}
              onChange={(e) => setRequestsEnv(e.currentTarget.value)}
              style={inputStyle}
            >
              <For each={project()?.envs ?? []}>{(en) => <option value={en.name} selected={en.name === requestsEnv()}>{en.name}</option>}</For>
            </select>
            <Show when={currentEnvInfo()?.protected}>
              <span data-requests-protected title={t('requests.protected_hint')} style={{ ...chipStyle, color: 'var(--amber)', 'border-color': 'var(--amber)', 'font-weight': '600' }}>{t('requests.protected')}</span>
            </Show>
          </Show>
        </Show>
        <span style={{ flex: '1' }} />
        <label title={t('requests.demo_hint')} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
          <input type="checkbox" data-requests-demo checked={requestsDemo()} onChange={(e) => setRequestsDemo(e.currentTarget.checked)} />
          {t('requests.demo')}
        </label>
      </div>

      <Show when={requestsError()}>
        <div role="alert" data-requests-error style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', padding: 'var(--space-2) var(--space-3)', 'white-space': 'pre-wrap' }}>
          {t('requests.error', { error: requestsError() ?? '' })}
        </div>
      </Show>

      <OpenApiImport />

      <Show
        when={requestsProjectsList().length > 0}
        fallback={
          <Show when={!requestsError()}>
            <div data-requests-no-projects style={{ padding: 'var(--space-4) var(--space-3)', 'text-align': 'center' }}>
              <div style={{ 'font-size': 'var(--font-ui)', 'font-weight': '500' }}>{t('requests.no_projects')}</div>
              <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', 'margin-top': 'var(--space-1)' }}>{t('requests.no_projects_hint')}</div>
            </div>
          </Show>
        }
      >
        <div style={{ flex: '1', 'min-height': '0', 'min-width': '0', display: 'flex', position: 'relative' }}>
          <Show when={!requestsDemo() && (!narrow() || drawer())}>
            <div
              data-requests-left
              data-drawer={narrow() ? 'true' : undefined}
              // Picking a request (or starting a new one) in the drawer closes it.
              onClick={(e) => {
                if (narrow() && (e.target as HTMLElement).closest('[data-requests-item], [data-requests-new]')) setDrawer(false);
              }}
              style={{
                width: narrow() ? 'min(300px, 88%)' : '270px', 'flex-shrink': '0', 'min-width': '0', 'overflow-x': 'hidden', 'border-right': '1px solid var(--border)', display: 'flex', 'flex-direction': 'column', 'min-height': '0',
                ...(narrow() ? { position: 'absolute', top: '0', bottom: '0', left: '0', 'z-index': '5', background: 'var(--surface-1)', 'box-shadow': '4px 0 16px rgba(0,0,0,0.35)' } : {}),
              }}
            >
              <div role="tablist" data-requests-view-tabs style={{ display: 'flex', gap: '2px', padding: 'var(--space-2) var(--space-2) 0' }}>
                <For each={['requests', 'collections'] as const}>
                  {(v) => (
                    <button
                      type="button"
                      role="tab"
                      data-requests-view={v}
                      aria-selected={requestsView() === v}
                      onClick={() => setRequestsView(v)}
                      style={{
                        flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', background: 'none', border: 'none', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', padding: '4px 6px',
                        color: requestsView() === v ? 'var(--text-primary)' : 'var(--text-muted)',
                        'border-bottom': requestsView() === v ? '2px solid var(--accent)' : '2px solid var(--border-subtle)',
                      }}
                    >
                      {v === 'requests' ? t('requests.view_requests') : t('requests.view_collections')}
                      <Show when={v === 'collections' && requestCollections().length > 0}> ({requestCollections().length})</Show>
                    </button>
                  )}
                </For>
              </div>
              <Show when={requestsView() === 'requests'}>
              <div style={{ padding: 'var(--space-2)', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                <input
                  type="search"
                  data-requests-filter
                  aria-label={t('requests.filter')}
                  placeholder={t('requests.filter_placeholder')}
                  value={needle()}
                  onInput={(e) => setNeedle(e.currentTarget.value)}
                  style={inputStyle}
                />
                <div style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'min-width': '0' }}>
                  <button type="button" data-requests-new onClick={() => newRequest()} style={{ ...buttonStyle, ...fitButtonStyle }}>{t('requests.new')}</button>
                  <button type="button" data-requests-paste-toggle aria-expanded={pasting()} onClick={() => setPasting(!pasting())} style={{ ...buttonStyle, ...fitButtonStyle }}>{t('requests.paste')}</button>
                  <IconButton label={t('requests.folder_new')} onClick={() => setNewFolder(!newFolder())} attrs={{ 'data-requests-new-folder': '', 'aria-expanded': String(newFolder()) }}>
                    <FolderPlusIcon size={14} />
                  </IconButton>
                </div>
                <Show when={pasting()}>
                  <div data-requests-paste style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                    <textarea
                      data-requests-paste-text
                      aria-label={t('requests.paste_label')}
                      placeholder={t('requests.paste_placeholder')}
                      rows={5}
                      spellcheck={false}
                      value={pasted()}
                      onInput={(e) => setPasted(e.currentTarget.value)}
                      style={{ ...monoInputStyle, resize: 'vertical', display: 'block', width: '100%', 'max-width': '100%' }}
                    />
                    <button
                      type="button"
                      data-requests-import
                      disabled={pasted().trim() === ''}
                      onClick={async () => {
                        if (await importPastedText(pasted())) {
                          setPasted('');
                          setPasting(false);
                        }
                      }}
                      style={buttonStyle}
                    >
                      {t('requests.import')}
                    </button>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <input
                        type="url"
                        data-requests-openapi-url
                        aria-label={t('openapi.url_label')}
                        placeholder={t('openapi.url_placeholder')}
                        value={openApiUrl()}
                        onInput={(e) => { setOpenApiUrl(e.currentTarget.value); setUrlError(false); }}
                        style={{ ...monoInputStyle, flex: '1' }}
                      />
                      <button
                        type="button"
                        data-requests-openapi-url-import
                        disabled={openApiUrl().trim() === ''}
                        onClick={async () => {
                          if (await importOpenApiUrl(openApiUrl())) {
                            setOpenApiUrl('');
                            setPasting(false);
                          } else {
                            setUrlError(true);
                          }
                        }}
                        style={buttonStyle}
                      >
                        {t('openapi.url_import')}
                      </button>
                    </div>
                    <Show when={urlError()}>
                      <div data-requests-openapi-url-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)' }}>{t('openapi.url_invalid')}</div>
                    </Show>
                    <Show when={requestsImportError()}>
                      <div data-requests-import-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'white-space': 'pre-wrap' }}>{requestsImportError()}</div>
                    </Show>
                  </div>
                </Show>
              </div>

              <RequestsTree needle={needle()} creatingFolder={newFolder()} onCreatingDone={() => setNewFolder(false)} />
            </Show>
            <Show when={requestsView() === 'collections'}>
              <RequestCollectionsList />
            </Show>

            <Show when={requestsView() === 'requests'}>
              <div data-requests-recent style={{ 'border-top': '1px solid var(--border)', padding: 'var(--space-2)', 'max-height': '34%', 'overflow-y': 'auto', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                <div style={sectionLabelStyle}>{t('requests.recent')}</div>
                <Show when={requestsRecentList().length === 0}>
                  <div data-requests-recent-empty style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.recent_empty')}</div>
                </Show>
                <For each={requestsRecentList()}>
                  {(r) => (
                    <div data-requests-recent-row={`${r.key} ${r.ts}`} title={`${r.origin} ${r.key}`} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'min-width': '0', 'font-size': 'var(--font-small)', padding: '3px 0', 'border-bottom': '1px solid var(--border-subtle)' }}>
                      <span class="mono" style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{r.key}</span>
                      <span class="mono" style={{ color: STATUS_COLOR[statusFamily(r.status)], 'font-weight': '700', 'flex-shrink': '0' }}>{r.status ?? '–'}</span>
                      <Show when={r.seen > 1}><span style={{ ...chipStyle, 'flex-shrink': '0' }}>{t('requests.recent_seen', { n: String(r.seen) })}</span></Show>
                      <IconButton label={t('requests.recent_save')} onClick={() => { openRecent(r); void saveDraft({ asNew: true }); }} attrs={{ 'data-requests-recent-save': '' }}>
                        <SaveIcon size={13} />
                      </IconButton>
                      <IconButton label={t('requests.recent_resend')} onClick={() => { openRecent(r); void sendRequest(); }} attrs={{ 'data-requests-recent-resend': '' }}>
                        <SendIcon size={13} />
                      </IconButton>
                    </div>
                  )}
                </For>
              </div>
            </Show>

              <div data-requests-vars style={{ 'border-top': '1px solid var(--border)', padding: 'var(--space-2)', 'max-height': '34%', 'overflow-y': 'auto', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                <div style={sectionLabelStyle}>{t('requests.variables')}</div>
                <Show when={(project()?.vars.length ?? 0) + envVars().length === 0}>
                  <div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.variables_empty')}</div>
                </Show>
                <For each={project()?.vars ?? []}>{(v) => <VarRow info={v} />}</For>
                <For each={envVars()}>{(v) => <VarRow info={v} env={requestsEnv()} />}</For>
                <Show when={requestsVarError()}>
                  <div data-requests-var-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'white-space': 'pre-wrap' }}>{requestsVarError()}</div>
                </Show>
              </div>
            </div>
          </Show>

          <div data-requests-main style={{ flex: '1', 'min-width': '0', 'overflow-y': 'auto', 'overflow-x': 'hidden', padding: 'var(--space-3)', display: 'flex', 'flex-direction': 'column', gap: 'var(--space-3)' }}>
            <Show when={requestsImported()}>
              {(imp) => (
                <div data-requests-imported role="status" style={{ background: 'var(--accent-bg)', 'border-left': '3px solid var(--accent)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', 'font-size': 'var(--font-small)', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                  <div style={{ 'font-weight': '600' }}>{t('requests.imported')}</div>
                  <Show when={imp().variables.length > 0}>
                    <div data-requests-imported-vars>
                      <div style={{ color: 'var(--text-secondary)' }}>{t('requests.imported_vars')}</div>
                      <For each={imp().variables}>
                        {(v) => (
                          <div><span class="mono" style={{ 'font-weight': '600' }}>{v.name}</span> <span style={{ color: 'var(--text-muted)' }}>{v.hint}</span></div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <Show when={imp().missing.length > 0}>
                    <div data-requests-imported-missing style={{ color: 'var(--amber)' }}>{t('requests.imported_missing', { fields: imp().missing.join(', ') })}</div>
                  </Show>
                  <For each={imp().notes}>{(n) => <div style={{ color: 'var(--text-muted)' }}>{n}</div>}</For>
                </div>
              )}
            </Show>

            <Show
              when={requestsView() === 'collections' && !requestsDemo()}
              fallback={
                <>
                  <RequestEditor
                    leading={
                      <Show when={narrow() && !requestsDemo()}>
                        <IconButton
                          label={drawer() ? t('requests.list_hide') : t('requests.list_show')}
                          onClick={() => setDrawer(!drawer())}
                          attrs={{ 'data-requests-list-toggle': '', 'aria-expanded': String(drawer()) }}
                        >
                          <SidebarIcon size={14} />
                        </IconButton>
                      </Show>
                    }
                  />
                  <RequestResponse getRect={rect} />
                </>
              }
            >
              <Show
                when={requestCollectionId()}
                fallback={<div data-requests-collection-none style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)' }}>{t('requests.coll_pick')}</div>}
              >
                <RequestCollectionView />
              </Show>
            </Show>

            <Show when={!requestsDemo() && requestsView() === 'requests' && requestsHistoryList().length > 0}>
              <div data-requests-history style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', 'border-top': '1px solid var(--border-subtle)', 'padding-top': 'var(--space-2)' }}>
                <div style={sectionLabelStyle}>{t('requests.history')}</div>
                <For each={requestsHistoryList()}>
                  {(h, i) => {
                    const diff = () => diffRuns(h, requestsHistoryList()[i() + 1]);
                    return (
                      <button
                        type="button"
                        data-requests-history-row={h.runId}
                        aria-current={requestsResult()?.runId === h.runId}
                        onClick={() => void openRun(h.runId)}
                        style={{ display: 'flex', 'flex-wrap': 'wrap', 'min-width': '0', gap: '8px', 'align-items': 'center', background: requestsResult()?.runId === h.runId ? 'var(--accent-bg)' : 'none', border: 'none', 'border-radius': 'var(--radius-md)', padding: '3px 6px', cursor: 'pointer', color: 'var(--text-primary)', 'font-family': 'inherit', 'font-size': 'var(--font-small)', 'text-align': 'left' }}
                      >
                        <span class="mono" style={{ 'min-width': '34px', 'font-weight': '700', color: STATUS_COLOR[statusFamily(h.status)] }}>{h.status ?? '–'}</span>
                        <span class="mono" style={{ 'min-width': '64px' }}>{formatMs(h.ms)}</span>
                        <span data-requests-history-verdict={h.passed ? 'pass' : 'fail'} style={{ color: h.passed ? 'var(--green)' : 'var(--red)', 'font-weight': '600', 'min-width': '36px' }}>{h.passed ? t('requests.pass') : t('requests.fail')}</span>
                        <Show when={h.repeats > 1}><span style={chipStyle}>×{h.repeats}</span></Show>
                        <Show when={h.scenario}><span data-requests-history-scenario title={t('requests.scenario')} style={{ ...chipStyle, 'min-width': '0', 'max-width': '120px', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>{h.scenario}</span></Show>
                        <span data-requests-history-diff style={{ flex: '1', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>
                          <Show when={diff()}>
                            {(d) => (
                              <>
                                <Show when={d().status}>{d().status} </Show>
                                <Show when={d().deltaMs !== null && d().deltaMs !== 0}>{d().deltaMs! > 0 ? '+' : ''}{d().deltaMs} ms </Show>
                                <Show when={d().verdictChanged}>{t('requests.verdict_changed')}</Show>
                              </>
                            )}
                          </Show>
                        </span>
                        <span style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{new Date(h.at).toLocaleString()}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
};

export default RequestsPanel;
