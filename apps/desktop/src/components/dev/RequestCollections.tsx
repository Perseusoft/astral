/**
 * Request collections in the Requests panel (#212): the list in the left column and the collection view in the
 * main pane. A collection is an ordered list of saved requests (each with an optional scenario) that runs in
 * sequence on the panel's environment; every edit is written at once and the run shows each item as it ends.
 *
 * Request and scenario names are the user's own text: text nodes only. A run asks the user (native dialog,
 * drawn by Rust) before a write on a protected environment or a new loopback port: this view only waits.
 */

import { type Component, For, Show, createSignal } from 'solid-js';

import { t } from '../../i18n';
import type { RequestCollectionItemResult } from '../../lib/commands';
import { GripIcon, PencilIcon, PlayIcon, PlusIcon, TrashIcon, XIcon } from '../../lib/icons';
import { DEFAULT_SCENARIO, STATUS_COLOR, formatMs, matchesRequest, statusFamily } from '../../lib/requests';
import { compactFolder, folderOfId } from '../../lib/requests-organize';
import { currentEnvInfo, requestsBriefs, requestsEnv } from '../../store/requests';
import {
  MAX_COLLECTION_ITEMS,
  addCollectionItem,
  cancelCollection,
  createCollection,
  deleteCollection,
  moveCollectionItem,
  openCollection,
  openCollectionItem,
  removeCollectionItem,
  renameCollection,
  requestCollection,
  requestCollectionError,
  requestCollectionId,
  requestCollectionRun,
  requestCollectionStarting,
  requestCollectionNotice,
  dismissCollectionNotice,
  requestCollections,
  runCollection,
  setCollectionItemScenario,
  setStopOnFailure,
} from '../../store/requests-collections';
import { IconButton } from './IconButton';
import { buttonStyle, chipStyle, inputStyle, primaryButtonStyle, sectionLabelStyle } from './requests-ui';

