/**
 * The request list of the Requests panel (#212): folders the user arranges, collapsed per folder, with drag and
 * drop (a request onto a folder or the top level, a request before another, a folder before another) and a
 * "Move to folder" menu for the keyboard. Rust keeps the files and the order; every action is one IPC call and
 * the list is reloaded after it (see `store/requests-folders.ts`).
 *
 * A request name is the user's own text: it is rendered as a text node, clipped, never as markup.
 */

import { type Component, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { RequestBrief } from '../../lib/commands';
import { ChevronDownIcon, ChevronRightIcon, FolderIcon, GripIcon, MoveIcon, PencilIcon, TrashIcon } from '../../lib/icons';
import { arrangeList, folderCount, isValidFolder, slugFolder, TOP } from '../../lib/requests-organize';
import {
  clearOrganizeError,
  collapsedFolders,
  createFolder,
  deleteFolder,
  moveRequest,
  renameFolder,
  reorderFolder,
  requestsOrganizeError,
  toggleFolder,
} from '../../store/requests-folders';
import { openRequest, requestsBriefs, requestsDraft, requestsLoading, requestsOrder } from '../../store/requests';
import { IconButton } from './IconButton';
import { buttonStyle, chipStyle, inputStyle, primaryButtonStyle, sectionLabelStyle } from './requests-ui';

/** The "New folder" form, shown under the list toolbar. */
export const NewFolderForm: Component<{ onDone: () => void }> = (props) => {
  const [name, setName] = createSignal('');
  const valid = () => isValidFolder(name());
  const submit = async () => {
    if (!valid()) return;
    if (await createFolder(name())) props.onDone();
  };
  return (
    <form
      data-requests-new-folder-form
      style={{ display: 'flex', gap: '4px', 'min-width': '0' }}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <input
        data-requests-new-folder-name
        aria-label={t('requests.folder_new_label')}
        placeholder={t('requests.folder_new_placeholder')}
        value={name()}
        spellcheck={false}
        ref={(el) => queueMicrotask(() => el.focus())}
        onInput={(e) => setName(slugFolder(e.currentTarget.value))}
        onKeyDown={(e) => { if (e.key === 'Escape') props.onDone(); }}
        style={{ ...inputStyle, flex: '1', 'font-family': 'var(--font-mono, monospace)' }}
      />
      <button type="submit" data-requests-new-folder-create disabled={!valid()} style={primaryButtonStyle}>{t('requests.folder_create')}</button>
    </form>
  );
};

type Drag = { kind: 'request' | 'folder'; id: string };
type Drop =
  | { kind: 'request'; folder: string; before: string | null; mark: { id: string; side: 'before' | 'after' } | null; into?: boolean }
  | { kind: 'folder'; before: string | null; mark: { id: string; side: 'before' | 'after' } };

export const RequestsTree: Component<{ needle: string }> = (props) => {
  const filtering = () => props.needle.trim() !== '';
  const groups = createMemo(() => arrangeList(requestsBriefs(), requestsOrder(), props.needle));
  const folderNames = () => groups().filter((g) => g.folder !== TOP).map((g) => g.folder);
  /** Every folder, also while a filter hides some: the targets of the move menu. */
  const allFolders = () => arrangeList(requestsBriefs(), requestsOrder()).filter((g) => g.folder !== TOP).map((g) => g.folder);

  const [drag, setDrag] = createSignal<Drag | null>(null);
  const [drop, setDrop] = createSignal<Drop | null>(null);
  const [moveMenu, setMoveMenu] = createSignal<string | null>(null);
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [renameText, setRenameText] = createSignal('');
  const [deleting, setDeleting] = createSignal<string | null>(null);

  const clearDrag = () => {
    setDrag(null);
    setDrop(null);
  };
  const upperHalf = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  };
  const startDrag = (e: DragEvent, d: Drag) => {
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', d.id);
    }
    setDrag(d);
  };
  const rowMark = (id: string) => {
    const d = drop();
    return d && d.kind === 'request' && d.mark?.id === id ? d.mark.side : undefined;
  };
  const folderMark = (name: string): 'before' | 'after' | 'into' | undefined => {
    const d = drop();
    if (!d) return undefined;
    if (d.kind === 'folder' && d.mark.id === name) return d.mark.side;
    if (d.kind === 'request' && d.into && d.folder === name) return 'into';
    return undefined;
  };

  const overRow = (e: DragEvent, folder: string, items: readonly { id: string }[], id: string) => {
    if (drag()?.kind !== 'request') return;
    e.preventDefault();
    e.stopPropagation();
    const next = items[items.findIndex((r) => r.id === id) + 1];
    if (upperHalf(e)) setDrop({ kind: 'request', folder, before: id, mark: { id, side: 'before' } });
    else setDrop({ kind: 'request', folder, before: next ? next.id : null, mark: { id, side: 'after' } });
  };
  /** Over a folder header: a request goes into the folder (last); a folder goes before or after it. */
  const overHeader = (e: DragEvent, folder: string) => {
    const d = drag();
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    if (d.kind === 'request') {
      setDrop({ kind: 'request', folder, before: null, mark: null, into: true });
      return;
    }
    if (d.id === folder) return setDrop(null);
    const names = folderNames();
    const next = names[names.indexOf(folder) + 1];
    if (upperHalf(e)) setDrop({ kind: 'folder', before: folder, mark: { id: folder, side: 'before' } });
    else setDrop({ kind: 'folder', before: next ?? null, mark: { id: folder, side: 'after' } });
  };
  /** Over the empty part of a group: a request goes last in it. */
  const overGroup = (e: DragEvent, folder: string) => {
    if (drag()?.kind !== 'request') return;
    e.preventDefault();
    e.stopPropagation();
    setDrop({ kind: 'request', folder, before: null, mark: null, into: true });
  };
  const onDrop = (e: DragEvent) => {
    const d = drop();
    const dr = drag();
    clearDrag();
    if (!d || !dr) return;
    e.preventDefault();
    if (d.kind === 'request' && dr.kind === 'request') void moveRequest(dr.id, d.folder, d.before === dr.id ? null : d.before);
    else if (d.kind === 'folder' && dr.kind === 'folder' && d.before !== dr.id) void reorderFolder(dr.id, d.before);
  };

  onMount(() => {
    const away = (e: Event) => {
      if (moveMenu() === null) return;
      const el = e.target as Element | null;
      if (!el?.closest?.('[data-requests-move-menu], [data-requests-move]')) setMoveMenu(null);
    };
    document.addEventListener('pointerdown', away);
    onCleanup(() => document.removeEventListener('pointerdown', away));
  });

  const startRename = (folder: string) => {
    setDeleting(null);
    setRenameText(folder);
    setRenaming(folder);
  };
  const commitRename = async (from: string) => {
    const to = slugFolder(renameText());
    setRenaming(null);
    if (to === '' || to === from) return;
    await renameFolder(from, to);
  };

  const Row: Component<{ brief: RequestBrief; folder: string; items: readonly { id: string }[] }> = (props) => {
    const rp = { get id() { return props.brief.id; }, get folder() { return props.folder; }, get items() { return props.items; } };
    const r = () => props.brief;
    const count = () => r().scenarios?.length ?? 0;
    return (
      <div
        data-requests-row={rp.id}
        data-drop={rowMark(rp.id)}
        data-dragging={drag()?.kind === 'request' && drag()?.id === rp.id ? '' : undefined}
        draggable={true}
        class="rq-hov"
        onDragStart={(e) => startDrag(e, { kind: 'request', id: rp.id })}
        onDragEnd={clearDrag}
        onDragOver={(e) => overRow(e, rp.folder, rp.items, rp.id)}
        style={{ display: 'flex', 'align-items': 'center', gap: '2px', 'min-width': '0', 'border-radius': 'var(--radius-md)' }}
      >
        <button
          type="button"
          role="treeitem"
          data-requests-item={rp.id}
          aria-selected={requestsDraft().id === rp.id}
          title={r().error ? r().error : r().summary}
          disabled={!!r().error}
          onClick={() => void openRequest(rp.id)}
          style={{
            display: 'flex', gap: '6px', 'align-items': 'center', flex: '1', 'min-width': '0', 'text-align': 'left', padding: '4px 6px',
            background: requestsDraft().id === rp.id ? 'var(--accent-bg)' : 'none', border: 'none', 'border-radius': 'var(--radius-md)',
            cursor: r().error ? 'default' : 'pointer', color: r().error ? 'var(--red)' : 'var(--text-primary)', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
          }}
        >
          <Show when={!r().error}>
            <span class="mono" style={{ 'font-size': 'var(--font-caption)', 'font-weight': '700', color: 'var(--text-secondary)', 'min-width': '40px', 'flex-shrink': '0' }}>{r().method}</span>
          </Show>
          <span style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{r().name || rp.id}</span>
          <Show when={count() > 0}>
            <span data-requests-scenario-count title={t('requests.scenario_count_hint', { names: (r().scenarios ?? []).join(', ') })} style={{ ...chipStyle, 'flex-shrink': '0' }}>{count()}</span>
          </Show>
        </button>
        <span class="rq-act">
          <IconButton
            label={t('requests.move_to')}
            title={t('requests.move_to')}
            onClick={() => setMoveMenu(moveMenu() === rp.id ? null : rp.id)}
            attrs={{ 'data-requests-move': rp.id, 'aria-haspopup': 'menu', 'aria-expanded': String(moveMenu() === rp.id) }}
          >
            <MoveIcon size={13} />
          </IconButton>
        </span>
      </div>
    );
  };

  const MoveMenu: Component<{ id: string }> = (mp) => {
    const targets = () => ['', ...allFolders()].filter((f) => f !== (mp.id.includes('/') ? mp.id.slice(0, mp.id.indexOf('/')) : ''));
    return (
      <div
        role="menu"
        aria-label={t('requests.move_menu')}
        data-requests-move-menu
        onKeyDown={(e) => { if (e.key === 'Escape') setMoveMenu(null); }}
        style={{ display: 'flex', 'flex-direction': 'column', margin: '0 0 2px 18px', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)', background: 'var(--surface-1)', padding: '2px', 'min-width': '0' }}
      >
        <For each={targets()}>
          {(f, i) => (
            <button
              type="button"
              role="menuitem"
              data-requests-move-item={f === '' ? '(top)' : f}
              ref={(el) => { if (i() === 0) queueMicrotask(() => el.focus()); }}
              onClick={() => { setMoveMenu(null); void moveRequest(mp.id, f); }}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', padding: '4px 8px', 'text-align': 'left', 'border-radius': 'var(--radius-md)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}
            >
              {f === '' ? t('requests.move_top') : f}
            </button>
          )}
        </For>
        <Show when={targets().length === 0}>
          <div style={{ padding: '4px 8px', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.move_none')}</div>
        </Show>
      </div>
    );
  };

  return (
    <div role="tree" data-requests-tree onDrop={onDrop} onDragOver={(e) => { if (drag()) e.preventDefault(); }} style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', 'overflow-x': 'hidden', padding: '0 var(--space-2)' }}>
      <Show when={requestsOrganizeError()}>
        <div role="alert" data-requests-organize-error style={{ display: 'flex', gap: '4px', 'align-items': 'flex-start', color: 'var(--red)', 'font-size': 'var(--font-caption)', padding: '2px 0 6px', 'min-width': '0' }}>
          <span style={{ flex: '1', 'min-width': '0', 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>{requestsOrganizeError()}</span>
          <button type="button" data-requests-organize-error-dismiss aria-label={t('requests.dismiss')} onClick={clearOrganizeError} style={{ ...buttonStyle, padding: '0 6px' }}>×</button>
        </div>
      </Show>
      <Show when={requestsLoading() && requestsBriefs().length === 0}>
        <div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-2)' }}>{t('requests.loading')}</div>
      </Show>
      <Show when={!requestsLoading() && requestsBriefs().length === 0 && allFolders().length === 0}>
        <div data-requests-empty style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-2)' }}>{t('requests.empty')}</div>
      </Show>
      <Show when={requestsBriefs().length > 0 && groups().length === 0}>
        <div data-requests-no-match style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-2)' }}>{t('requests.no_match')}</div>
      </Show>

      {/* While a request is dragged, the top level is always a target, even when nothing sits there. */}
      <Show when={drag()?.kind === 'request' && !groups().some((g) => g.folder === TOP)}>
        <div
          data-requests-top-drop
          data-drop={folderMark(TOP)}
          onDragOver={(e) => overGroup(e, TOP)}
          style={{ padding: '6px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'border-radius': 'var(--radius-md)', border: '1px dashed var(--border)', 'margin-bottom': '4px' }}
        >
          {t('requests.drop_top')}
        </div>
      </Show>

      <For each={groups()}>
        {(g) => (
          <div
            role="group"
            data-requests-folder={g.folder}
            onDragOver={(e) => overGroup(e, g.folder)}
            style={{ 'min-width': '0' }}
          >
            <Show when={g.folder !== TOP}>
              <div
                data-requests-folder-head={g.folder}
                data-drop={folderMark(g.folder)}
                data-dragging={drag()?.kind === 'folder' && drag()?.id === g.folder ? '' : undefined}
                draggable={renaming() !== g.folder}
                class="rq-hov"
                onDragStart={(e) => startDrag(e, { kind: 'folder', id: g.folder })}
                onDragEnd={clearDrag}
                onDragOver={(e) => overHeader(e, g.folder)}
                style={{ display: 'flex', 'align-items': 'center', gap: '2px', 'min-width': '0', padding: '4px 0 2px', 'border-radius': 'var(--radius-md)' }}
              >
                <span class="rq-act" aria-hidden="true" title={t('requests.folder_drag')} style={{ color: 'var(--text-muted)', cursor: 'grab', display: 'inline-flex', 'flex-shrink': '0', width: '10px' }}>
                  <GripIcon size={10} />
                </span>
                <Show
                  when={renaming() === g.folder}
                  fallback={
                    <button
                      type="button"
                      data-requests-folder-toggle={g.folder}
                      aria-expanded={filtering() || !collapsedFolders().has(g.folder)}
                      title={t('requests.folder_toggle', { name: g.folder })}
                      onClick={() => toggleFolder(g.folder)}
                      style={{ ...sectionLabelStyle, display: 'flex', 'align-items': 'center', gap: '4px', flex: '1', 'min-width': '0', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', 'font-family': 'inherit', padding: '0', 'text-align': 'left' }}
                    >
                      {filtering() || !collapsedFolders().has(g.folder) ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                      <FolderIcon size={12} />
                      <span data-requests-folder-name style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'text-transform': 'none', 'letter-spacing': '0', 'font-size': 'var(--font-small)' }}>{g.folder}</span>
                      <span data-requests-folder-count style={{ ...chipStyle, 'flex-shrink': '0' }}>{folderCount(requestsBriefs(), g.folder)}</span>
                    </button>
                  }
                >
                  <input
                    data-requests-folder-rename-input
                    aria-label={t('requests.folder_rename_label', { name: g.folder })}
                    value={renameText()}
                    spellcheck={false}
                    ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                    onInput={(e) => setRenameText(slugFolder(e.currentTarget.value))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); void commitRename(g.folder); }
                      else if (e.key === 'Escape') setRenaming(null);
                    }}
                    onBlur={() => setRenaming(null)}
                    style={{ ...inputStyle, flex: '1', 'font-family': 'var(--font-mono, monospace)' }}
                  />
                </Show>
                <span class="rq-act" style={{ display: 'inline-flex', 'flex-shrink': '0' }}>
                  <IconButton label={t('requests.folder_rename')} onClick={() => startRename(g.folder)} attrs={{ 'data-requests-folder-rename': g.folder }}>
                    <PencilIcon size={12} />
                  </IconButton>
                  <IconButton label={t('requests.folder_delete')} danger onClick={() => { setRenaming(null); setDeleting(deleting() === g.folder ? null : g.folder); }} attrs={{ 'data-requests-folder-delete': g.folder }}>
                    <TrashIcon size={12} />
                  </IconButton>
                </span>
              </div>
              <Show when={deleting() === g.folder}>
                {(() => {
                  const n = () => folderCount(requestsBriefs(), g.folder);
                  return (
                    <div data-requests-folder-delete-confirm role="alertdialog" style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', border: '1px solid var(--red)', 'border-radius': 'var(--radius-md)', padding: 'var(--space-2)', 'margin-bottom': '4px', 'font-size': 'var(--font-small)', 'min-width': '0' }}>
                      <span style={{ 'overflow-wrap': 'anywhere' }}>{n() === 0 ? t('requests.folder_delete_empty', { name: g.folder }) : t('requests.folder_delete_full', { name: g.folder, n: String(n()) })}</span>
                      <div style={{ display: 'flex', gap: '4px', 'flex-wrap': 'wrap' }}>
                        <button
                          type="button"
                          data-requests-folder-delete-yes
                          onClick={async () => { setDeleting(null); await deleteFolder(g.folder, n() > 0); }}
                          style={{ ...buttonStyle, background: 'var(--red)', color: '#fff', 'border-color': 'var(--red)', 'white-space': 'normal', 'text-align': 'left' }}
                        >
                          {n() === 0 ? t('requests.delete') : t('requests.folder_delete_with', { n: String(n()) })}
                        </button>
                        <button type="button" data-requests-folder-delete-no onClick={() => setDeleting(null)} style={buttonStyle}>{t('requests.cancel')}</button>
                      </div>
                    </div>
                  );
                })()}
              </Show>
            </Show>
            <Show when={g.folder === TOP || filtering() || !collapsedFolders().has(g.folder)}>
              <For each={g.items}>
                {(r) => (
                  <>
                    <Row brief={r} folder={g.folder} items={g.items} />
                    <Show when={moveMenu() === r.id}><MoveMenu id={r.id} /></Show>
                  </>
                )}
              </For>
              <Show when={g.folder !== TOP && g.items.length === 0}>
                <div data-requests-folder-empty style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)', padding: '2px 4px 4px 18px' }}>{t('requests.folder_empty')}</div>
              </Show>
            </Show>
          </div>
        )}
      </For>
    </div>
  );
};
