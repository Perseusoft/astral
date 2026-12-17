/**
 * The Save dialog of the request editor (#212): a compact popover under the Save button, in the way Postman
 * saves a request. A name, a "Save to" picker with the project's folders (nested, collapsible, filterable), an
 * inline "New folder" under the selected one, and Save / Cancel. It is used by "Save as…" and by Save on a
 * request that has no file yet; Save on a saved request writes in place and never opens it.
 *
 * The folder starts as the open request's folder, or else the last one saved to (remembered per project in
 * localStorage; a missing or refusing storage only forgets it). Refusals (a name that collides, an invalid
 * folder name) show inside the dialog, under the field they belong to.
 */

import { type Component, For, Show, createMemo, createSignal } from 'solid-js';

import { t } from '../../i18n';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, FolderIcon, FolderPlusIcon, XIcon } from '../../lib/icons';
import { buildTree, depthOf, flattenFolders, folderOfId, isValidFolder, joinPath, MAX_DEPTH, parentOf, slugFolder, TOP, type FolderNode } from '../../lib/requests-organize';
import { clearRequestsSaveError, requestsBriefs, requestsDraft, requestsOrder, requestsProjectRoot, requestsSaveError, saveDraft } from '../../store/requests';
import { clearOrganizeError, createFolder, requestsOrganizeError } from '../../store/requests-folders';
import { AnchoredPopover } from './AnchoredPopover';
import { buttonStyle, inputStyle, monoInputStyle, primaryButtonStyle, sectionLabelStyle } from './requests-ui';

const WIDTH = 300;
/** Past this many folders the filter box shows. */
const FILTER_FROM = 8;

const lastKey = () => `astral.requests.saveFolder.${requestsProjectRoot() ?? ''}`;
function readLast(): string {
  try {
    return localStorage.getItem(lastKey()) ?? TOP;
  } catch {
    return TOP;
  }
}
function writeLast(folder: string): void {
  try {
    localStorage.setItem(lastKey(), folder);
  } catch {
    /* storage refused: the next dialog starts at the open request's folder */
  }
}

/** `auth/admin` as `auth › admin`; the top level has its own label. */
export const breadcrumb = (folder: string): string => (folder === TOP ? t('requests.save_top') : folder.split('/').join(' › '));

