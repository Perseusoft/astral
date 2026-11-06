/**
 * BOOKMARKS in the Workspace sidebar (#35).
 *
 * A collapsible tree — Bookmarks bar, Other bookmarks, and their folders — with
 * each bookmark's stored favicon (or a globe). A click opens the bookmark in a
 * new browser panel (`dataStore.spawnBrowserPanel`, the same path the address
 * bar and Cmd+T use). A search box swaps the tree for `bookmarks_search` hits.
 *
 * ## Row actions without right-click
 *
 * Astral's UI has no context menu (lib/context-menu.ts), so each row has a
 * "⋯" button that opens a menu: Open, Rename, Move to…, Delete. The header has
 * its own "⋯": New folder and Import / export. Menus are `position: fixed`
 * `role="menu"` in a Portal — the native-occlusion watcher hides exactly the
 * webviews they cross — with arrow-key navigation and Escape. "Move to…" and
 * "Delete folder?" are views of the same menu, not flyouts (one rect to track,
 * like `BrowserDevMenu`).
 *
 * Drag-and-drop reordering is not offered; Move to… appends to the folder.
 */

import { type Component, For, Match, Show, Switch, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';

import { t } from '../../i18n';
import { BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID, type Bookmark, type BookmarkNode } from '../../lib/commands';
import {
  bookmarkErrorKey,
  countBookmarks,
  displayHost,
  folderOptions,
  isRootId,
  sortedChildren,
  subtreeIds,
  type BookmarkError,
} from '../../lib/bookmarks';
import { placePopup, toRect } from '../../lib/native-overlap';
import {
  bookmarksTreeError,
  bookmarksTreeLoaded,
  bookmarksTreeView,
  createBookmarkFolder,
  deleteBookmark,
  moveBookmark,
  openBookmarksImportDialog,
  searchBookmarks,
  updateBookmark,
} from '../../store/bookmarks';
import { dataStore } from '../../store/data';
import { nativeOcclusion } from '../../store/native-occlusion';
import { BookmarkFavicon, FOLDER_ICON, STAR_ICON, folderTitle, textInputStyle } from './shared';

const MENU_WIDTH = 220;
const SEARCH_DEBOUNCE_MS = 150;

/** Open a bookmark the way every other "open this URL" in Astral does. */
export function openBookmark(url: string): string {
  return dataStore.spawnBrowserPanel(url);
}

/* ── Menu ──────────────────────────────────────────────────────────────── */

interface MenuItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  /** Indent level, for the folder list. */
  depth?: number;
  onSelect: () => void;
}

/**
 * A "⋯" button and its menu. `items` is re-read on every render, so a caller
 * switches views by changing what it returns.
 */