/** The left column while "Collections" is the selected tab. */
export const RequestCollectionsList: Component = () => {
  const [creating, setCreating] = createSignal(false);
  const [name, setName] = createSignal('');
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [renameText, setRenameText] = createSignal('');
  const [deleting, setDeleting] = createSignal<string | null>(null);

  const create = async () => {
    if (name().trim() === '') return;
    if (await createCollection(name())) {
      setName('');
      setCreating(false);
    }
  };
  const commitRename = async (id: string) => {
    const text = renameText().trim();
    setRenaming(null);
    if (text === '') return;
    if (requestCollectionId() !== id) await openCollection(id);
    renameCollection(text);
  };

  return (
    <div data-requests-collections style={{ flex: '1', 'min-height': '0', display: 'flex', 'flex-direction': 'column', 'min-width': '0' }}>
      <div style={{ padding: '0 var(--space-2) var(--space-2)', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
        <div>
          <button type="button" data-requests-collection-new onClick={() => setCreating(!creating())} style={buttonStyle}>{t('requests.coll_new')}</button>
        </div>
        <Show when={creating()}>
          <form
            data-requests-collection-form
            style={{ display: 'flex', gap: '4px', 'min-width': '0' }}
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <input
              data-requests-collection-name
              aria-label={t('requests.coll_name')}
              placeholder={t('requests.coll_name_placeholder')}
              value={name()}
              maxLength={80}
              ref={(el) => queueMicrotask(() => el.focus())}
              onInput={(e) => setName(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setCreating(false); }}
              style={{ ...inputStyle, flex: '1' }}
            />
            <button type="submit" data-requests-collection-create disabled={name().trim() === ''} style={primaryButtonStyle}>{t('requests.folder_create')}</button>
          </form>
        </Show>
        <Show when={requestCollectionError() && !requestCollectionId()}>
          <div role="alert" data-requests-collection-error style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'overflow-wrap': 'anywhere' }}>{requestCollectionError()}</div>
        </Show>
      </div>
      <div role="list" style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', 'overflow-x': 'hidden', padding: '0 var(--space-2)' }}>
        <Show when={requestCollections().length === 0}>
          <div data-requests-collections-empty style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-2)' }}>{t('requests.coll_empty')}</div>
        </Show>
        <For each={requestCollections()}>
          {(c) => (
            <div role="listitem" data-requests-collection-row={c.id}>
              <div class="rq-hov" style={{ display: 'flex', 'align-items': 'center', gap: '2px', 'min-width': '0', 'border-radius': 'var(--radius-md)' }}>
                <Show
                  when={renaming() === c.id}
                  fallback={
                    <button
                      type="button"
                      data-requests-collection-open={c.id}
                      aria-current={requestCollectionId() === c.id}
                      disabled={!!c.error}
                      title={c.error ?? c.name}
                      onClick={() => void openCollection(c.id)}
                      style={{
                        display: 'flex', gap: '6px', 'align-items': 'center', flex: '1', 'min-width': '0', 'text-align': 'left', padding: '4px 6px', border: 'none', 'border-radius': 'var(--radius-md)',
                        background: requestCollectionId() === c.id ? 'var(--accent-bg)' : 'none', color: c.error ? 'var(--red)' : 'var(--text-primary)', cursor: c.error ? 'default' : 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
                      }}
                    >
                      <span style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{c.name || c.id}</span>
                      <Show when={!c.error}><span style={{ ...chipStyle, 'flex-shrink': '0' }}>{c.itemCount}</span></Show>
                    </button>
                  }
                >
                  <input
                    data-requests-collection-rename-input
                    aria-label={t('requests.coll_name')}
                    value={renameText()}
                    maxLength={80}
                    ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                    onInput={(e) => setRenameText(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); void commitRename(c.id); }
                      else if (e.key === 'Escape') setRenaming(null);
                    }}
                    onBlur={() => setRenaming(null)}
                    style={{ ...inputStyle, flex: '1' }}
                  />
                </Show>
                <span class="rq-act" style={{ display: 'inline-flex', 'flex-shrink': '0' }}>
                  <IconButton label={t('requests.coll_rename')} disabled={!!c.error} onClick={() => { setDeleting(null); setRenameText(c.name); setRenaming(c.id); }} attrs={{ 'data-requests-collection-rename': c.id }}>
                    <PencilIcon size={12} />
                  </IconButton>
                  <IconButton label={t('requests.coll_delete')} danger onClick={() => { setRenaming(null); setDeleting(deleting() === c.id ? null : c.id); }} attrs={{ 'data-requests-collection-delete': c.id }}>
                    <TrashIcon size={12} />
                  </IconButton>
                </span>
              </div>
              <Show when={deleting() === c.id}>
                <div data-requests-collection-delete-confirm role="alertdialog" style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', border: '1px solid var(--red)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', margin: '2px 0 4px', 'font-size': 'var(--font-small)' }}>
                  <span style={{ 'overflow-wrap': 'anywhere' }}>{t('requests.coll_delete_confirm', { name: c.name || c.id })}</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button type="button" data-requests-collection-delete-yes onClick={async () => { setDeleting(null); await deleteCollection(c.id); }} style={{ ...buttonStyle, background: 'var(--red)', color: '#fff', 'border-color': 'var(--red)' }}>{t('requests.delete')}</button>
                    <button type="button" data-requests-collection-delete-no onClick={() => setDeleting(null)} style={buttonStyle}>{t('requests.cancel')}</button>
                  </div>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>
    </div>
  );
};

const PHASE_COLOR = { pass: 'var(--green)', fail: 'var(--red)', skip: 'var(--text-muted)', run: 'var(--accent)', wait: 'var(--text-muted)' } as const;

const verdictOf = (r: RequestCollectionItemResult): 'pass' | 'fail' | 'skip' => (r.skipped ? 'skip' : r.passed ? 'pass' : 'fail');

