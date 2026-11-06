/**
 * ☆/★ in a browser panel's address bar, and its popover (#35).
 *
 * ☆ adds the page to the Bookmarks bar and opens the popover (Chrome's flow:
 * one click saves, the popover is for the rare edit). ★ opens the popover on
 * the existing bookmark. The popover renames, moves to another folder, or
 * removes. Cmd/Ctrl+D does the same as a click on the frontmost panel's star
 * (`App.tsx`).
 *
 * ## Above the native webview
 *
 * The popover sits right under the address bar — on top of this panel's own
 * page, which is a native webview that paints above the DOM. It is a
 * `position: fixed` `role="dialog"` in a Portal, so `watchNativeOccluders`
 * (store/native-occlusion.ts) parks every webview it crosses while it is open
 * and restores them when it closes. `data-native-placing` hides it for the one
 * frame it takes to measure and place, so nothing blinks.
 *
 * ## Closing
 *
 * Done, Enter in the name field, or a click outside save the edits; Escape
 * closes without saving them (the bookmark itself stays — Remove is the way to
 * undo the star).
 */

import { type Component, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { Button } from '@astral/astral-ui';

import { t } from '../../i18n';
import { bookmarkErrorKey, isBookmarkableUrl, type BookmarkError } from '../../lib/bookmarks';
import { placePopup, toRect } from '../../lib/native-overlap';
import { cmdKeyLabel, isMac } from '../../lib/platform';
import { browserStore } from '../../store/browser';
import {
  bookmarkedState,
  bookmarksTreeView,
  closeStarPopover,
  ensureBookmarkChecked,
  moveBookmark,
  needsBookmarkCheck,
  removeStarredBookmark,
  starPage,
  starPopover,
  updateBookmark,
} from '../../store/bookmarks';
import { nativeOcclusion } from '../../store/native-occlusion';
import { FolderSelect, STAR_ICON, fieldLabelStyle, popupBoxStyle, textInputStyle } from './shared';

const POPOVER_WIDTH = 300;

/** Cmd+D / Ctrl+D, as this keyboard labels it. */
export function bookmarkShortcutLabel(): string {
  return isMac() ? '⌘D' : `${cmdKeyLabel()}+D`;
}

/** Whether a keydown is the bookmark shortcut (Cmd+D on a Mac, Ctrl+D elsewhere; no Shift/Alt). */
export function isBookmarkShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>): boolean {
  if (e.shiftKey || e.altKey) return false;
  if (!(e.metaKey || e.ctrlKey)) return false;
  return e.key.toLowerCase() === 'd';
}

/** The default title for a new bookmark: the tab's title, or the URL. */
export function pageTitleFor(panelId: string, url: string): string {
  const title = browserStore.getPanel(panelId)?.title?.trim();
  if (title && title !== t('browser.new_tab')) return title;
  return url;
}

/**
 * The star button's action, also used by the shortcut. Toggles the popover
 * when it is already open for this panel.
 */
export async function toggleStarForPanel(panelId: string, url: string | null): Promise<BookmarkError | null> {
  if (starPopover()?.panelId === panelId) {
    closeStarPopover();
    return null;
  }
  if (!isBookmarkableUrl(url)) return null;
  try {
    await starPage(panelId, url, pageTitleFor(panelId, url));
    return null;
  } catch (error) {
    return error as BookmarkError;
  }
}