const DotsMenu: Component<{
  label: string;
  dataKey: string;
  items: () => MenuItem[];
  /** Shown above the items (the current view's title, a confirmation). */
  heading?: () => string | null;
  onOpenChange?: (open: boolean) => void;
  /** The menu stays open after a selection that returns `false` (a view switch). */
  keepOpen?: (id: string) => boolean;
}> = (props) => {
  const [open, setOpen] = createSignal(false);
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);
  let buttonRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;

  const entries = (): HTMLElement[] =>
    menuRef ? [...menuRef.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')] : [];
  function focusAt(i: number) {
    const list = entries();
    if (list.length === 0) return;
    list[((i % list.length) + list.length) % list.length].focus();
  }

  function setOpenState(next: boolean, focusButton = false) {
    setOpen(next);
    setPlaced(null);
    props.onOpenChange?.(next);
    if (!next && focusButton) buttonRef?.focus();
  }

  function place() {
    if (!menuRef || !buttonRef || !open()) return;
    const height = menuRef.getBoundingClientRect().height || menuRef.offsetHeight;
    const p = placePopup({
      anchor: toRect(buttonRef.getBoundingClientRect()),
      size: { width: MENU_WIDTH, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
    });
    setPlaced({ left: p.left, top: p.top });
  }

  // A view switch changes the menu's height: re-place and refocus.
  createEffect(() => {
    void props.items();
    if (!open()) return;
    requestAnimationFrame(() => {
      place();
      focusAt(0);
    });
  });

  const onDocPointerDown = (e: PointerEvent) => {
    if (!open()) return;
    const target = e.target as Node | null;
    if (target && (menuRef?.contains(target) || buttonRef?.contains(target))) return;
    setOpenState(false);
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  onCleanup(() => document.removeEventListener('pointerdown', onDocPointerDown, true));

  function onKeyDown(e: KeyboardEvent) {
    const list = entries();
    const at = list.indexOf(document.activeElement as HTMLElement);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusAt(at + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusAt(at - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusAt(0);
        break;
      case 'End':
        e.preventDefault();
        focusAt(list.length - 1);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        setOpenState(false, true);
        break;
      case 'Tab':
        setOpenState(false, true);
        break;
      default:
        break;
    }
  }

  const anchorPos = () => {
    const r = buttonRef?.getBoundingClientRect();
    if (!r) return { left: 8, top: 8 };
    return { left: Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)), top: r.bottom + 4 };
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-bookmark-menu-button={props.dataKey}
        aria-label={props.label}
        title={props.label}
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        onClick={(e) => {
          e.stopPropagation();
          setOpenState(!open());
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open()) setOpenState(true);
          }
        }}
        style={{
          width: '18px',
          height: '18px',
          'border-radius': '4px',
          background: open() ? 'var(--surface-2)' : 'none',
          border: 'none',
          cursor: 'pointer',
          color: 'var(--text-ghost)',
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          'flex-shrink': '0',
          padding: '0',
        }}
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="19" cy="12" r="2" />
        </svg>
      </button>
      <Show when={open()}>
        <Portal>
          <div
            ref={(el) => {
              menuRef = el;
            }}
            role="menu"
            aria-label={props.label}
            data-bookmark-menu={props.dataKey}
            data-native-placing={placed() ? undefined : ''}
            onKeyDown={onKeyDown}
            style={{
              position: 'fixed',
              left: `${(placed() ?? anchorPos()).left}px`,
              top: `${(placed() ?? anchorPos()).top}px`,
              visibility: placed() ? 'visible' : 'hidden',
              width: `${MENU_WIDTH}px`,
              'max-height': '60vh',
              'overflow-y': 'auto',
              padding: '5px',
              background: 'var(--panel-bg)',
              'backdrop-filter': 'var(--panel-blur)',
              border: '1px solid var(--border-default)',
              'border-radius': '10px',
              'box-shadow': '0 12px 40px rgba(0,0,0,0.5)',
              'z-index': '10000',
              'box-sizing': 'border-box',
              'user-select': 'none',
            }}
          >
            <Show when={props.heading?.()}>
              {(text) => (
                <div role="presentation" style={{ padding: '5px 8px', 'font-size': '10.5px', color: 'var(--text-muted)', 'line-height': '1.4' }}>
                  {text()}
                </div>
              )}
            </Show>
            <For each={props.items()}>
              {(item) => (
                <button
                  type="button"
                  role="menuitem"
                  data-bookmark-menu-item={item.id}
                  disabled={item.disabled}
                  onClick={() => {
                    if (item.disabled) return;
                    item.onSelect();
                    if (!props.keepOpen?.(item.id)) setOpenState(false, true);
                  }}
                  onFocus={(e) => (e.currentTarget.style.background = 'var(--border-subtle)')}
                  onBlur={(e) => (e.currentTarget.style.background = 'transparent')}
                  onMouseEnter={(e) => {
                    if (!item.disabled) e.currentTarget.style.background = 'var(--border-subtle)';
                  }}
                  onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                  style={{
                    display: 'block',
                    width: '100%',
                    padding: `6px 8px 6px ${8 + (item.depth ?? 0) * 12}px`,
                    background: 'transparent',
                    border: 'none',
                    'border-radius': '6px',
                    'text-align': 'left',
                    'font-family': 'inherit',
                    'font-size': '11.5px',
                    color: item.disabled ? 'var(--text-ghost)' : item.danger ? '#ef4444' : 'var(--text-primary)',
                    cursor: item.disabled ? 'not-allowed' : 'pointer',
                    overflow: 'hidden',
                    'text-overflow': 'ellipsis',
                    'white-space': 'nowrap',
                  }}
                >
                  {item.label}
                </button>
              )}
            </For>
          </div>
        </Portal>
      </Show>
    </>
  );
};

