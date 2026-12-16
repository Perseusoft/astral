/**
 * The request list of the Requests panel (#212): folders nested up to 3 levels, collapsed per folder path, with
 * drag and drop (a request onto a folder or the top level, a request before another, a folder onto another folder
 * to move it with its subfolders, a folder before or after a sibling) and "Move to" menus for the keyboard. Rust
 * keeps the files and the order; every action is one IPC call and the list is reloaded after it (see
 * `store/requests-folders.ts`). A drop that would nest too deep, or put a folder inside itself, is refused here
 * before any IPC call (the not-allowed marker); a refusal from Rust still shows in the alert.
 *
 * A request name is the user's own text: it is rendered as a text node, clipped, never as markup.
 */

import { type Component, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { RequestBrief } from '../../lib/commands';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, FolderIcon, FolderPlusIcon, GripIcon, MoreIcon, MoveIcon, PencilIcon, TrashIcon, XIcon } from '../../lib/icons';
import {
  buildTree, depthOf, findFolderNode, flattenFolders, folderMoveRefusal, folderOfId, isOrderNoop, isValidFolder, joinPath, lastOf, MAX_DEPTH, parentOf, slugFolder, TOP,
  type FolderMoveRefusal, type FolderNode,
} from '../../lib/requests-organize';
import {
  clearOrganizeError,
  collapsedFolders,
  createFolder,
  deleteFolder,
  moveFolder,
  moveRequest,
  renameFolder,
  reorderFolder,
  requestsOrganizeError,
  toggleFolder,
} from '../../store/requests-folders';
import { openRequest, requestsBriefs, requestsDraft, requestsLoading, requestsOrder } from '../../store/requests';
import { AnchoredPopover } from './AnchoredPopover';
import { IconButton } from './IconButton';
import { buttonStyle, chipStyle, inputStyle, sectionLabelStyle } from './requests-ui';

/** Indent of each folder level, small so level 3 still fits the 270px column. */
const INDENT = '12px';
const MENU_WIDTH = 224;

type FolderDraft = { name: string; error: string };
const [drafts, setDrafts] = createSignal<Record<string, FolderDraft>>({});

/**
 * The inline "New folder" row (top level) or "New subfolder" row (`parent`), drawn in the tree like a file explorer
 * does: a compact input, a check and a cross. Enter creates, Escape cancels, leaving it empty cancels. A refusal
 * shows as a small line under the row.
 */
export const NewFolderForm: Component<{ parent?: string; onDone: () => void }> = (props) => {
  // Kept outside the row: reloading the list after a refusal rebuilds the tree, and the row with it.
  const key = () => props.parent ?? TOP;
  const name = () => drafts()[key()]?.name ?? '';
  const error = () => drafts()[key()]?.error ?? '';
  const setDraft = (next: Partial<FolderDraft>) => setDrafts({ ...drafts(), [key()]: { name: name(), error: error(), ...next } });
  const setName = (v: string) => setDraft({ name: v });
  const setError = (v: string) => setDraft({ error: v });
  const done = () => {
    const { [key()]: _gone, ...rest } = drafts();
    setDrafts(rest);
    props.onDone();
  };
  const valid = () => isValidFolder(name());
  const submit = async () => {
    if (!valid()) return;
    clearOrganizeError();
    if (await createFolder(joinPath(props.parent ?? TOP, name()))) done();
    else setError(requestsOrganizeError() ?? '');
    // The refusal is shown under the row, not twice.
    clearOrganizeError();
  };
  return (
    <div
      data-requests-new-folder-form
      data-requests-subfolder-form={props.parent}
      style={{ display: 'flex', 'flex-direction': 'column', 'min-width': '0', margin: '2px 0 4px', 'padding-left': props.parent ? INDENT : undefined }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '2px', 'min-width': '0' }}>
        <span style={{ color: 'var(--text-muted)', display: 'inline-flex', 'flex-shrink': '0', padding: '0 2px' }}><FolderIcon size={12} /></span>
        <input
          data-requests-new-folder-name
          aria-label={props.parent ? t('requests.folder_subfolder_label', { name: props.parent }) : t('requests.folder_new_label')}
          placeholder={t('requests.folder_new_placeholder')}
          value={name()}
          spellcheck={false}
          ref={(el) => queueMicrotask(() => el.focus())}
          onInput={(e) => { setName(slugFolder(e.currentTarget.value)); setError(''); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); done(); }
            else if (e.key === 'Enter') { e.preventDefault(); void submit(); }
          }}
          onBlur={() => { if (name() === '') done(); }}
          style={{ ...inputStyle, flex: '1', 'min-width': '0', padding: '2px 6px', 'font-family': 'var(--font-mono, monospace)' }}
        />
        <IconButton label={t('requests.folder_create')} disabled={!valid()} onClick={() => void submit()} attrs={{ 'data-requests-new-folder-create': '' }}>
          <CheckIcon size={12} />
        </IconButton>
        <IconButton label={t('requests.folder_new_cancel')} onClick={done} attrs={{ 'data-requests-new-folder-cancel': '' }}>
          <XIcon size={12} />
        </IconButton>
      </div>
      <Show when={error() !== ''}>
        <div role="alert" data-requests-new-folder-error style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', padding: '2px 4px', 'overflow-wrap': 'anywhere' }}>{error()}</div>
      </Show>
    </div>
  );
};