export const BookmarkStar: Component<{ panelId: string; url: string | null; disabled?: boolean }> = (props) => {
  let buttonRef: HTMLButtonElement | undefined;
  const [hover, setHover] = createSignal(false);
  const [error, setError] = createSignal<BookmarkError | null>(null);

  const bookmarkable = () => isBookmarkableUrl(props.url);
  const starred = () => (props.url ? bookmarkedState(props.url) === true : false);
  const open = () => starPopover()?.panelId === props.panelId;

  // Ask whenever there is no fresh answer: first sight of a URL, and after
  // every `bookmarks:changed` (which marks every answer stale).
  createEffect(() => {
    const url = props.url;
    if (url && isBookmarkableUrl(url) && needsBookmarkCheck(url)) void ensureBookmarkChecked(url);
  });

  // Navigating away closes this panel's popover: it is about the page it opened on.
  createEffect(() => {
    const url = props.url;
    const target = starPopover();
    if (target?.panelId === props.panelId && url && target.bookmark.url && !sameish(url, target.bookmark.url)) {
      closeStarPopover();
    }
  });

  const label = () =>
    starred()
      ? t('bookmarks.star.edit', { shortcut: bookmarkShortcutLabel() })
      : t('bookmarks.star.add', { shortcut: bookmarkShortcutLabel() });

  async function onClick() {
    setError(null);
    const failed = await toggleStarForPanel(props.panelId, props.url);
    if (failed) setError(failed);
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-bookmark-star={props.panelId}
        data-bookmarked={starred() ? 'true' : 'false'}
        aria-pressed={starred() ? 'true' : 'false'}
        aria-haspopup="dialog"
        aria-expanded={open() ? 'true' : 'false'}
        aria-label={label()}
        title={error() ? t(bookmarkErrorKey(error()!.code)) : label()}
        disabled={props.disabled || !bookmarkable()}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={() => void onClick()}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          width: '26px',
          height: '26px',
          'border-radius': '5px',
          border: `1px solid ${open() ? 'var(--accent)' : 'var(--border-subtle)'}`,
          background: open() ? 'var(--accent-bg)' : hover() && bookmarkable() ? 'var(--surface-2)' : 'transparent',
          color: error()
            ? '#ef4444'
            : starred()
              ? 'var(--accent-text)'
              : !bookmarkable()
                ? 'var(--text-ghost)'
                : hover()
                  ? 'var(--text-primary)'
                  : 'var(--text-secondary)',
          cursor: bookmarkable() ? 'pointer' : 'not-allowed',
          opacity: bookmarkable() && !props.disabled ? '1' : '0.4',
          'flex-shrink': '0',
          transition: 'background 100ms, color 100ms',
        }}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill={starred() ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width="2"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d={STAR_ICON} />
        </svg>
      </button>
      <Show when={open() ? starPopover() : null} keyed>
        {(target) => <StarPopover target={target} anchor={() => buttonRef} />}
      </Show>
    </>
  );
};