/* ── Row actions ───────────────────────────────────────────────────────── */

type RowView = 'main' | 'move' | 'confirm-delete';

/** The "⋯" menu of one bookmark or folder. */
const RowMenu: Component<{
  node: Bookmark;
  onRename: () => void;
  onError: (e: BookmarkError) => void;
}> = (props) => {
  const [view, setView] = createSignal<RowView>('main');
  const node = () => props.node;
  const isFolder = () => node().kind === 'folder';
  const tree = () => bookmarksTreeView();
  const inside = createMemo(() => (isFolder() ? countBookmarks([treeNode() ?? emptyFolder(node())]) : 0));
  function treeNode(): BookmarkNode | null {
    const find = (nodes: readonly BookmarkNode[]): BookmarkNode | null => {
      for (const n of nodes) {
        if (n.id === node().id) return n;
        const hit = find(n.children ?? []);
        if (hit) return hit;
      }
      return null;
    };
    return find(tree());
  }

  const run = (p: Promise<unknown>) => {
    p.catch((e: unknown) => props.onError(e as BookmarkError));
  };

  const items = (): MenuItem[] => {
    switch (view()) {
      case 'move': {
        const excluded = isFolder() ? subtreeIds(tree(), node().id) : new Set<string>();
        return [
          { id: 'back', label: `← ${t('common.back')}`, onSelect: () => setView('main') },
          ...folderOptions(tree())
            .filter((f) => !excluded.has(f.id))
            .map((f) => ({
              id: `move:${f.id}`,
              label: folderTitle(f),
              depth: f.depth,
              disabled: f.id === node().parentId,
              onSelect: () => run(moveBookmark(node().id, f.id)),
            })),
        ];
      }
      case 'confirm-delete':
        return [
          { id: 'confirm-delete', label: t('bookmarks.action.delete_confirm'), danger: true, onSelect: () => run(deleteBookmark(node().id)) },
          { id: 'cancel', label: t('common.cancel'), onSelect: () => setView('main') },
        ];
      default:
        return [
          ...(node().url ? [{ id: 'open', label: t('bookmarks.action.open'), onSelect: () => openBookmark(node().url!) }] : []),
          { id: 'rename', label: t('bookmarks.action.rename'), onSelect: () => props.onRename() },
          { id: 'move', label: t('bookmarks.action.move'), onSelect: () => setView('move') },
          {
            id: 'delete',
            label: t('bookmarks.action.delete'),
            danger: true,
            onSelect: () => {
              // A folder with something in it asks first; everything else goes now.
              if (isFolder() && (treeNode()?.children?.length ?? 0) > 0) setView('confirm-delete');
              else run(deleteBookmark(node().id));
            },
          },
        ];
    }
  };

  return (
    <DotsMenu
      label={t('bookmarks.row_actions', { title: node().title })}
      dataKey={node().id}
      items={items}
      heading={() =>
        view() === 'move'
          ? t('bookmarks.move_heading')
          : view() === 'confirm-delete'
            ? t('bookmarks.delete_folder_question', { title: node().title, n: String(inside()) })
            : null
      }
      keepOpen={(id) => id === 'move' || id === 'back' || id === 'cancel' || (id === 'delete' && view() === 'confirm-delete')}
      onOpenChange={(open) => {
        if (!open) setView('main');
      }}
    />
  );
};

function emptyFolder(b: Bookmark): BookmarkNode {
  return { ...b, children: [] };
}

/* ── Rows ──────────────────────────────────────────────────────────────── */

const rowStyle = (depth: number) => ({
  display: 'flex',
  'align-items': 'center',
  gap: '6px',
  padding: `3px 10px 3px ${20 + depth * 12}px`,
  'min-height': '22px',
});

