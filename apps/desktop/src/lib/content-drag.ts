/**
 * Dragging content, as opposed to dragging geometry.
 *
 * There are two drags in Astral and they are not the same thing. One carries a
 * **rectangle** — a panel being moved or resized, which ends in `movePanel` /
 * `resizePanel` and is subject to the snapping in `panel-arrangement.ts`. The
 * other, this one, carries a **payload** — text the user dragged out of a panel
 * and into the chat. Conflating them is how you end up with a drag that
 * sometimes moves a window and sometimes inserts a quote.
 *
 * ## Why HTML5 drag-and-drop here, and pointer events there
 *
 * This was a real choice, so here is the reasoning rather than the result.
 *
 * Geometry drag stays on raw mouse events, as it already is. HTML5 DnD would be
 * actively worse for it: the browser owns the drag image (so the panel would
 * have to be hidden and a ghost drawn instead), `dragover` fires on the drop
 * target rather than continuously over the whole window, and the snap-back
 * animation on an unsuccessful drop fights absolute positioning. The existing
 * drop-to-merge affordance is already built on mouse events. Nothing is gained.
 *
 * Content drag is the opposite case, because of one fact: **the WebView already
 * makes selected text draggable, natively, and you cannot usefully turn that
 * off.** Reimplementing it with pointer events means calling `preventDefault` on
 * a mousedown over selected text, which is the same gesture that extends a
 * selection — so the cure breaks selecting. Going with the native drag also buys
 * the one thing that is genuinely hard to fake: a correct drag image (the
 * translucent text itself, rendered by the OS) that follows the cursor outside
 * our own coordinate space.
 *
 * So the rule is: the payload decides the mechanism. A rectangle is ours to
 * move, so we move it. Text belongs to the document's own selection model, so we
 * ride it.
 *
 * ## The two things HTML5 DnD will get wrong if you let it
 *
 *   1. **`dragover` must `preventDefault()`.** Without it the drop target is not
 *      a drop target: no `drop` event fires, the cursor shows "no entry", and
 *      the user concludes the feature does not exist. There is no error anywhere.
 *      `dropEffect` has to be set there too, or the cursor lies about what is
 *      about to happen.
 *   2. **`dragleave` fires when the pointer crosses onto a child element.** A
 *      naive `onDragLeave={() => setOver(false)}` makes the highlight flicker
 *      over any target with children — which the chat sidebar certainly has.
 *      `createDropDepth` below counts enters against leaves so the highlight
 *      tracks the target, not its internals.
 *
 * ## What is in the payload, and why there are two MIME types
 *
 * `text/plain` is set so a drag out of Astral into any other app still works,
 * and so a drag *in* from another app (a browser, an editor) is still
 * understood. The custom type carries what `text/plain` cannot: which panel the
 * text came from and what that panel was called, which is what lets the chat say
 * "from Hacker News" instead of "some text". A drop with only `text/plain` is
 * accepted with the source left unnamed, because refusing it would mean refusing
 * every drag that did not start inside Astral.
 */

import type { DataItem } from '../store/data';

/** Our own drag type, so an Astral-to-Astral drag carries its provenance. */
export const ASTRAL_SELECTION_MIME = 'application/x-astral-selection';

/**
 * The shortest selection worth carrying.
 *
 * Three characters, the same floor `SelectionToolbar` uses to decide a selection
 * is deliberate. Below it a drag is almost always a mis-click on a word boundary.
 */
export const MIN_DRAG_TEXT = 3;

/**
 * The longest. `agent-action.ts` truncates each item's body at 11,000 characters
 * before sending (the gateway validates at 12,000), so anything past that would
 * be carried across the screen and then thrown away. Truncating at the source
 * means the chip the user sees reflects what the agent will actually read.
 */
export const MAX_DRAG_TEXT = 11_000;

export interface TextDragPayload {
  kind: 'text-selection';
  text: string;
  /** The panel the text came from, when the drag started inside Astral. */
  panelId?: string;
  /** That panel's title, for the chip the chat shows. */
  sourceTitle?: string;
  /** The service that panel belongs to, so the attached item is attributed. */
  serviceId?: string;
}

/** The parts of `DataTransfer` this module needs — so it is testable without a DOM. */
export interface DataTransferLike {
  readonly types: readonly string[];
  getData(format: string): string;
}

