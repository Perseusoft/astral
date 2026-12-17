/**
 * The request editor of the Requests panel (#173): method, URL with `{{variables}}`, and the
 * Params / Headers / Body / Expect / Notes tabs. It edits the store's draft; sending, saving and
 * the response live elsewhere.
 */

import { type Component, type JSX, For, Show, createMemo, createSignal } from 'solid-js';

import { t } from '../../i18n';
import {
  METHODS,
  draftVarNames,
  knownVarNames,
  splitVars,
  unresolvedVars,
  scenarioOverrides,
  validateJson,
  type JsonPathRow,
  type Row,
} from '../../lib/requests';
import {
  currentProject,
  deleteRequest,
  patchDraft,
  requestsDemo,
  requestsDirty,
  requestsDraft,
  requestsEffective,
  requestsEnv,
  requestsImported,
  requestsScenario,
  requestsRepeat,
  requestsRunVars,
  requestsRunning,
  requestsSaveError,
  requestsSaveNote,
  dismissRequestsImported,
  saveDraft,
  sendRequest,
  setRequestsRepeat,
  setRequestsRunVar,
} from '../../store/requests';
import { requestsPanelCompact } from '../../store/requests-layout';
import { SaveAsIcon, SaveIcon, XIcon } from '../../lib/icons';
import { IconButton } from './IconButton';
import { RequestSaveDialog } from './RequestSaveDialog';
import { RequestScenarioBar, ScenarioOverrideNote } from './RequestScenarioBar';
import { buttonStyle, chipStyle, inputStyle, monoInputStyle, primaryButtonStyle } from './requests-ui';

type Tab = 'params' | 'headers' | 'body' | 'expect' | 'notes';
const TABS: Tab[] = ['params', 'headers', 'body', 'expect', 'notes'];

/** Rows of name and value, with add and remove. */
const KeyValueRows: Component<{ rows: Row[]; onChange: (rows: Row[]) => void; name: string; keyPlaceholder?: string }> = (props) => (
  <div data-requests-rows={props.name} style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
    <For each={props.rows}>
      {(row, i) => (
        <div style={{ display: 'flex', gap: '4px' }}>
          <input
            data-requests-row-key
            aria-label={t('requests.row_name')}
            placeholder={props.keyPlaceholder ?? t('requests.row_name')}
            value={row.key}
            spellcheck={false}
            onInput={(e) => props.onChange(props.rows.map((r, j) => (j === i() ? { ...r, key: e.currentTarget.value } : r)))}
            style={{ ...monoInputStyle, width: '38%' }}
          />
          <input
            data-requests-row-value
            aria-label={t('requests.row_value')}
            placeholder={t('requests.row_value')}
            value={row.value}
            spellcheck={false}
            onInput={(e) => props.onChange(props.rows.map((r, j) => (j === i() ? { ...r, value: e.currentTarget.value } : r)))}
            style={{ ...monoInputStyle, flex: '1' }}
          />
          <button type="button" aria-label={t('requests.row_remove')} title={t('requests.row_remove')} onClick={() => props.onChange(props.rows.filter((_, j) => j !== i()))} style={buttonStyle}>×</button>
        </div>
      )}
    </For>
    <div>
      <button type="button" data-requests-row-add onClick={() => props.onChange([...props.rows, { key: '', value: '' }])} style={buttonStyle}>{t('requests.row_add')}</button>
    </div>
  </div>
);