/** The main pane while a collection is open. */
export const RequestCollectionView: Component = () => {
  const [picking, setPicking] = createSignal(false);
  const [needle, setNeedle] = createSignal('');
  const [dragFrom, setDragFrom] = createSignal<number | null>(null);
  const [dropMark, setDropMark] = createSignal<{ index: number; side: 'before' | 'after' } | null>(null);

  const c = requestCollection;
  const run = () => (requestCollectionRun()?.collection === requestCollectionId() ? requestCollectionRun() : null);
  const running = () => run()?.running === true;
  const briefOf = (id: string) => requestsBriefs().find((b) => b.id === id);
  const pickable = () => requestsBriefs().filter((b) => !b.error && matchesRequest(b, needle()));

  const clearDrag = () => {
    setDragFrom(null);
    setDropMark(null);
  };
  const overItem = (e: DragEvent, index: number) => {
    if (dragFrom() === null || running()) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDropMark({ index, side: e.clientY < r.top + r.height / 2 ? 'before' : 'after' });
  };
  const onDrop = (e: DragEvent) => {
    const from = dragFrom();
    const mark = dropMark();
    clearDrag();
    if (from === null || !mark) return;
    e.preventDefault();
    moveCollectionItem(from, mark.side === 'before' ? mark.index : mark.index + 1 >= (c()?.items.length ?? 0) ? null : mark.index + 1);
  };

  return (
    <Show when={c()}>
      {(col) => (
        <div data-requests-collection-view={requestCollectionId() ?? ''} style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)', 'min-width': '0' }}>
          <div style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', 'flex-wrap': 'wrap', 'min-width': '0' }}>
            <div data-requests-collection-title style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-body)', 'font-weight': '600' }}>{col().name}</div>
            <Show when={requestsEnv()}>
              <span data-requests-collection-env title={t('requests.env')} style={chipStyle}>{requestsEnv()}</span>
              <Show when={currentEnvInfo()?.protected}>
                <span title={t('requests.protected_hint')} style={{ ...chipStyle, color: 'var(--amber)', 'border-color': 'var(--amber)', 'font-weight': '600' }}>{t('requests.protected')}</span>
              </Show>
            </Show>
            <label title={t('requests.coll_stop_hint')} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input type="checkbox" data-requests-collection-stop checked={col().stopOnFailure} disabled={running()} onChange={(e) => setStopOnFailure(e.currentTarget.checked)} />
              {t('requests.coll_stop')}
            </label>
            <Show
              when={running()}
              fallback={
                <button type="button" data-requests-collection-run disabled={col().items.length === 0 || requestCollectionStarting()} onClick={() => void runCollection()} style={{ ...primaryButtonStyle, display: 'inline-flex', gap: '4px', 'align-items': 'center' }}>
                  <PlayIcon size={11} />{t('requests.coll_run')}
                </button>
              }
            >
              <button type="button" data-requests-collection-cancel disabled={run()?.cancelling} onClick={() => void cancelCollection()} style={{ ...buttonStyle, color: 'var(--red)', 'border-color': 'var(--red)' }}>
                {run()?.cancelling ? t('requests.coll_cancelling') : t('requests.coll_cancel')}
              </button>
            </Show>
          </div>

          <Show when={requestCollectionNotice()}>
            <div role="status" data-requests-collection-notice style={{ display: 'flex', gap: '4px', color: 'var(--amber)', 'font-size': 'var(--font-small)', 'overflow-wrap': 'anywhere' }}>
              <span style={{ flex: '1', 'min-width': '0' }}>{t('requests.coll_changed_on_disk')}</span>
              <button type="button" data-requests-collection-notice-dismiss aria-label={t('requests.dismiss')} onClick={dismissCollectionNotice} style={{ ...buttonStyle, padding: '0 6px' }}>×</button>
            </div>
          </Show>
          <Show when={requestCollectionError()}>
            <div role="alert" data-requests-collection-error style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>{requestCollectionError()}</div>
          </Show>
          <Show when={run()?.error}>
            <div role="alert" data-requests-collection-run-error style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>{run()?.error}</div>
          </Show>
          <Show when={running()}>
            <div data-requests-collection-waiting style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.coll_running_hint')}</div>
          </Show>

          <Show when={run()?.summary}>
            {(s) => (
              <div data-requests-collection-summary role="status" style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'flex-wrap': 'wrap', background: 'var(--surface-2)', 'border-left': `3px solid ${s().failed > 0 ? 'var(--red)' : 'var(--green)'}`, 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', 'font-size': 'var(--font-small)' }}>
                <span>{t('requests.coll_summary', { passed: String(s().passed), failed: String(s().failed), skipped: String(s().skipped), ms: String(Math.round(s().totalMs)) })}</span>
                <Show when={s().cancelled}><span data-requests-collection-cancelled style={chipStyle}>{t('requests.coll_cancelled')}</span></Show>
              </div>
            )}
          </Show>

          <div style={sectionLabelStyle}>{t('requests.coll_items', { n: String(col().items.length) })}</div>
          <div role="list" data-requests-collection-items onDrop={onDrop} onDragOver={(e) => { if (dragFrom() !== null) e.preventDefault(); }} style={{ display: 'flex', 'flex-direction': 'column', 'min-width': '0' }}>
            <Show when={col().items.length === 0}>
              <div data-requests-collection-items-empty style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-2) 0' }}>{t('requests.coll_items_empty')}</div>
            </Show>
            <For each={col().items}>
              {(item, i) => {
                const brief = () => briefOf(item.id);
                const state = () => run()?.items[i()];
                const result = () => state()?.result;
                const names = () => brief()?.scenarios ?? [];
                const phase = () => {
                  const st = state();
                  if (!st) return null;
                  if (st.phase === 'done' && st.result) return verdictOf(st.result);
                  return st.phase === 'running' ? 'run' : 'wait';
                };
                const label = () => {
                  switch (phase()) {
                    case 'pass': return t('requests.pass');
                    case 'fail': return t('requests.fail');
                    case 'skip': return t('requests.coll_skip');
                    case 'run': return t('requests.coll_running');
                    default: return t('requests.coll_pending');
                  }
                };
                return (
                  <div
                    role="listitem"
                    data-requests-collection-item={i()}
                    data-requests-collection-item-id={item.id}
                    data-phase={phase() ?? undefined}
                    data-drop={dropMark()?.index === i() ? dropMark()?.side : undefined}
                    data-dragging={dragFrom() === i() ? '' : undefined}
                    draggable={!running()}
                    onDragStart={(e) => {
                      e.stopPropagation();
                      if (e.dataTransfer) {
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(i()));
                      }
                      setDragFrom(i());
                    }}
                    onDragEnd={clearDrag}
                    onDragOver={(e) => overItem(e, i())}
                    class="rq-hov"
                    style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', padding: '4px 0', 'border-bottom': '1px solid var(--border-subtle)', 'min-width': '0' }}
                  >
                    <div style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'min-width': '0' }}>
                      <span class="rq-act" aria-hidden="true" title={t('requests.coll_drag')} style={{ color: 'var(--text-muted)', cursor: 'grab', display: 'inline-flex', width: '10px', 'flex-shrink': '0' }}><GripIcon size={10} /></span>
                      <span class="mono" style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)', 'min-width': '18px', 'flex-shrink': '0' }}>{i() + 1}</span>
                      <button
                        type="button"
                        data-requests-collection-item-open
                        title={t('requests.coll_open_item')}
                        onClick={() => void openCollectionItem(i())}
                        style={{ flex: '1 1 120px', 'min-width': '0', display: 'flex', gap: '6px', 'align-items': 'center', background: 'none', border: 'none', cursor: 'pointer', 'text-align': 'left', padding: '0', 'font-family': 'inherit', 'font-size': 'var(--font-small)', color: brief() ? 'var(--text-primary)' : 'var(--red)' }}
                      >
                        <Show when={brief()}>
                          <span class="mono" style={{ 'font-size': 'var(--font-caption)', 'font-weight': '700', color: 'var(--text-secondary)', 'flex-shrink': '0' }}>{brief()?.method}</span>
                        </Show>
                        <span title={item.id} style={{ 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{brief()?.name || item.id}</span>
                        <Show when={folderOfId(item.id) !== ''}>
                          <span data-requests-collection-item-path class="mono" title={item.id} style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)', 'flex-shrink': '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{compactFolder(item.id)}</span>
                        </Show>
                        <Show when={!brief()}><span data-requests-collection-missing style={{ ...chipStyle, color: 'var(--red)', 'border-color': 'var(--red)' }}>{t('requests.coll_missing')}</span></Show>
                      </button>
                      <select
                        data-requests-collection-item-scenario
                        aria-label={t('requests.scenario')}
                        value={item.scenario ?? ''}
                        disabled={running()}
                        onChange={(e) => setCollectionItemScenario(i(), e.currentTarget.value || undefined)}
                        style={{ ...inputStyle, flex: '0 1 130px', 'min-width': '0', 'text-overflow': 'ellipsis' }}
                      >
                        <option value="" selected={!item.scenario}>{DEFAULT_SCENARIO}</option>
                        <For each={names()}>{(n) => <option value={n} selected={item.scenario === n}>{n}</option>}</For>
                        <Show when={item.scenario && !names().includes(item.scenario)}>
                          <option value={item.scenario} selected>{t('requests.coll_scenario_missing', { name: item.scenario ?? '' })}</option>
                        </Show>
                      </select>
                      <Show when={phase()}>
                        <span data-requests-collection-status={phase() ?? ''} style={{ ...chipStyle, 'flex-shrink': '0', color: PHASE_COLOR[phase()!], 'border-color': PHASE_COLOR[phase()!], 'font-weight': '700' }}>{label()}</span>
                      </Show>
                      <IconButton label={t('requests.coll_remove')} disabled={running()} onClick={() => removeCollectionItem(i())} attrs={{ 'data-requests-collection-remove': String(i()) }}>
                        <XIcon size={12} />
                      </IconButton>
                    </div>
                    <Show when={result() && !result()!.skipped}>
                      <div data-requests-collection-result style={{ display: 'flex', gap: '8px', 'align-items': 'center', 'padding-left': '34px', 'font-size': 'var(--font-caption)', 'min-width': '0', 'flex-wrap': 'wrap' }}>
                        <Show when={result()!.status !== undefined}>
                          <span class="mono" style={{ color: STATUS_COLOR[statusFamily(result()!.status)], 'font-weight': '700' }}>{result()!.status}</span>
                        </Show>
                        <Show when={result()!.ms !== undefined}><span class="mono" style={{ color: 'var(--text-secondary)' }}>{formatMs(result()!.ms)}</span></Show>
                        <Show when={result()!.error}>
                          <span data-requests-collection-item-error style={{ color: 'var(--red)', 'overflow-wrap': 'anywhere', 'min-width': '0' }}>{result()!.error}</span>
                        </Show>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>

          <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
            <div>
              <button type="button" data-requests-collection-add-toggle aria-expanded={picking()} disabled={running() || col().items.length >= MAX_COLLECTION_ITEMS} onClick={() => setPicking(!picking())} style={{ ...buttonStyle, display: 'inline-flex', gap: '4px', 'align-items': 'center' }}>
                <PlusIcon size={11} />{t('requests.coll_add')}
              </button>
            </div>
            <Show when={picking()}>
              <div data-requests-collection-picker style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', 'min-width': '0' }}>
                <input
                  type="search"
                  data-requests-collection-pick-filter
                  aria-label={t('requests.filter')}
                  placeholder={t('requests.filter_placeholder')}
                  value={needle()}
                  onInput={(e) => setNeedle(e.currentTarget.value)}
                  style={inputStyle}
                />
                <div style={{ 'max-height': '220px', 'overflow-y': 'auto', display: 'flex', 'flex-direction': 'column' }}>
                  <Show when={pickable().length === 0}>
                    <div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: '4px' }}>{t('requests.no_match')}</div>
                  </Show>
                  <For each={pickable()}>
                    {(b) => (
                      <button
                        type="button"
                        data-requests-collection-pick={b.id}
                        onClick={() => addCollectionItem(b.id)}
                        style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'min-width': '0', background: 'none', border: 'none', cursor: 'pointer', 'text-align': 'left', padding: '3px 4px', 'border-radius': 'var(--radius-md)', 'font-family': 'inherit', 'font-size': 'var(--font-small)', color: 'var(--text-primary)' }}
                      >
                        <span class="mono" style={{ 'font-size': 'var(--font-caption)', 'font-weight': '700', color: 'var(--text-secondary)', 'min-width': '40px', 'flex-shrink': '0' }}>{b.method}</span>
                        <span style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{b.name || b.id}</span>
                        <span class="mono" title={b.id} style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)', 'max-width': '40%', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{b.id}</span>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
};