export const RequestSaveDialog: Component<{ anchor: HTMLElement; onClose: () => void }> = (props) => {
  const tree = createMemo(() => buildTree(requestsBriefs(), requestsOrder()));
  const all = createMemo(() => flattenFolders(tree()));
  const start = () => {
    const open = requestsDraft().id;
    const wanted = open ? folderOfId(open) : readLast();
    return wanted === TOP || all().includes(wanted) ? wanted : TOP;
  };
  const [name, setName] = createSignal(requestsDraft().name);
  const [sel, setSel] = createSignal(start());
  const [needle, setNeedle] = createSignal('');
  const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = createSignal(false);
  const [newName, setNewName] = createSignal('');
  const [folderError, setFolderError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  clearRequestsSaveError();

  const filter = () => needle().trim().toLowerCase();
  const matches = (n: FolderNode): boolean => filter() === '' || n.path.includes(filter()) || n.children.some(matches);
  const canNest = () => depthOf(sel()) < MAX_DEPTH;
  const toggle = (path: string) => {
    const next = new Set(collapsed());
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setCollapsed(next);
  };

  const save = async () => {
    const n = name().trim();
    if (n === '' || busy()) return;
    setBusy(true);
    try {
      if (await saveDraft({ name: n, folder: sel(), asNew: true })) {
        writeLast(sel());
        props.onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const submitFolder = async () => {
    const leaf = newName();
    if (!isValidFolder(leaf) || !canNest()) return;
    const path = joinPath(sel(), leaf);
    clearOrganizeError();
    if (await createFolder(path)) {
      setSel(path);
      setCreating(false);
      setNewName('');
      setFolderError('');
      // Its ancestors are open, so the new folder is visible.
      const next = new Set(collapsed());
      for (let p = parentOf(path); p !== TOP; p = parentOf(p)) next.delete(p);
      setCollapsed(next);
    } else {
      setFolderError(requestsOrganizeError() ?? '');
    }
    clearOrganizeError();
  };

  const FolderRow: Component<{ node: FolderNode }> = (p) => {
    const shut = () => filter() === '' && collapsed().has(p.node.path);
    return (
      <Show when={matches(p.node)}>
        <div style={{ display: 'flex', 'align-items': 'center', 'padding-left': `${(p.node.depth - 1) * 14}px` }}>
          <Show
            when={p.node.children.length > 0}
            fallback={<span style={{ width: '18px', 'flex-shrink': '0' }} />}
          >
            <button
              type="button"
              data-requests-save-toggle={p.node.path}
              aria-label={t('requests.folder_toggle', { name: p.node.path })}
              aria-expanded={!shut()}
              onClick={() => toggle(p.node.path)}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '0 2px', display: 'inline-flex', 'flex-shrink': '0' }}
            >
              {shut() ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
            </button>
          </Show>
          <FolderButton path={p.node.path} label={p.node.name} />
        </div>
        <Show when={!shut()}>
          <For each={p.node.children}>{(c) => <FolderRow node={c} />}</For>
        </Show>
      </Show>
    );
  };

  const FolderButton: Component<{ path: string; label: string }> = (p) => (
    <button
      type="button"
      role="treeitem"
      data-requests-save-folder={p.path === TOP ? '(top)' : p.path}
      aria-selected={sel() === p.path}
      title={p.path === TOP ? undefined : p.path}
      onClick={() => setSel(p.path)}
      style={{
        display: 'flex', 'align-items': 'center', gap: '5px', flex: '1', 'min-width': '0', 'text-align': 'left', padding: '3px 6px',
        background: sel() === p.path ? 'var(--accent-bg)' : 'transparent', border: 'none', 'border-radius': 'var(--radius-md)',
        color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
      }}
    >
      <FolderIcon size={12} />
      <span style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{p.label}</span>
    </button>
  );

  return (
    <AnchoredPopover
      anchor={props.anchor}
      role="dialog"
      label={t('requests.save_dialog_title')}
      width={WIDTH}
      trapFocus
      attrs={{ 'data-requests-save-dialog': '' }}
      onClose={props.onClose}
    >
      <form
        onSubmit={(e) => { e.preventDefault(); void save(); }}
        style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)', padding: 'var(--space-2)', 'min-width': '0' }}
      >
        <div style={{ 'font-weight': '600', 'font-size': 'var(--font-body)' }}>{t('requests.save_dialog_title')}</div>
        <input
          data-requests-as-name
          aria-label={t('requests.name')}
          placeholder={t('requests.name_placeholder')}
          value={name()}
          spellcheck={false}
          ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
          onInput={(e) => { setName(e.currentTarget.value); clearRequestsSaveError(); }}
          style={{ ...inputStyle, width: '100%' }}
        />

        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'min-width': '0' }}>
          <div style={{ display: 'flex', 'align-items': 'baseline', gap: '6px', 'min-width': '0' }}>
            <span style={sectionLabelStyle}>{t('requests.save_to')}</span>
            <span data-requests-save-breadcrumb aria-label={t('requests.save_selected')} class="mono" style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'text-align': 'right' }}>
              {breadcrumb(sel())}
            </span>
          </div>
          <Show when={all().length >= FILTER_FROM}>
            <input
              data-requests-save-filter
              aria-label={t('requests.save_filter')}
              placeholder={t('requests.save_filter')}
              value={needle()}
              spellcheck={false}
              onInput={(e) => setNeedle(e.currentTarget.value)}
              style={{ ...inputStyle, width: '100%' }}
            />
          </Show>
          <div role="tree" aria-label={t('requests.save_to')} style={{ 'max-height': '168px', 'overflow-y': 'auto', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)', padding: '2px', background: 'var(--surface-2)' }}>
            <Show when={filter() === ''}>
              <div style={{ display: 'flex' }}><span style={{ width: '18px', 'flex-shrink': '0' }} /><FolderButton path={TOP} label={t('requests.save_top')} /></div>
            </Show>
            <For each={tree().children}>{(c) => <FolderRow node={c} />}</For>
            <Show when={filter() !== '' && !tree().children.some(matches)}>
              <div style={{ padding: '4px 8px', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t('requests.save_no_match')}</div>
            </Show>
          </div>

          <Show
            when={creating()}
            fallback={
              <button
                type="button"
                data-requests-save-new-folder
                disabled={!canNest()}
                title={canNest() ? undefined : t('requests.folder_max_depth')}
                onClick={() => { setCreating(true); setFolderError(''); }}
                style={{ ...buttonStyle, 'align-self': 'flex-start', display: 'inline-flex', 'align-items': 'center', gap: '4px', opacity: canNest() ? '1' : '0.5', cursor: canNest() ? 'pointer' : 'not-allowed' }}
              >
                <FolderPlusIcon size={12} /> {t('requests.save_new_folder')}
              </button>
            }
          >
            <div style={{ display: 'flex', 'align-items': 'center', gap: '2px' }}>
              <input
                data-requests-save-new-folder-name
                aria-label={t('requests.save_new_folder_in', { path: breadcrumb(sel()) })}
                placeholder={t('requests.folder_new_placeholder')}
                value={newName()}
                spellcheck={false}
                ref={(el) => queueMicrotask(() => el.focus())}
                onInput={(e) => { setNewName(slugFolder(e.currentTarget.value)); setFolderError(''); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); void submitFolder(); }
                  else if (e.key === 'Escape') { e.preventDefault(); setCreating(false); setNewName(''); setFolderError(''); }
                }}
                style={{ ...monoInputStyle, flex: '1', padding: '2px 6px' }}
              />
              <button type="button" data-requests-save-new-folder-create aria-label={t('requests.folder_create')} title={t('requests.folder_create')} disabled={!isValidFolder(newName())} onClick={() => void submitFolder()} style={{ ...buttonStyle, padding: '3px 6px' }}>
                <CheckIcon size={12} />
              </button>
              <button type="button" aria-label={t('requests.folder_new_cancel')} title={t('requests.folder_new_cancel')} onClick={() => { setCreating(false); setNewName(''); setFolderError(''); }} style={{ ...buttonStyle, padding: '3px 6px' }}>
                <XIcon size={12} />
              </button>
            </div>
          </Show>
          <Show when={folderError() !== ''}>
            <div role="alert" data-requests-save-folder-error style={{ color: 'var(--red)', 'font-size': 'var(--font-caption)', 'overflow-wrap': 'anywhere' }}>{folderError()}</div>
          </Show>
        </div>

        <Show when={requestsSaveError()}>
          <div role="alert" data-requests-save-error style={{ color: 'var(--red)', 'font-size': 'var(--font-small)', 'overflow-wrap': 'anywhere' }}>{requestsSaveError()}</div>
        </Show>
        <div style={{ display: 'flex', gap: '6px', 'justify-content': 'flex-end' }}>
          <button type="button" data-requests-as-cancel onClick={props.onClose} style={buttonStyle}>{t('requests.cancel')}</button>
          <button type="submit" data-requests-as-confirm disabled={name().trim() === '' || busy()} style={primaryButtonStyle}>{t('requests.save')}</button>
        </div>
      </form>
    </AnchoredPopover>
  );
};