const RenameInput: Component<{ initial: string; onDone: (value: string | null) => void }> = (props) => {
  let ref: HTMLInputElement | undefined;
  let finished = false;
  const finish = (value: string | null) => {
    if (finished) return;
    finished = true;
    props.onDone(value);
  };
  requestAnimationFrame(() => {
    ref?.focus();
    ref?.select();
  });
  return (
    <input
      ref={ref}
      type="text"
      data-bookmark-rename
      aria-label={t('bookmarks.field.name')}
      value={props.initial}
      spellcheck={false}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
      style={{ ...textInputStyle, padding: '2px 6px', 'font-size': '11px' }}
    />
  );
};

/** One bookmark (a leaf), in the tree or in search results. */
const BookmarkRow: Component<{ node: Bookmark; depth: number; onError: (e: BookmarkError) => void; showHost?: boolean }> = (props) => {
  const [renaming, setRenaming] = createSignal(false);
  const commitRename = (value: string | null) => {
    setRenaming(false);
    const next = value?.trim();
    if (!next || next === props.node.title) return;
    updateBookmark(props.node.id, { title: next }).catch((e: unknown) => props.onError(e as BookmarkError));
  };
  return (
    <div data-bookmark-row={props.node.id} style={rowStyle(props.depth)}>
      <Show
        when={!renaming()}
        fallback={<RenameInput initial={props.node.title} onDone={commitRename} />}
      >
        <button
          type="button"
          data-bookmark-open={props.node.id}
          title={props.node.url ?? props.node.title}
          onClick={() => props.node.url && openBookmark(props.node.url)}
          style={{
            flex: '1',
            'min-width': '0',
            display: 'flex',
            'align-items': 'center',
            gap: '7px',
            background: 'none',
            border: 'none',
            padding: '0',
            cursor: 'pointer',
            'text-align': 'left',
            'font-family': 'inherit',
            color: 'var(--text-primary)',
          }}
        >
          <BookmarkFavicon faviconUrl={props.node.faviconUrl} />
          <span style={{ flex: '1', 'min-width': '0' }}>
            <span style={{ display: 'block', 'font-size': '11px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              {props.node.title || props.node.url}
            </span>
            <Show when={props.showHost}>
              <span style={{ display: 'block', 'font-size': '9px', color: 'var(--text-ghost)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                {displayHost(props.node.url)}
              </span>
            </Show>
          </span>
        </button>
        <RowMenu node={props.node} onRename={() => setRenaming(true)} onError={props.onError} />
      </Show>
    </div>
  );
};

/** A folder: a disclosure row and, when open, its children. */
const FolderRow: Component<{
  node: BookmarkNode;
  depth: number;
  expanded: (id: string) => boolean;
  toggle: (id: string) => void;
  onError: (e: BookmarkError) => void;
}> = (props) => {
  const [renaming, setRenaming] = createSignal(false);
  const open = () => props.expanded(props.node.id);
  const root = () => isRootId(props.node.id);
  const children = () => sortedChildren(props.node.children ?? []);
  const commitRename = (value: string | null) => {
    setRenaming(false);
    const next = value?.trim();
    if (!next || next === props.node.title) return;
    updateBookmark(props.node.id, { title: next }).catch((e: unknown) => props.onError(e as BookmarkError));
  };
  return (
    <div data-bookmark-folder={props.node.id}>
      <div style={rowStyle(props.depth)}>
        <Show when={!renaming()} fallback={<RenameInput initial={props.node.title} onDone={commitRename} />}>
          <button
            type="button"
            data-bookmark-folder-toggle={props.node.id}
            aria-expanded={open() ? 'true' : 'false'}
            onClick={() => props.toggle(props.node.id)}
            style={{
              flex: '1',
              'min-width': '0',
              display: 'flex',
              'align-items': 'center',
              gap: '6px',
              background: 'none',
              border: 'none',
              padding: '0',
              cursor: 'pointer',
              'text-align': 'left',
              'font-family': 'inherit',
              color: 'var(--text-secondary)',
            }}
          >
            <svg
              width="7"
              height="7"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              style={{ transition: 'transform 150ms', transform: open() ? 'rotate(0deg)' : 'rotate(-90deg)', 'flex-shrink': '0' }}
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" style={{ 'flex-shrink': '0' }}>
              <path d={FOLDER_ICON} />
            </svg>
            <span style={{ flex: '1', 'min-width': '0', 'font-size': '11px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
              {folderTitle(props.node)}
            </span>
            <span style={{ 'font-size': '9px', color: 'var(--text-ghost)' }}>{countBookmarks(props.node.children ?? [])}</span>
          </button>
          <Show when={!root()}>
            <RowMenu node={props.node} onRename={() => setRenaming(true)} onError={props.onError} />
          </Show>
        </Show>
      </div>
      <Show when={open()}>
        <Show
          when={children().length > 0}
          fallback={
            <div style={{ ...rowStyle(props.depth + 1), 'font-size': '10px', color: 'var(--text-ghost)' }}>{t('bookmarks.folder_empty')}</div>
          }
        >
          <For each={children()}>
            {(child) =>
              child.kind === 'folder' ? (
                <FolderRow node={child} depth={props.depth + 1} expanded={props.expanded} toggle={props.toggle} onError={props.onError} />
              ) : (
                <BookmarkRow node={child} depth={props.depth + 1} onError={props.onError} />
              )
            }
          </For>
        </Show>
      </Show>
    </div>
  );
};

/* ── The section ───────────────────────────────────────────────────────── */

export const BookmarksSection: Component = () => {
  const [collapsed, setCollapsed] = createSignal(false);
  /** Open folders. The two roots start open; every other folder starts closed. */
  const [openFolders, setOpenFolders] = createSignal<ReadonlySet<string>>(new Set([BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID]));
  const [query, setQuery] = createSignal('');
  const [results, setResults] = createSignal<Bookmark[] | null>(null);
  const [error, setError] = createSignal<BookmarkError | null>(null);
  const [newFolder, setNewFolder] = createSignal(false);

  const tree = () => bookmarksTreeView();
  const total = createMemo(() => countBookmarks(tree()));
  /** Nothing at all: no bookmark and no folder besides the two roots. */
  const empty = createMemo(() => tree().every((root) => (root.children ?? []).length === 0));

  const expanded = (id: string) => openFolders().has(id);
  const toggle = (id: string) =>
    setOpenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Search: debounced; a stale answer (the query moved on) is dropped.
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let searchSeq = 0;
  createEffect(() => {
    const q = query().trim();
    // Re-run after a change so results reflect renames/deletes.
    void tree();
    if (searchTimer) clearTimeout(searchTimer);
    if (!q) {
      searchSeq += 1;
      setResults(null);
      return;
    }
    const seq = ++searchSeq;
    searchTimer = setTimeout(() => {
      searchBookmarks(q)
        .then((hits) => {
          if (seq === searchSeq) setResults(hits.filter((h) => h.kind === 'bookmark'));
        })
        .catch((e: unknown) => {
          if (seq === searchSeq) {
            setResults([]);
            setError(e as BookmarkError);
          }
        });
    }, SEARCH_DEBOUNCE_MS);
  });
  onCleanup(() => {
    if (searchTimer) clearTimeout(searchTimer);
  });

  const commitNewFolder = (value: string | null) => {
    setNewFolder(false);
    const name = value?.trim();
    if (!name) return;
    createBookmarkFolder(name, BOOKMARKS_BAR_ID).catch((e: unknown) => setError(e as BookmarkError));
  };

  const headerItems = (): MenuItem[] => [
    { id: 'new-folder', label: t('bookmarks.action.new_folder'), onSelect: () => { setCollapsed(false); setNewFolder(true); } },
    { id: 'import-export', label: t('bookmarks.action.import_export'), onSelect: () => openBookmarksImportDialog() },
  ];

  return (
    <div data-bookmarks-section style={{ 'margin-bottom': '2px' }}>
      <div style={{ display: 'flex', 'align-items': 'center', 'padding-right': '10px' }}>
        <button
          type="button"
          data-workspace-section="bookmarks"
          aria-expanded={collapsed() ? 'false' : 'true'}
          onClick={() => setCollapsed((c) => !c)}
          title={t(collapsed() ? 'workspace.group_expand' : 'workspace.group_collapse', { group: t('bookmarks.title') })}
          style={{
            flex: '1',
            display: 'flex',
            'align-items': 'center',
            gap: '8px',
            padding: '6px 4px 6px 14px',
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: 'var(--text-secondary)',
            'font-size': '10px',
            'font-weight': '600',
            'text-transform': 'uppercase',
            'letter-spacing': '0.06em',
            'font-family': 'inherit',
          }}
        >
          <svg
            width="8"
            height="8"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
            style={{ transition: 'transform 150ms', transform: collapsed() ? 'rotate(-90deg)' : 'rotate(0deg)' }}
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="1.5" aria-hidden="true">
            <path d={STAR_ICON} />
          </svg>
          {t('bookmarks.title')}
          <span style={{ 'margin-left': 'auto', 'font-size': '9px', color: 'var(--text-ghost)', 'font-weight': '400' }}>
            {total() || ''}
          </span>
        </button>
        <DotsMenu label={t('bookmarks.section_actions')} dataKey="section" items={headerItems} />
      </div>

      <Show when={!collapsed()}>
        <Show when={error()}>
          {(err) => (
            <div role="alert" data-bookmarks-error style={{ padding: '2px 14px 4px 34px', 'font-size': '10px', color: '#ef4444', display: 'flex', gap: '6px' }}>
              <span style={{ flex: '1' }}>{t(bookmarkErrorKey(err().code))}</span>
              <button
                type="button"
                aria-label={t('common.dismiss')}
                onClick={() => setError(null)}
                style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: '0' }}
              >
                ×
              </button>
            </div>
          )}
        </Show>

        <Show when={newFolder()}>
          <div style={rowStyle(1)}>
            <RenameInput initial={t('bookmarks.new_folder_default')} onDone={commitNewFolder} />
          </div>
        </Show>

        <Switch>
          <Match when={bookmarksTreeError() && tree().length === 0}>
            <div data-bookmarks-load-error style={{ padding: '4px 14px 4px 34px', 'font-size': '10px', color: 'var(--text-ghost)' }}>
              {t(bookmarkErrorKey(bookmarksTreeError()!.code))}
            </div>
          </Match>
          <Match when={bookmarksTreeLoaded() && empty()}>
            <div data-bookmarks-empty style={{ padding: '4px 14px 6px 34px', 'font-size': '10px', color: 'var(--text-ghost)', 'line-height': '1.5' }}>
              <div>{t('bookmarks.empty.hint')}</div>
              <button
                type="button"
                data-bookmarks-empty-import
                onClick={() => openBookmarksImportDialog()}
                style={{
                  'margin-top': '4px',
                  padding: '0',
                  background: 'none',
                  border: 'none',
                  color: 'var(--accent-text)',
                  cursor: 'pointer',
                  'font-size': '10px',
                  'font-family': 'inherit',
                }}
              >
                {t('bookmarks.empty.import')}
              </button>
            </div>
          </Match>
          <Match when={!empty()}>
            <div style={{ padding: '2px 14px 4px 20px' }}>
              <input
                type="search"
                data-bookmarks-search
                aria-label={t('bookmarks.search')}
                placeholder={t('bookmarks.search')}
                value={query()}
                spellcheck={false}
                onInput={(e) => setQuery(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query()) {
                    e.preventDefault();
                    setQuery('');
                  }
                }}
                style={{ ...textInputStyle, padding: '3px 8px', 'font-size': '11px' }}
              />
            </div>
            <Show
              when={results()}
              fallback={
                <For each={tree()}>
                  {(root) => <FolderRow node={root} depth={0} expanded={expanded} toggle={toggle} onError={setError} />}
                </For>
              }
            >
              {(hits) => (
                <div data-bookmarks-results>
                  <Show
                    when={hits().length > 0}
                    fallback={
                      <div style={{ padding: '4px 14px 4px 34px', 'font-size': '10px', color: 'var(--text-ghost)' }}>
                        {t('bookmarks.search_none')}
                      </div>
                    }
                  >
                    <For each={hits()}>{(hit) => <BookmarkRow node={hit} depth={0} onError={setError} showHost />}</For>
                  </Show>
                </div>
              )}
            </Show>
          </Match>
        </Switch>
      </Show>
    </div>
  );
};
