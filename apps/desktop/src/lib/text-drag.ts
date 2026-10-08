/**
 * The two ends of a content drag: the source that annotates it, and the target
 * that accepts it.
 *
 * The payload format, and the argument for riding the WebView's native text drag
 * instead of reimplementing it on pointer events, are in `content-drag.ts`. This
 * file is the DOM half — and therefore the half none of the tests touch.
 *
 * ## The source is one document listener, not a prop on every panel
 *
 * `dragstart` bubbles, and the thing being dragged is always `window`'s
 * selection, so one listener on `document` is strictly better than a handler on
 * each panel: it also covers text selected in the chat transcript, in a note,
 * and in a synthesis panel, none of which would have remembered to opt in.
 *
 * It annotates rather than initiates. The drag has already started by the time
 * this runs — the WebView began it, with its own drag image of the selected text,
 * which is the one part of HTML5 drag-and-drop that is genuinely hard to
 * reproduce and the main reason not to reimplement this. All we do is add
 * `text/plain` (so the drag still means something outside Astral) and our own
 * type carrying which panel it came from.
 *
 * A `dragstart` with no text selection is left completely alone: that is an
 * image or a link being dragged by the WebView's own rules, and hijacking it
 * would break the obvious thing in order to add a clever one.
 *
 * ## One thing outside this file that this file depends on
 *
 * `apps/desktop/src-tauri/tauri.conf.json` now sets `"dragDropEnabled": false`
 * on the window. Tauri's default is `true`, which installs an OS-level file-drop
 * handler on the webview — and on Windows that handler **swallows HTML5 drag and
 * drop entirely**, so every handler below would be dead code there while working
 * perfectly on macOS. Nothing in this app ever listened for Tauri's drag-drop
 * event (no `onDragDropEvent`, no `FileDrop` in `src-tauri`), so turning it off
 * costs a capability nobody was using. If a "drop a file into Astral" feature is
 * ever wanted, it has to be built on the HTML5 events, not on Tauri's — the two
 * cannot both be on.
 */

import { dataStore } from '../store/data';
import { selectionStore } from '../store/selection';
import { t } from '../i18n';
import {
  ASTRAL_SELECTION_MIME,
  createDropDepth,
  encodeTextDrag,
  normalizeDragText,
  readTextDrag,
  selectionItemFromDrag,
} from './content-drag';

/** Attach the document-level `dragstart` annotator. Returns the detach function. */
export function installTextDragSource(): () => void {
  const onDragStart = (e: DragEvent) => {
    const dt = e.dataTransfer;
    if (!dt) return;

    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!sel || sel.isCollapsed) return;
    const text = normalizeDragText(sel.toString());
    if (!text) return;

    // Which panel the selection sits in. `anchorNode` is usually a text node, so
    // walk to its element first — the same hop `SelectionToolbar` makes.
    // `nodeType === 1` rather than `instanceof Element`: this runs from a bare
    // `dragstart` payload, and the constructor is not guaranteed to be the same
    // realm's — or, outside a browser, to exist at all.
    const anchor = sel.anchorNode;
    const el = (anchor && anchor.nodeType === 1 ? (anchor as Element) : anchor?.parentElement) ?? null;
    const panelEl = el?.closest<HTMLElement>('.astral-floating-panel') ?? null;
    const panelId = panelEl?.dataset.panelId;
    const panel = panelId ? dataStore.panels.find((p) => p.id === panelId) : undefined;

    dt.effectAllowed = 'copy';
    dt.setData('text/plain', text);
    dt.setData(
      ASTRAL_SELECTION_MIME,
      encodeTextDrag({
        kind: 'text-selection',
        text,
        ...(panelId ? { panelId } : {}),
        ...(panel?.title ? { sourceTitle: panel.title } : {}),
        ...(panel?.serviceId ? { serviceId: panel.serviceId } : {}),
      }),
    );
  };

  document.addEventListener('dragstart', onDragStart);
  return () => document.removeEventListener('dragstart', onDragStart);
}

/* ── The drop target ─────────────────────────────────────────────────────── */

export interface TextDropHandlers {
  onDragEnter: (e: DragEvent) => void;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
}

/**
 * Make an element accept dropped text as context for the next question.
 *
 * **What a drop does, and why.** It attaches the text to `selectionStore` as a
 * `uadp:text_selection` item — the same thing the existing "Ask AI" button on the
 * selection toolbar does. It does *not* paste into the input box and it does not
 * send anything.
 *
 * Pasting was the obvious implementation and is the wrong one. The input is a
 * single-line field; four hundred words of an article in it is unreadable, and
 * worse, it makes the text read as *the question* when it is the *subject*. The
 * chat's job is answering questions about things, so the useful state after a
 * drop is "Astral is holding this, now ask me something" — which is a state the
 * app already has, already renders (a chip with a count, and a changed
 * placeholder), and already acts on (`handleSubmit` routes to
 * `runAgentAction('ask', …)` when the selection is non-empty).
 *
 * Sending immediately was the other candidate and is also wrong: a chunk of text
 * is not a question. Astral would have to invent one — "summarise this?" — and a
 * guess that costs a model call and produces the wrong artefact is worse than
 * waiting a second for the user to say what they actually want. Attaching is also
 * reversible, by the clear button that is already next to the chip; a sent turn
 * is not.
 *
 * So the drop is deliberately a *small* action with a visible result, and the
 * user's next keystroke is what makes it a question.
 */
export function createTextDropTarget(onChange: (over: boolean) => void): TextDropHandlers {
  const depth = createDropDepth(onChange);

  /** Can this drag be read at all? `getData` is blocked during a drag — only `types` is legible. */
  const carriesText = (e: DragEvent): boolean => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).some((ty) => ty === 'text/plain' || ty === ASTRAL_SELECTION_MIME);
  };

  return {
    onDragEnter(e) {
      if (!carriesText(e)) return;
      e.preventDefault();
      depth.enter();
    },
    onDragOver(e) {
      if (!carriesText(e)) return;
      // Without this the element is not a drop target: no `drop` fires, the
      // cursor shows "no entry", and there is no error anywhere to explain it.
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave(e) {
      if (!carriesText(e)) return;
      depth.leave();
    },
    onDrop(e) {
      const payload = readTextDrag(e.dataTransfer);
      // Reset first: no `dragleave` follows a successful drop, so the highlight
      // would stay on forever.
      depth.reset();
      if (!payload) return;
      e.preventDefault();
      e.stopPropagation();
      const item = selectionItemFromDrag(payload, { fallbackTitle: t('note.selected_text') });
      // `toggle` on a fresh id is an add — the same call the Ask AI button makes.
      selectionStore.toggle(payload.panelId ?? '', item);
      // The selection the user dragged has served its purpose; leaving it
      // highlighted invites a second drag of the same text.
      if (typeof window !== 'undefined') window.getSelection()?.removeAllRanges();
    },
  };
}
