/**
 * Suppress the webview's native context menu ("Reload", "Inspect Element", ...)
 * on Astral's own documents (#29).
 *
 * Scope. The guard is installed in every Astral-owned document — the main
 * window (`index.html` → `src/index.tsx`) and the Picture-in-Picture window
 * (`pip.html` → `src/pip/index.tsx`). Browser panels are NOT affected and need
 * no opt-out: each panel is a separate native child webview built in
 * `src-tauri/src/commands/browser.rs` (`WebviewBuilder` + `Window::add_child`,
 * `WebviewUrl::External`) with its own document, and a DOM listener registered
 * here never sees events from another webview. The same holds for the
 * streaming-app windows (`commands/streaming_app.rs`), which load the service's
 * own URL. Cross-origin iframes embedded in Astral's documents likewise run
 * their own document and keep the native menu.
 *
 * The native menu is let through when:
 *  1. The target is editable (text-like `<input>`, `<textarea>`, or inside a
 *     `contenteditable` region) — so Cut / Copy / Paste / spelling keep working.
 *     Non-text inputs (checkbox, radio, button, range, color, file, ...) are not
 *     editable and get no menu.
 *  2. The click lands on a non-empty text selection — so users can Copy text
 *     they selected. "On" means the target node intersects the selection;
 *     right-clicking elsewhere while some unrelated text stays selected does
 *     not bring the menu back. Whitespace-only selections do not count.
 *  3. Dev builds only (`import.meta.env.DEV`): Shift is held — an escape hatch
 *     to reach "Inspect Element" while debugging. Production ignores Shift.
 *
 * Coexistence with custom menus. The listener sits on `window` in the bubble
 * phase, so element- and document-level handlers (for example
 * `components/canvas/SelectionToolbar.tsx`) run first. It only ever calls
 * `preventDefault()` — never `stopPropagation()` — and does nothing at all when
 * an earlier handler already called `preventDefault()`.
 */

/** Inputs whose `type` does not accept typed text — no copy/paste menu. */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** The minimal slice of `Selection` the decision needs (easy to fake in tests). */
export interface SelectionLike {
  readonly isCollapsed: boolean;
  readonly rangeCount: number;
  toString(): string;
  getRangeAt(index: number): { intersectsNode(node: Node): boolean };
}

export interface ContextMenuDecisionOptions {
  /** `import.meta.env.DEV` — enables the Shift escape hatch. */
  dev: boolean;
  /** Whether Shift was held on the `contextmenu` event. */
  shiftKey: boolean;
  /** The document's current selection, if any. */
  selection?: SelectionLike | null;
}

const ELEMENT_NODE = 1;

function isNode(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { nodeType?: unknown }).nodeType === 'number'
  );
}

/** The element a target refers to (a text node's parent, or itself). */
function toElement(target: EventTarget | null): Element | null {
  if (!isNode(target)) return null;
  if (target.nodeType === ELEMENT_NODE) return target as Element;
  return target.parentElement;
}

/** Whether `el` is (or sits inside) something the user can type into. */
export function isEditableTarget(el: Element | null): boolean {
  if (el === null) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  // Nearest element carrying the attribute decides, so a
  // contenteditable="false" island inside an editor is not editable.
  // (Attribute-based rather than `isContentEditable`, which jsdom lacks.)
  const host = el.closest('[contenteditable]');
  if (host === null) return false;
  const value = (host.getAttribute('contenteditable') ?? '').toLowerCase();
  return value !== 'false';
}

function clickIsOnSelection(target: EventTarget | null, selection: SelectionLike | null | undefined): boolean {
  if (selection == null || selection.isCollapsed) return false;
  if (selection.toString().trim() === '') return false;
  if (!isNode(target)) return false;
  // `Range.intersectsNode` rather than `Selection.containsNode(node, true)`:
  // the latter's "partial containment" is implemented inconsistently (jsdom
  // returns false for an element that wholly contains the selected text).
  for (let i = 0; i < selection.rangeCount; i++) {
    if (selection.getRangeAt(i).intersectsNode(target)) return true;
  }
  return false;
}

/**
 * Pure decision: should the webview's native context menu be shown for a
 * `contextmenu` event on `target`? See the module comment for the rules.
 */
export function shouldAllowNativeContextMenu(
  target: EventTarget | null,
  opts: ContextMenuDecisionOptions,
): boolean {
  if (opts.dev && opts.shiftKey) return true;
  if (isEditableTarget(toElement(target))) return true;
  return clickIsOnSelection(target, opts.selection);
}

export interface InstallOptions {
  /** Defaults to `import.meta.env.DEV`. */
  dev?: boolean;
}

/**
 * Install the guard on `win` (defaults to the current window). Idempotent per
 * window; returns a function that removes it.
 */
export function installContextMenuGuard(
  win: Window = window,
  options: InstallOptions = {},
): () => void {
  const dev = options.dev ?? import.meta.env.DEV;
  const handler = (event: MouseEvent): void => {
    // A custom menu (or anything else) already claimed the event.
    if (event.defaultPrevented) return;
    const allow = shouldAllowNativeContextMenu(event.target, {
      dev,
      shiftKey: event.shiftKey,
      selection: win.getSelection(),
    });
    // preventDefault only — propagation is deliberately left untouched.
    if (!allow) event.preventDefault();
  };
  const marked = win as Window & { __astralContextMenuGuard?: () => void };
  if (marked.__astralContextMenuGuard) return marked.__astralContextMenuGuard;
  win.addEventListener('contextmenu', handler);
  const remove = (): void => {
    win.removeEventListener('contextmenu', handler);
    if (marked.__astralContextMenuGuard === remove) delete marked.__astralContextMenuGuard;
  };
  marked.__astralContextMenuGuard = remove;
  return remove;
}