export const RequestEditor: Component<{ leading?: JSX.Element }> = (props) => {
  const [tab, setTab] = createSignal<Tab>('params');
  /** The button the open Save dialog hangs from; null while it is closed. */
  const [saveAnchor, setSaveAnchor] = createSignal<HTMLElement | null>(null);
  const toggleSaveDialog = (button: HTMLElement) => setSaveAnchor(saveAnchor() === button ? null : button);
  const [confirmDelete, setConfirmDelete] = createSignal(false);
  /** What the editor shows: the request with the selected scenario's overrides laid over it. Edits go through `patchDraft`. */
  const d = requestsEffective;
  const GROUP = { params: 'query', headers: 'headers', body: 'body', expect: 'expect', notes: 'notes' } as const;
  const overridden = (k: Tab) => scenarioOverrides(requestsDraft(), requestsScenario()).includes(GROUP[k]);

  const configVars = () => [currentProject()?.vars, currentProject()?.envVars[requestsEnv() ?? '']];
  const known = createMemo(() => knownVarNames(configVars(), requestsRunVars()));
  const used = createMemo(() => draftVarNames(d()));
  const unresolved = createMemo(() => unresolvedVars(used(), known()));
  /** Names the config declares as a secret that is not set yet: set through "Set secret…", not a run value. */
  const unsetSecrets = createMemo(() => {
    const declared = new Set(configVars().flatMap((l) => (l ?? []).filter((v) => v.source !== 'plain' && !v.set).map((v) => v.name)));
    return unresolved().filter((n) => declared.has(n));
  });
  const runValueNames = createMemo(() => unresolved().filter((n) => !unsetSecrets().includes(n)));
  const jsonCheck = createMemo(() => (d().bodyType === 'json' ? validateJson(d().bodyText) : { ok: true as const }));

  const patchJsonPath = (i: number, patch: Partial<JsonPathRow>) =>
    patchDraft({ expectJsonPath: d().expectJsonPath.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  const tabCount = (k: Tab): number => {
    switch (k) {
      case 'params': return d().query.filter((r) => r.key).length;
      case 'headers': return d().headers.filter((r) => r.key).length;
      case 'expect': return (d().expectStatus ? 1 : 0) + (d().expectMaxMs ? 1 : 0) + (d().expectContains ? 1 : 0) + d().expectJsonPath.length;
      default: return 0;
    }
  };

  return (
    <div data-requests-editor style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)' }}>
      <div data-requests-header style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', 'min-width': '0' }}>
        <Show when={props.leading}>{props.leading}</Show>
        <Show
          when={!requestsDemo()}
          fallback={<div data-requests-title style={{ 'font-size': 'var(--font-body)', 'font-weight': '600' }}>{d().name || t('requests.untitled')}</div>}
        >
          <input
            data-requests-name
            aria-label={t('requests.name')}
            placeholder={t('requests.name_placeholder')}
            value={d().name}
            onInput={(e) => patchDraft({ name: e.currentTarget.value })}
            style={{ ...inputStyle, flex: '1', 'min-width': '0', 'font-weight': '600' }}
          />
        </Show>
        <Show when={requestsDirty()}>
          <span data-requests-dirty style={{ ...chipStyle, 'flex-shrink': '0' }}>{t('requests.unsaved')}</span>
        </Show>
        <Show when={!requestsDemo()}>
          <Show
            when={!requestsPanelCompact()}
            fallback={
              <>
                <IconButton
                  label={t('requests.save')}
                  disabled={!requestsDirty() && !!d().id}
                  onClick={(e) => (d().id ? void saveDraft() : toggleSaveDialog(e.currentTarget as HTMLElement))}
                  attrs={{ 'data-requests-save': '', ...(d().id ? {} : { 'aria-haspopup': 'dialog' }) }}
                >
                  <SaveIcon size={14} />
                </IconButton>
                <IconButton label={t('requests.save_as')} onClick={(e) => toggleSaveDialog(e.currentTarget as HTMLElement)} attrs={{ 'data-requests-save-as': '', 'aria-haspopup': 'dialog' }}>
                  <SaveAsIcon size={14} />
                </IconButton>
              </>
            }
          >
            <button type="button" data-requests-save disabled={!requestsDirty() && !!d().id} onClick={(e) => (d().id ? void saveDraft() : toggleSaveDialog(e.currentTarget))} aria-haspopup={d().id ? undefined : 'dialog'} style={{ ...buttonStyle, 'flex-shrink': '0' }}>{t('requests.save')}</button>
            <button type="button" data-requests-save-as onClick={(e) => toggleSaveDialog(e.currentTarget)} aria-haspopup="dialog" style={{ ...buttonStyle, 'flex-shrink': '0' }}>{t('requests.save_as')}</button>
          </Show>
          <Show when={d().id}>
            <button type="button" data-requests-delete onClick={() => setConfirmDelete(true)} style={{ ...buttonStyle, color: 'var(--red)' }}>{t('requests.delete')}</button>
          </Show>
        </Show>
      </div>
      <Show when={requestsImported()}>
        {(imp) => (
          <div data-requests-imported role="status" style={{ display: 'flex', 'align-items': 'flex-start', gap: 'var(--space-2)', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'min-width': '0' }}>
            <div style={{ flex: '1', 'min-width': '0', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
              <div>{t('requests.imported')}</div>
              <Show when={imp().variables.length > 0}>
                <div data-requests-imported-vars>
                  <div>{t('requests.imported_vars')}</div>
                  <For each={imp().variables}>
                    {(v) => (
                      <div><span class="mono" style={{ color: 'var(--text-secondary)' }}>{v.name}</span> {v.hint}</div>
                    )}
                  </For>
                </div>
              </Show>
              <Show when={imp().missing.length > 0}>
                <div data-requests-imported-missing style={{ color: 'var(--warning)' }}>{t('requests.imported_missing', { fields: imp().missing.join(', ') })}</div>
              </Show>
              <For each={imp().notes}>{(n) => <div>{n}</div>}</For>
            </div>
            <IconButton label={t('requests.imported_dismiss')} onClick={() => dismissRequestsImported()} attrs={{ 'data-requests-imported-dismiss': '' }}>
              <XIcon size={12} />
            </IconButton>
          </div>
        )}
      </Show>
      <Show when={!requestsDemo()}>
        <RequestScenarioBar />
        <Show when={requestsSaveNote()}>
          <span data-requests-save-note style={{ 'font-size': 'var(--font-caption)', color: 'var(--green)' }}>{requestsSaveNote()}</span>
        </Show>

        <Show when={saveAnchor()}>
          {(anchor) => <RequestSaveDialog anchor={anchor()} onClose={() => setSaveAnchor(null)} />}
        </Show>

        <Show when={confirmDelete() && d().id}>
          <div data-requests-delete-confirm role="alertdialog" style={{ display: 'flex', gap: '6px', 'align-items': 'center', border: '1px solid var(--red)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', 'font-size': 'var(--font-small)' }}>
            <span style={{ flex: '1' }}>{t('requests.delete_confirm', { id: d().id ?? '' })}</span>
            <button
              type="button"
              data-requests-delete-yes
              onClick={async () => {
                const id = d().id;
                setConfirmDelete(false);
                if (id) await deleteRequest(id);
              }}
              style={{ ...buttonStyle, background: 'var(--red)', color: '#fff', 'border-color': 'var(--red)' }}
            >
              {t('requests.delete')}
            </button>
            <button type="button" data-requests-delete-no onClick={() => setConfirmDelete(false)} style={buttonStyle}>{t('requests.cancel')}</button>
          </div>
        </Show>

        <Show when={requestsSaveError() && !saveAnchor()}>
          <div data-requests-save-error role="alert" style={{ color: 'var(--red)', 'font-size': 'var(--font-small)' }}>{requestsSaveError()}</div>
        </Show>
      </Show>

      <div data-requests-urlrow style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', 'flex-wrap': 'wrap', 'min-width': '0' }}>
        <select
          data-requests-method
          aria-label={t('requests.method')}
          value={d().method}
          onChange={(e) => patchDraft({ method: e.currentTarget.value })}
          style={{ ...inputStyle, 'font-weight': '600' }}
        >
          <For each={[...METHODS]}>{(m) => <option value={m} selected={d().method === m}>{m}</option>}</For>
        </select>
        <input
          data-requests-url
          aria-label={t('requests.url')}
          placeholder="{{baseUrl}}/api/…"
          value={d().url}
          spellcheck={false}
          onInput={(e) => patchDraft({ url: e.currentTarget.value })}
          style={{ ...monoInputStyle, flex: '1 1 140px', 'min-width': '0' }}
        />
        <label title={t('requests.repeat_hint')} style={{ 'flex-shrink': '0', display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>
          {t('requests.repeat')}
          <input
            data-requests-repeat
            type="number"
            min="1"
            max="50"
            aria-label={t('requests.repeat_label')}
            value={requestsRepeat()}
            onChange={(e) => {
              setRequestsRepeat(Number(e.currentTarget.value));
              e.currentTarget.value = String(requestsRepeat());
            }}
            style={{ ...inputStyle, width: '52px' }}
          />
        </label>
        <button type="button" data-requests-send disabled={requestsRunning() || d().url.trim() === ''} onClick={() => void sendRequest()} title={t('requests.send_hint')} style={{ ...primaryButtonStyle, 'flex-shrink': '0' }}>
          {requestsRunning() ? t('requests.sending') : requestsRepeat() > 1 ? t('requests.send_n', { n: String(requestsRepeat()) }) : t('requests.send')}
        </button>
      </div>

      {/* The URL again with its variables marked: an input cannot colour part of its text. */}
      <Show when={d().url.includes('{{')}>
        <div data-requests-url-preview class="mono" style={{ 'font-size': 'var(--font-caption)', 'word-break': 'break-all', color: 'var(--text-secondary)' }}>
          <For each={splitVars(d().url)}>
            {(seg) => (
              <Show when={seg.name} fallback={<span>{seg.text}</span>}>
                <span
                  data-requests-var={seg.name}
                  data-unresolved={unresolved().includes(seg.name ?? '') ? 'true' : undefined}
                  style={{
                    color: unresolved().includes(seg.name ?? '') ? 'var(--amber)' : 'var(--accent-text)',
                    background: unresolved().includes(seg.name ?? '') ? 'transparent' : 'var(--accent-bg)',
                    'border-radius': '3px', padding: '0 2px', 'font-weight': '600',
                  }}
                >
                  {seg.text}
                </span>
              </Show>
            )}
          </For>
        </div>
      </Show>

      <Show when={unresolved().length > 0}>
        <div data-requests-unresolved role="status" style={{ border: '1px solid var(--amber)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', 'font-size': 'var(--font-small)', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
          <div style={{ color: 'var(--amber)', 'font-weight': '600' }}>{t('requests.unresolved', { names: unresolved().join(', ') })}</div>
          <Show when={unsetSecrets().length > 0}>
            <div data-requests-unset-secrets style={{ color: 'var(--text-secondary)' }}>{t('requests.unset_secrets', { names: unsetSecrets().join(', ') })}</div>
          </Show>
          <For each={runValueNames()}>
            {(name) => (
              <label style={{ display: 'flex', gap: '6px', 'align-items': 'center', color: 'var(--text-secondary)' }}>
                <span class="mono" style={{ 'min-width': '90px' }}>{name}</span>
                <input
                  data-requests-run-var={name}
                  aria-label={t('requests.run_value', { name })}
                  placeholder={t('requests.run_value_placeholder')}
                  value={requestsRunVars()[name] ?? ''}
                  onInput={(e) => setRequestsRunVar(name, e.currentTarget.value)}
                  style={{ ...monoInputStyle, flex: '1' }}
                />
              </label>
            )}
          </For>
        </div>
      </Show>

      <Show when={!requestsDemo()}>
        <div role="tablist" data-requests-tabs style={{ display: 'flex', gap: '2px', 'border-bottom': '1px solid var(--border-subtle)', 'overflow-x': 'auto', 'flex-shrink': '0', 'min-width': '0' }}>
          <For each={TABS}>
            {(k) => (
              <button
                type="button"
                role="tab"
                data-requests-tab={k}
                aria-selected={tab() === k}
                onClick={() => setTab(k)}
                style={{
                  background: 'none', border: 'none', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
                  padding: '4px 10px', 'white-space': 'nowrap', 'flex-shrink': '0', color: tab() === k ? 'var(--text-primary)' : 'var(--text-muted)',
                  'border-bottom': tab() === k ? '2px solid var(--accent)' : '2px solid transparent',
                }}
              >
                {t(`requests.tab_${k}`)}{tabCount(k) > 0 ? ` (${tabCount(k)})` : ''}
                <Show when={overridden(k)}><span data-requests-tab-override={k} title={t('requests.scenario_overridden', { name: requestsScenario() ?? '' })} style={{ color: 'var(--accent)' }}> •</span></Show>
              </button>
            )}
          </For>
        </div>

        <div data-requests-tabpanel={tab()} style={{ 'min-height': '60px', 'min-width': '0' }}>
          <ScenarioOverrideNote group={GROUP[tab()]} />
          <Show when={tab() === 'params'}>
            <KeyValueRows name="query" rows={d().query} onChange={(query) => patchDraft({ query })} />
          </Show>
          <Show when={tab() === 'headers'}>
            <KeyValueRows name="headers" rows={d().headers} onChange={(headers) => patchDraft({ headers })} />
            <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'margin-top': '4px' }}>{t('requests.headers_hint')}</div>
          </Show>
          <Show when={tab() === 'body'}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <select
                data-requests-body-type
                aria-label={t('requests.body_type')}
                value={d().bodyType}
                onChange={(e) => patchDraft({ bodyType: e.currentTarget.value as 'none' | 'json' | 'text' | 'form' })}
                style={{ ...inputStyle, 'align-self': 'flex-start' }}
              >
                <For each={['none', 'json', 'text', 'form'] as const}>{(k) => <option value={k} selected={d().bodyType === k}>{t(`requests.body_${k}`)}</option>}</For>
              </select>
              <Show when={d().bodyType === 'json' || d().bodyType === 'text'}>
                <textarea
                  data-requests-body
                  aria-label={t('requests.body')}
                  rows={8}
                  spellcheck={false}
                  value={d().bodyText}
                  onInput={(e) => patchDraft({ bodyText: e.currentTarget.value })}
                  style={{ ...monoInputStyle, resize: 'vertical', width: '100%', 'border-color': jsonCheck().ok ? 'var(--border)' : 'var(--red)' }}
                />
              </Show>
              <Show when={d().bodyType === 'text'}>
                <input data-requests-content-type aria-label={t('requests.content_type')} placeholder="text/plain" value={d().contentType} onInput={(e) => patchDraft({ contentType: e.currentTarget.value })} style={monoInputStyle} />
              </Show>
              <Show when={d().bodyType === 'form'}>
                <KeyValueRows name="form" rows={d().form} onChange={(form) => patchDraft({ form })} />
              </Show>
              <Show when={d().bodyType === 'json'}>
                {(() => {
                  const c = jsonCheck();
                  return c.ok ? (
                    <Show when={d().bodyText.trim() !== ''}>
                      <div data-requests-json-ok style={{ 'font-size': 'var(--font-caption)', color: 'var(--green)' }}>{t('requests.json_valid')}</div>
                    </Show>
                  ) : (
                    <div data-requests-json-error role="alert" style={{ 'font-size': 'var(--font-caption)', color: 'var(--red)' }}>
                      {t('requests.json_invalid', { line: String(c.line), col: String(c.col), message: c.message })}
                    </div>
                  );
                })()}
              </Show>
            </div>
          </Show>
          <Show when={tab() === 'expect'}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
                <label style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>
                  {t('requests.expect_status')}
                  <input data-requests-expect-status placeholder="200, 2xx" value={d().expectStatus} onInput={(e) => patchDraft({ expectStatus: e.currentTarget.value })} style={{ ...monoInputStyle, width: '90px' }} />
                </label>
                <label style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>
                  {t('requests.expect_max_ms')}
                  <input data-requests-expect-maxms type="number" min="1" placeholder="800" value={d().expectMaxMs} onInput={(e) => patchDraft({ expectMaxMs: e.currentTarget.value })} style={{ ...monoInputStyle, width: '80px' }} />
                </label>
                <label style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', flex: '1' }}>
                  {t('requests.expect_contains')}
                  <input data-requests-expect-contains value={d().expectContains} onInput={(e) => patchDraft({ expectContains: e.currentTarget.value })} style={{ ...monoInputStyle, flex: '1' }} />
                </label>
              </div>
              <For each={d().expectJsonPath}>
                {(row, i) => (
                  <div data-requests-jsonpath style={{ display: 'flex', gap: '4px' }}>
                    <input aria-label={t('requests.expect_path')} placeholder="$.status" value={row.path} spellcheck={false} onInput={(e) => patchJsonPath(i(), { path: e.currentTarget.value })} style={{ ...monoInputStyle, width: '36%' }} />
                    <select aria-label={t('requests.expect_op')} value={row.op} onChange={(e) => patchJsonPath(i(), { op: e.currentTarget.value as JsonPathRow['op'] })} style={inputStyle}>
                      <For each={['exists', 'equals', 'notEquals'] as const}>{(op) => <option value={op} selected={row.op === op}>{t(`requests.op_${op}`)}</option>}</For>
                    </select>
                    <Show when={row.op !== 'exists'}>
                      <input aria-label={t('requests.row_value')} placeholder='"pending"' value={row.value} spellcheck={false} onInput={(e) => patchJsonPath(i(), { value: e.currentTarget.value })} style={{ ...monoInputStyle, flex: '1' }} />
                    </Show>
                    <Show when={row.op === 'exists'}><span style={{ flex: '1' }} /></Show>
                    <button type="button" aria-label={t('requests.row_remove')} onClick={() => patchDraft({ expectJsonPath: d().expectJsonPath.filter((_, j) => j !== i()) })} style={buttonStyle}>×</button>
                  </div>
                )}
              </For>
              <div>
                <button type="button" data-requests-jsonpath-add onClick={() => patchDraft({ expectJsonPath: [...d().expectJsonPath, { path: '', op: 'exists', value: '' }] })} style={buttonStyle}>{t('requests.expect_add_path')}</button>
              </div>
            </div>
          </Show>
          <Show when={tab() === 'notes'}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <textarea data-requests-notes aria-label={t('requests.notes')} rows={4} value={d().notes} onInput={(e) => patchDraft({ notes: e.currentTarget.value })} style={{ ...inputStyle, resize: 'vertical', width: '100%' }} />
              <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
                <label style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>
                  {t('requests.ticket')}
                  <input data-requests-ticket placeholder="Perseusoft/astral#173" value={d().ticket} onInput={(e) => patchDraft({ ticket: e.currentTarget.value })} style={monoInputStyle} />
                </label>
                <label title={t('requests.transport_hint')} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>
                  {t('requests.transport')}
                  <select data-requests-transport value={d().transport} onChange={(e) => patchDraft({ transport: e.currentTarget.value as 'auto' | 'direct' | 'tab' })} style={inputStyle}>
                    <For each={['auto', 'direct', 'tab'] as const}>{(k) => <option value={k} selected={d().transport === k}>{k}</option>}</For>
                  </select>
                </label>
              </div>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};

export default RequestEditor;