type Drag = { kind: 'request' | 'folder'; id: string };
type Drop =
  | { kind: 'request'; folder: string; before: string | null; mark: { id: string; side: 'before' | 'after' } | null; into?: boolean }
  /** A folder goes under `target` (`''`: the top level), keeping its name. */
  | { kind: 'folder-into'; target: string }
  /** A folder is reordered among its siblings: before `before`, or last. */
  | { kind: 'folder-order'; before: string | null; mark: { id: string; side: 'before' | 'after' } }
  /** The drop would break a rule: nothing is sent. */
  | { kind: 'denied'; target: string; reason: Exclude<FolderMoveRefusal, 'same'> };

const DENIED_KEY = {
  self: 'requests.drop_denied_self',
  depth: 'requests.drop_denied_depth',
  exists: 'requests.drop_denied_exists',
} as const;

export const RequestsTree: Component<{ needle: string; creatingFolder?: boolean; onCreatingDone?: () => void }> = (props) => {
  const filtering = () => props.needle.trim() !== '';
  const tree = createMemo(() => buildTree(requestsBriefs(), requestsOrder(), props.needle));
  /** Every folder path, also while a filter hides some: the targets of the move menus and the drop checks. */
  const fullTree = createMemo(() => buildTree(requestsBriefs(), requestsOrder()));
  const allFolders = createMemo(() => flattenFolders(fullTree()));

  const [drag, setDrag] = createSignal<Drag | null>(null);
  const [drop, setDrop] = createSignal<Drop | null>(null);
  const [moveMenu, setMoveMenu] = createSignal<string | null>(null);
  const [folderMenu, setFolderMenu] = createSignal<string | null>(null);
  const [renaming, setRenaming] = createSignal<string | null>(null);
  const [renameText, setRenameText] = createSignal('');
  /** The open `⋯` menu: which folder, and whether it shows the actions or the delete confirmation. */
  const [actions, setActions] = createSignal<{ path: string; view: 'main' | 'confirm'; anchor: HTMLElement } | null>(null);
  const [subfolderOf, setSubfolderOf] = createSignal<string | null>(null);

  const [topDropReady, setTopDropReady] = createSignal(false);
  const clearDrag = () => {
    setTopDropReady(false);
    setDrag(null);
    setDrop(null);
  };
  /** Where in the row the pointer is, 0 (top) to 1 (bottom). */
  const fraction = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return (e.clientY - r.top) / (r.height || 1);
  };
  const upperHalf = (e: MouseEvent) => fraction(e) < 0.5;
  const startDrag = (e: DragEvent, d: Drag) => {
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', d.id);
    }
    setDrag(d);
    // The "top level" drop box appears only after dragstart: it sits above the tree and moves every row down
    // under the pointer, and WebKit cancels a drag whose layout changes inside dragstart. That is why folders
    // below the top level (the only ones that show the box) could not be dragged.
    setTimeout(() => setTopDropReady(drag() !== null), 0);
  };
  const rowMark = (id: string) => {
    const d = drop();
    return d && d.kind === 'request' && d.mark?.id === id ? d.mark.side : undefined;
  };
  const folderMark = (path: string): 'before' | 'after' | 'into' | 'denied' | undefined => {
    const d = drop();
    if (!d) return undefined;
    if (d.kind === 'folder-order' && d.mark.id === path) return d.mark.side;
    if (d.kind === 'request' && d.into && d.folder === path) return 'into';
    if (d.kind === 'folder-into' && d.target === path) return 'into';
    if (d.kind === 'denied' && d.target === path) return 'denied';
    return undefined;
  };
  const deniedReason = (path: string): string | undefined => {
    const d = drop();
    return d && d.kind === 'denied' && d.target === path ? t(DENIED_KEY[d.reason]) : undefined;
  };

  const overRow = (e: DragEvent, folder: string, items: readonly { id: string }[], id: string) => {
    if (drag()?.kind !== 'request') return;
    e.preventDefault();
    e.stopPropagation();
    const next = items[items.findIndex((r) => r.id === id) + 1];
    if (upperHalf(e)) setDrop({ kind: 'request', folder, before: id, mark: { id, side: 'before' } });
    else setDrop({ kind: 'request', folder, before: next ? next.id : null, mark: { id, side: 'after' } });
  };
  /** A dragged folder over `target` (a folder path or the top level): into it, or not allowed. */
  const folderOver = (e: DragEvent, target: string, d: Drag) => {
    e.stopPropagation();
    const why = folderMoveRefusal(d.id, target, allFolders());
    if (why === 'same') {
      // Already there: nothing to move, and nothing to say.
      e.preventDefault();
      return setDrop(null);
    }
    if (why) {
      // Not preventDefault: the pointer shows "not allowed" and the drop never fires.
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      return setDrop({ kind: 'denied', target, reason: why });
    }
    e.preventDefault();
    setDrop({ kind: 'folder-into', target });
  };
  /**
   * Over a folder header: a request goes into the folder (last). A folder goes into it, except next to a
   * sibling: the top and bottom thirds of a sibling's header reorder, the middle nests.
   */
  const overHeader = (e: DragEvent, node: FolderNode, siblings: readonly FolderNode[]) => {
    const d = drag();
    if (!d) return;
    if (d.kind === 'request') {
      e.preventDefault();
      e.stopPropagation();
      return setDrop({ kind: 'request', folder: node.path, before: null, mark: null, into: true });
    }
    if (d.id !== node.path && parentOf(d.id) === parentOf(node.path)) {
      const f = fraction(e);
      if (f < 1 / 3 || f > 2 / 3) {
        e.preventDefault();
        e.stopPropagation();
        const next = siblings[siblings.findIndex((x) => x.path === node.path) + 1];
        return f < 1 / 3
          ? setDrop({ kind: 'folder-order', before: node.path, mark: { id: node.path, side: 'before' } })
          : setDrop({ kind: 'folder-order', before: next ? next.path : null, mark: { id: node.path, side: 'after' } });
      }
    }
    folderOver(e, node.path, d);
  };
  /** Over the empty part of a group: a request goes last in it, a folder goes into it. */
  const overGroup = (e: DragEvent, folder: string) => {
    const d = drag();
    if (!d) return;
    if (d.kind === 'folder') return folderOver(e, folder, d);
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
    if (d.kind === 'request' && dr.kind === 'request') {
      // Dropped where it already is (on its own row, or right after the row above): nothing to send.
      const there = folderOfId(dr.id) === d.folder;
      const siblings = findFolderNode(fullTree(), d.folder)?.items.map((r) => r.id) ?? [];
      if (there && isOrderNoop(siblings, dr.id, d.before)) return;
      void moveRequest(dr.id, d.folder, d.before);
    } else if (d.kind === 'folder-order' && dr.kind === 'folder') {
      const siblings = findFolderNode(fullTree(), parentOf(dr.id))?.children.map((c) => c.path) ?? [];
      if (isOrderNoop(siblings, dr.id, d.before)) return;
      void reorderFolder(dr.id, d.before);
    } else if (d.kind === 'folder-into' && dr.kind === 'folder' && folderMoveRefusal(dr.id, d.target, allFolders()) === null) void moveFolder(dr.id, d.target);
  };

  onCleanup(() => setDrafts({}));

  onMount(() => {
    const away = (e: Event) => {
      if (moveMenu() === null && folderMenu() === null && actions() === null) return;
      const el = e.target as Element | null;
      if (!el?.closest?.('[data-requests-move-menu], [data-requests-move], [data-requests-folder-move-menu], [data-requests-folder-move], [data-requests-folder-actions-menu], [data-requests-folder-menu]')) {
        setMoveMenu(null);
        setFolderMenu(null);
        setActions(null);
      }
    };
    document.addEventListener('pointerdown', away);
    onCleanup(() => {
      document.removeEventListener('pointerdown', away);
    });
  });

  /** Only the last segment is edited: the folder keeps its parent. */
  const startRename = (folder: string) => {
    setActions(null);
    setSubfolderOf(null);
    setRenameText(lastOf(folder));
    setRenaming(folder);
  };
  const commitRename = async (from: string) => {
    const name = slugFolder(renameText());
    setRenaming(null);
    if (name === '' || name === lastOf(from)) return;
    await renameFolder(from, joinPath(parentOf(from), name));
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
            onClick={() => { setFolderMenu(null); setMoveMenu(moveMenu() === rp.id ? null : rp.id); }}
            attrs={{ 'data-requests-move': rp.id, 'aria-haspopup': 'menu', 'aria-expanded': String(moveMenu() === rp.id) }}
          >
            <MoveIcon size={13} />
          </IconButton>
        </span>
      </div>
    );
  };

  /** The "Move to" menu of a request (`folder` false) or of a folder: every valid target, indented by level. */
  const MoveMenu: Component<{ id: string; folder: boolean }> = (mp) => {
    const targets = () =>
      mp.folder
        ? [TOP, ...allFolders()].filter((f) => folderMoveRefusal(mp.id, f, allFolders()) === null)
        : [TOP, ...allFolders()].filter((f) => f !== folderOfId(mp.id));
    const close = () => (mp.folder ? setFolderMenu(null) : setMoveMenu(null));
    const attr = mp.folder ? 'data-requests-folder-move-item' : 'data-requests-move-item';
    return (
      <div
        role="menu"
        aria-label={mp.folder ? t('requests.folder_move_menu') : t('requests.move_menu')}
        {...(mp.folder ? { 'data-requests-folder-move-menu': mp.id } : { 'data-requests-move-menu': '' })}
        onKeyDown={(e) => { if (e.key === 'Escape') close(); }}
        style={{ display: 'flex', 'flex-direction': 'column', margin: '0 0 2px 18px', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)', background: 'var(--surface-1)', padding: '2px', 'min-width': '0' }}
      >
        <For each={targets()}>
          {(f, i) => (
            <button
              type="button"
              role="menuitem"
              {...{ [attr]: f === TOP ? '(top)' : f }}
              title={f === TOP ? undefined : f}
              ref={(el) => { if (i() === 0) queueMicrotask(() => el.focus()); }}
              onClick={() => { close(); void (mp.folder ? moveFolder(mp.id, f) : moveRequest(mp.id, f)); }}
              style={{ background: 'transparent', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)', padding: '4px 8px', 'padding-left': `${8 + Math.max(0, depthOf(f) - 1) * 12}px`, 'text-align': 'left', 'border-radius': 'var(--radius-md)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}
            >
              {f === TOP ? t('requests.move_top') : lastOf(f)}
            </button>
          )}
        </For>
        <Show when={targets().length === 0}>
          <div style={{ padding: '4px 8px', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.move_none')}</div>
        </Show>
      </div>
    );
  };

  const FolderView: Component<{ node: FolderNode; siblings: readonly FolderNode[] }> = (p) => {
    const path = () => p.node.path;
    const open = () => filtering() || !collapsedFolders().has(path());
    const canNest = () => p.node.depth < MAX_DEPTH;
    return (
      <div
        role="group"
        data-requests-folder={path()}
        data-requests-depth={p.node.depth}
        onDragOver={(e) => overGroup(e, path())}
        style={{ 'min-width': '0' }}
      >
        <div
          data-requests-folder-head={path()}
          data-drop={folderMark(path())}
          data-dragging={drag()?.kind === 'folder' && drag()?.id === path() ? '' : undefined}
          title={deniedReason(path())}
          draggable={renaming() !== path()}
          class="rq-hov"
          onDragStart={(e) => startDrag(e, { kind: 'folder', id: path() })}
          onDragEnd={clearDrag}
          onDragOver={(e) => overHeader(e, p.node, p.siblings)}
          style={{ display: 'flex', 'align-items': 'center', gap: '2px', 'min-width': '0', padding: '4px 0 2px', 'border-radius': 'var(--radius-md)' }}
        >
          <span class="rq-act" aria-hidden="true" title={t('requests.folder_drag')} style={{ color: 'var(--text-muted)', cursor: 'grab', display: 'inline-flex', 'flex-shrink': '0', width: '10px' }}>
            <GripIcon size={10} />
          </span>
          <Show
            when={renaming() === path()}
            fallback={
              <button
                type="button"
                data-requests-folder-toggle={path()}
                aria-expanded={open()}
                title={t('requests.folder_toggle', { name: path() })}
                onClick={() => toggleFolder(path())}
                style={{ ...sectionLabelStyle, display: 'flex', 'align-items': 'center', gap: '4px', flex: '1', 'min-width': '0', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', 'font-family': 'inherit', padding: '0', 'text-align': 'left' }}
              >
                {open() ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
                <FolderIcon size={12} />
                <span data-requests-folder-name style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'text-transform': 'none', 'letter-spacing': '0', 'font-size': 'var(--font-small)' }}>{p.node.name}</span>
              </button>
            }
          >
            <input
              data-requests-folder-rename-input
              aria-label={t('requests.folder_rename_label', { name: path() })}
              value={renameText()}
              spellcheck={false}
              ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
              onInput={(e) => setRenameText(slugFolder(e.currentTarget.value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void commitRename(path()); }
                else if (e.key === 'Escape') setRenaming(null);
              }}
              onBlur={() => setRenaming(null)}
              style={{ ...inputStyle, flex: '1', 'min-width': '0', 'font-family': 'var(--font-mono, monospace)' }}
            />
          </Show>
          <span class="rq-act" data-open={actions()?.path === path() ? '' : undefined} style={{ display: 'inline-flex', 'flex-shrink': '0' }}>
            <IconButton
              label={t('requests.folder_actions')}
              onClick={(e) => {
                if (actions()?.path === path()) return setActions(null);
                const anchor = e.currentTarget as HTMLElement;
                setMoveMenu(null);
                setFolderMenu(null);
                setActions({ path: path(), view: 'main', anchor });
              }}
              attrs={{ 'data-requests-folder-menu': path(), 'aria-haspopup': 'menu', 'aria-expanded': String(actions()?.path === path()) }}
            >
              <MoreIcon size={14} />
            </IconButton>
          </span>
          <span data-requests-folder-count style={{ ...chipStyle, 'flex-shrink': '0', 'margin-left': '2px' }}>{p.node.count}</span>
        </div>
        <Show when={actions()?.path === path()}>
          <AnchoredPopover
            anchor={actions()!.anchor}
            role="menu"
            label={t('requests.folder_actions')}
            width={MENU_WIDTH}
            attrs={{ 'data-requests-folder-actions-menu': path() }}
            onClose={() => setActions(null)}
          >
            <Show
              when={actions()!.view === 'main'}
              fallback={
                <div data-requests-folder-delete-confirm role="alertdialog" style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', padding: 'var(--space-2)', 'font-size': 'var(--font-small)', 'min-width': '0' }}>
                  <span style={{ 'overflow-wrap': 'anywhere' }}>
                    {p.node.count === 0
                      ? t(p.node.children.length > 0 ? 'requests.folder_delete_empty_tree' : 'requests.folder_delete_empty', { name: path() })
                      : t('requests.folder_delete_full', { name: path(), n: String(p.node.count) })}
                  </span>
                  <div style={{ display: 'flex', gap: '4px', 'flex-wrap': 'wrap' }}>
                    <button
                      type="button"
                      data-requests-folder-delete-yes
                      ref={(el) => queueMicrotask(() => el.focus())}
                      onClick={async () => { setActions(null); await deleteFolder(path(), p.node.count > 0); }}
                      style={{ ...buttonStyle, background: 'var(--red)', color: '#fff', 'border-color': 'var(--red)', 'white-space': 'normal', 'text-align': 'left' }}
                    >
                      {p.node.count === 0 ? t('requests.delete') : t('requests.folder_delete_with', { n: String(p.node.count) })}
                    </button>
                    <button type="button" data-requests-folder-delete-no onClick={() => setActions(null)} style={buttonStyle}>{t('requests.cancel')}</button>
                  </div>
                </div>
              }
            >
              <button
                type="button"
                role="menuitem"
                class="rq-mi"
                data-requests-folder-subfolder={path()}
                disabled={!canNest()}
                title={canNest() ? undefined : t('requests.folder_max_depth')}
                ref={(el) => queueMicrotask(() => { if (!el.disabled) el.focus(); })}
                onClick={() => { setActions(null); setRenaming(null); setSubfolderOf(subfolderOf() === path() ? null : path()); }}
              >
                <FolderPlusIcon size={12} />
                <span class="rq-mi-text">{t('requests.folder_subfolder')}</span>
                <Show when={!canNest()}><span class="rq-mi-note">{t('requests.folder_max_depth')}</span></Show>
              </button>
              <button type="button" role="menuitem" class="rq-mi" data-requests-folder-rename={path()} onClick={() => { setActions(null); startRename(path()); }}>
                <PencilIcon size={12} /><span class="rq-mi-text">{t('requests.folder_rename')}</span>
              </button>
              <button type="button" role="menuitem" class="rq-mi" data-requests-folder-move={path()} onClick={() => { setActions(null); setMoveMenu(null); setFolderMenu(path()); }}>
                <MoveIcon size={12} /><span class="rq-mi-text">{t('requests.folder_move')}</span>
              </button>
              <button type="button" role="menuitem" class="rq-mi" data-danger="" data-requests-folder-delete={path()} onClick={() => setActions({ ...actions()!, view: 'confirm' })}>
                <TrashIcon size={12} /><span class="rq-mi-text">{t('requests.folder_delete')}</span>
              </button>
            </Show>
          </AnchoredPopover>
        </Show>
        <Show when={folderMenu() === path()}><MoveMenu id={path()} folder={true} /></Show>
        <Show when={subfolderOf() === path()}>
          <NewFolderForm
            parent={path()}
            onDone={() => {
              setSubfolderOf(null);
              if (collapsedFolders().has(path())) toggleFolder(path());
            }}
          />
        </Show>
        <Show when={open()}>
          <div data-requests-folder-body style={{ 'padding-left': INDENT, 'min-width': '0' }}>
            <For each={p.node.items}>
              {(r) => (
                <>
                  <Row brief={r} folder={path()} items={p.node.items} />
                  <Show when={moveMenu() === r.id}><MoveMenu id={r.id} folder={false} /></Show>
                </>
              )}
            </For>
            <For each={p.node.children}>{(c) => <FolderView node={c} siblings={p.node.children} />}</For>
            <Show when={p.node.items.length === 0 && p.node.children.length === 0}>
              <div data-requests-folder-empty style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-caption)', padding: '2px 4px 4px 8px' }}>{t('requests.folder_empty')}</div>
            </Show>
          </div>
        </Show>
      </div>
    );
  };

  /** While something is dragged to the top level, show where: always for a folder from a folder, for a request when nothing sits there. */
  const showTopDrop = () => {
    const d = drag();
    if (!d || !topDropReady()) return false;
    return d.kind === 'folder' ? parentOf(d.id) !== TOP : tree().items.length === 0;
  };

  return (
    <div
      role="tree"
      data-requests-tree
      onDrop={onDrop}
      onDragOver={(e) => {
        // The blank part of the list is the top level for a dragged folder.
        const d = drag();
        if (!d) return;
        if (d.kind === 'folder') folderOver(e, TOP, d);
        else e.preventDefault();
      }}
      style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', 'overflow-x': 'hidden', padding: '0 var(--space-2)' }}
    >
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
      <Show when={requestsBriefs().length > 0 && tree().items.length === 0 && tree().children.length === 0}>
        <div data-requests-no-match style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-2)' }}>{t('requests.no_match')}</div>
      </Show>

      <Show when={props.creatingFolder}>
        <NewFolderForm onDone={() => props.onCreatingDone?.()} />
      </Show>

      <Show when={showTopDrop()}>
        <div
          data-requests-top-drop
          data-drop={folderMark(TOP)}
          onDragOver={(e) => overGroup(e, TOP)}
          style={{ padding: '6px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'border-radius': 'var(--radius-md)', border: '1px dashed var(--border)', 'margin-bottom': '4px' }}
        >
          {t('requests.drop_top')}
        </div>
      </Show>

      <Show when={tree().items.length > 0}>
        <div role="group" data-requests-folder="" onDragOver={(e) => overGroup(e, TOP)} style={{ 'min-width': '0' }}>
          <For each={tree().items}>
            {(r) => (
              <>
                <Row brief={r} folder={TOP} items={tree().items} />
                <Show when={moveMenu() === r.id}><MoveMenu id={r.id} folder={false} /></Show>
              </>
            )}
          </For>
        </div>
      </Show>
      <For each={tree().children}>{(c) => <FolderView node={c} siblings={tree().children} />}</For>
    </div>
  );
};