/** Same page for the purpose of "did the tab navigate away" (ignores a trailing slash and the fragment). */
function sameish(a: string, b: string): boolean {
  const clean = (u: string) => u.replace(/#.*$/, '').replace(/\/+$/, '');
  return clean(a) === clean(b);
}

/* ── The popover ───────────────────────────────────────────────────────── */

const StarPopover: Component<{
  target: NonNullable<ReturnType<typeof starPopover>>;
  anchor: () => HTMLElement | undefined;
}> = (props) => {
  let boxRef: HTMLDivElement | undefined;
  let nameRef: HTMLInputElement | undefined;
  const original = props.target.bookmark;
  const [title, setTitle] = createSignal(original.title);
  const [folder, setFolder] = createSignal(original.parentId ?? '');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<BookmarkError | null>(null);
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);
  const tree = createMemo(() => bookmarksTreeView());

  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  function place() {
    const anchor = props.anchor();
    if (!boxRef || !anchor) return;
    const frame = anchor.closest<HTMLElement>('.astral-floating-panel');
    const height = boxRef.getBoundingClientRect().height || boxRef.offsetHeight;
    const p = placePopup({
      anchor: toRect(anchor.getBoundingClientRect()),
      size: { width: POPOVER_WIDTH, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
      frame: frame ? toRect(frame.getBoundingClientRect()) : undefined,
    });
    setPlaced({ left: p.left, top: p.top });
  }

  const fallbackPos = () => {
    const r = props.anchor()?.getBoundingClientRect();
    if (!r) return { left: 8, top: 8 };
    return { left: Math.max(8, Math.min(r.right - POPOVER_WIDTH, window.innerWidth - POPOVER_WIDTH - 8)), top: r.bottom + 6 };
  };

  function close(restoreFocus: boolean) {
    closeStarPopover();
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus();
  }

  async function save(): Promise<boolean> {
    const name = title().trim();
    const nextFolder = folder();
    setError(null);
    try {
      if (name && name !== original.title) await updateBookmark(original.id, { title: name });
      if (nextFolder && nextFolder !== original.parentId) await moveBookmark(original.id, nextFolder);
      return true;
    } catch (e) {
      setError(e as BookmarkError);
      return false;
    }
  }

  async function done() {
    if (busy()) return;
    setBusy(true);
    const ok = await save();
    setBusy(false);
    if (ok) close(true);
  }

  async function remove() {
    if (busy()) return;
    setBusy(true);
    setError(null);
    try {
      await removeStarredBookmark(props.target, original.url);
      if (returnFocus?.isConnected) returnFocus.focus();
    } catch (e) {
      setError(e as BookmarkError);
    } finally {
      setBusy(false);
    }
  }

  // Click outside: save and close (the edit is kept, like Chrome).
  const onDocPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (boxRef?.contains(target)) return;
    if (props.anchor()?.contains(target)) return;
    void save().then((ok) => {
      if (ok) close(false);
    });
  };
  // Escape from anywhere: a native webview may hold the OS focus, so the
  // keydown would never reach the popover itself.
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  };
  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('keydown', onDocKey, true);
  onCleanup(() => {
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKey, true);
  });

  return (
    <Portal>
      <div
        ref={(el) => {
          boxRef = el;
          requestAnimationFrame(() => {
            place();
            nameRef?.focus();
            nameRef?.select();
          });
        }}
        role="dialog"
        aria-modal="false"
        aria-labelledby="bookmark-popover-title"
        data-bookmark-popover={props.target.panelId}
        data-native-placing={placed() ? undefined : ''}
        style={{
          ...popupBoxStyle,
          left: `${(placed() ?? fallbackPos()).left}px`,
          top: `${(placed() ?? fallbackPos()).top}px`,
          visibility: placed() ? 'visible' : 'hidden',
          width: `${POPOVER_WIDTH}px`,
          padding: '12px',
        }}
      >
        <div
          id="bookmark-popover-title"
          style={{ 'font-size': '13px', 'font-weight': '600', color: 'var(--text-primary)', 'margin-bottom': '10px' }}
        >
          {props.target.created ? t('bookmarks.popover.added') : t('bookmarks.popover.edit')}
        </div>
        <label for="bookmark-popover-name" style={fieldLabelStyle}>
          {t('bookmarks.field.name')}
        </label>
        <input
          ref={nameRef}
          id="bookmark-popover-name"
          data-bookmark-popover-name
          type="text"
          value={title()}
          spellcheck={false}
          onInput={(e) => setTitle(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void done();
            }
          }}
          style={{ ...textInputStyle, 'margin-bottom': '10px' }}
        />
        <label for="bookmark-popover-folder" style={fieldLabelStyle}>
          {t('bookmarks.field.folder')}
        </label>
        <FolderSelect id="bookmark-popover-folder" tree={tree()} value={folder()} onChange={setFolder} />
        <Show when={error()}>
          {(err) => (
            <div role="alert" data-bookmark-popover-error style={{ 'margin-top': '8px', 'font-size': '11px', color: '#ef4444' }}>
              {t(bookmarkErrorKey(err().code))}
            </div>
          )}
        </Show>
        <div style={{ display: 'flex', gap: '8px', 'justify-content': 'flex-end', 'margin-top': '12px' }}>
          <Button variant="ghost" size="sm" data-bookmark-popover-remove disabled={busy()} onClick={() => void remove()}>
            {t('bookmarks.action.remove')}
          </Button>
          <Button variant="primary" size="sm" data-bookmark-popover-done disabled={busy()} onClick={() => void done()}>
            {t('bookmarks.action.done')}
          </Button>
        </div>
      </div>
    </Portal>
  );
};