/** Clean up and bound a selection string. Returns null when it is not worth carrying. */
export function normalizeDragText(raw: string): string | null {
  const text = raw.trim();
  if (text.length < MIN_DRAG_TEXT) return null;
  return text.length > MAX_DRAG_TEXT ? `${text.slice(0, MAX_DRAG_TEXT)}\n\n…(truncated)` : text;
}

export function encodeTextDrag(payload: TextDragPayload): string {
  return JSON.stringify(payload);
}

/**
 * Read a drop.
 *
 * Prefers our own type and falls back to `text/plain`, so a drag from outside
 * Astral is still accepted — just without a named source. Returns `null` for
 * anything else, including files: a dropped file is not text and quietly turning
 * it into the string "[object File]" would be worse than ignoring it.
 */
export function readTextDrag(dt: DataTransferLike | null | undefined): TextDragPayload | null {
  if (!dt) return null;
  const own = dt.getData(ASTRAL_SELECTION_MIME);
  if (own) {
    const parsed = parseOwn(own);
    if (parsed) return parsed;
  }
  const plain = normalizeDragText(dt.getData('text/plain') ?? '');
  return plain ? { kind: 'text-selection', text: plain } : null;
}

function parseOwn(json: string): TextDragPayload | null {
  try {
    const raw: unknown = JSON.parse(json);
    if (typeof raw !== 'object' || raw === null) return null;
    const rec = raw as Record<string, unknown>;
    if (rec.kind !== 'text-selection' || typeof rec.text !== 'string') return null;
    const text = normalizeDragText(rec.text);
    if (!text) return null;
    return {
      kind: 'text-selection',
      text,
      ...(typeof rec.panelId === 'string' ? { panelId: rec.panelId } : {}),
      ...(typeof rec.sourceTitle === 'string' ? { sourceTitle: rec.sourceTitle } : {}),
      ...(typeof rec.serviceId === 'string' ? { serviceId: rec.serviceId } : {}),
    };
  } catch {
    // Someone else's custom type with the same name, or a truncated transfer.
    // Falling through to text/plain is strictly better than failing the drop.
    return null;
  }
}

/**
 * Turn a dropped payload into the item the chat attaches.
 *
 * `uadp:text_selection` is not invented here — `SelectionToolbar`'s "Ask AI"
 * button already builds exactly this shape and puts it in `selectionStore`,
 * which is what makes the drop land in a path that already works end to end:
 * the input bar shows a chip and a count, the placeholder changes to the
 * selection one, and Enter runs `runAgentAction('ask', …)` with whatever the
 * user typed as the question. Dragging text to the chat and pressing the Ask AI
 * button are therefore the *same* operation reached two ways, which is the
 * reason to prefer this over anything that writes into the input box.
 *
 * `summary` is the first 200 characters because that is what the selection chip
 * renders; `body` is the whole thing because that is what the agent reads.
 */
export function selectionItemFromDrag(
  payload: TextDragPayload,
  opts: { fallbackTitle: string; now?: number },
): DataItem {
  const now = opts.now ?? Date.now();
  return {
    id: `drag-${now}-${Math.random().toString(36).slice(2, 8)}`,
    serviceId: payload.serviceId ?? 'astral',
    uadpType: 'uadp:text_selection',
    data: {
      title: payload.sourceTitle?.trim() || opts.fallbackTitle,
      body: payload.text,
      summary: payload.text.slice(0, 200),
    },
    receivedAt: now,
  };
}

/**
 * Enter/leave counting for a drop target.
 *
 * `dragenter` and `dragleave` both fire as the pointer crosses between a target
 * and its descendants, so the only reliable "am I still over this target" is the
 * difference between the two counts. Returns plain functions rather than a Solid
 * primitive so it is testable and reusable from both chat surfaces.
 */
export function createDropDepth(onChange: (over: boolean) => void): {
  enter(): void;
  leave(): void;
  reset(): void;
} {
  let depth = 0;
  return {
    enter() {
      depth += 1;
      if (depth === 1) onChange(true);
    },
    leave() {
      depth = Math.max(0, depth - 1);
      if (depth === 0) onChange(false);
    },
    reset() {
      depth = 0;
      onChange(false);
    },
  };
}
