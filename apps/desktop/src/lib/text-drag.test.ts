import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTextDropTarget, installTextDragSource } from './text-drag';
import { ASTRAL_SELECTION_MIME, encodeTextDrag } from './content-drag';
import { selectionStore } from '../store/selection';

/**
 * The drop contract, which is the one part of HTML5 drag-and-drop that fails
 * silently.
 *
 * `dragover` without `preventDefault()` is not an error: no exception, no
 * warning, no console line. The element simply is not a drop target, the cursor
 * shows "no entry", and the feature appears not to exist. There is nothing to
 * notice in a code review and nothing to see in a screenshot, so it is asserted
 * here instead.
 *
 * What is still NOT tested, and cannot be from node: whether the WebView starts
 * a native drag at all, whether the OS draws the drag image, whether these
 * handlers are wired to the right elements, and whether Tauri's own file-drop
 * handler (now disabled — see `text-drag.ts`) would have swallowed the lot on
 * Windows. Those were checked by reading and by hand.
 */

interface FakeDrag {
  event: DragEvent;
  prevented: () => boolean;
  stopped: () => boolean;
  dropEffect: () => string;
}

function dragEvent(types: string[], data: Record<string, string> = {}): FakeDrag {
  let prevented = false;
  let stopped = false;
  const dt = {
    types,
    dropEffect: 'none',
    effectAllowed: 'none',
    getData: (format: string) => data[format] ?? '',
    setData: (format: string, value: string) => {
      data[format] = value;
    },
  };
  const event = {
    dataTransfer: dt,
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  } as unknown as DragEvent;
  return { event, prevented: () => prevented, stopped: () => stopped, dropEffect: () => dt.dropEffect };
}

const TEXT_DRAG = (text = 'a selection worth dragging', extra: Record<string, string> = {}) =>
  dragEvent(['text/plain', ...Object.keys(extra)], { 'text/plain': text, ...extra });

beforeEach(() => {
  selectionStore.clear();
});
afterEach(() => {
  selectionStore.clear();
  vi.unstubAllGlobals();
});

describe('the drop target', () => {
  it('claims a text drag on dragover, or it is not a drop target at all', () => {
    const drop = createTextDropTarget(() => {});
    const over = TEXT_DRAG();
    drop.onDragOver(over.event);
    expect(over.prevented()).toBe(true);
    // And the cursor has to agree with what is about to happen.
    expect(over.dropEffect()).toBe('copy');
  });

  it('leaves a drag it cannot read alone', () => {
    const drop = createTextDropTarget(() => {});
    const files = dragEvent(['Files']);
    drop.onDragOver(files.event);
    expect(files.prevented()).toBe(false);
    expect(files.dropEffect()).toBe('none');
  });

  it('highlights while over the target, including over its children', () => {
    const seen: boolean[] = [];
    const drop = createTextDropTarget((over) => seen.push(over));
    drop.onDragEnter(TEXT_DRAG().event); // the sidebar
    drop.onDragEnter(TEXT_DRAG().event); // a message inside it
    drop.onDragLeave(TEXT_DRAG().event); // off the message
    expect(seen).toEqual([true]);
    drop.onDragLeave(TEXT_DRAG().event); // off the sidebar
    expect(seen).toEqual([true, false]);
  });

  it('clears the highlight on drop, since no dragleave follows one', () => {
    const seen: boolean[] = [];
    const drop = createTextDropTarget((over) => seen.push(over));
    drop.onDragEnter(TEXT_DRAG().event);
    drop.onDrop(TEXT_DRAG().event);
    expect(seen).toEqual([true, false]);
  });

  it('attaches the text as context rather than doing anything else with it', () => {
    const drop = createTextDropTarget(() => {});
    drop.onDrop(TEXT_DRAG('the body of an article').event);

    expect(selectionStore.count).toBe(1);
    const item = selectionStore.items[0]!.item;
    expect(item.uadpType).toBe('uadp:text_selection');
    expect(item.data.body).toBe('the body of an article');
  });

  it('keeps the source panel, so the chat can say where the text came from', () => {
    const drop = createTextDropTarget(() => {});
    const payload = encodeTextDrag({
      kind: 'text-selection',
      text: 'eleven paragraphs of manifesto',
      panelId: 'panel-7',
      sourceTitle: 'Astral',
      serviceId: 'astral-site',
    });
    drop.onDrop(TEXT_DRAG('eleven paragraphs of manifesto', { [ASTRAL_SELECTION_MIME]: payload }).event);

    expect(selectionStore.items[0]!.panelId).toBe('panel-7');
    expect(selectionStore.items[0]!.item.data.title).toBe('Astral');
    expect(selectionStore.items[0]!.item.serviceId).toBe('astral-site');
  });

  it('two drops are two attachments', () => {
    const drop = createTextDropTarget(() => {});
    drop.onDrop(TEXT_DRAG('first thing').event);
    drop.onDrop(TEXT_DRAG('second thing').event);
    expect(selectionStore.count).toBe(2);
  });

  it('takes the drop, so nothing underneath also handles it', () => {
    const drop = createTextDropTarget(() => {});
    const e = TEXT_DRAG();
    drop.onDrop(e.event);
    expect(e.prevented()).toBe(true);
    expect(e.stopped()).toBe(true);
  });

  it('attaches nothing, and claims nothing, for a drop it cannot read', () => {
    const drop = createTextDropTarget(() => {});
    const files = dragEvent(['Files']);
    drop.onDrop(files.event);
    expect(selectionStore.count).toBe(0);
    expect(files.prevented()).toBe(false);
  });
});

describe('the drag source', () => {
  /** A `document` whose listeners can be fired by hand. */
  function stubDocument() {
    const listeners: Record<string, ((e: Event) => void)[]> = {};
    vi.stubGlobal('document', {
      addEventListener: (type: string, fn: (e: Event) => void) => {
        (listeners[type] ??= []).push(fn);
      },
      removeEventListener: (type: string, fn: (e: Event) => void) => {
        listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
      },
    });
    return {
      fire(type: string, e: unknown) {
        for (const fn of listeners[type] ?? []) fn(e as Event);
      },
      count(type: string) {
        return (listeners[type] ?? []).length;
      },
    };
  }

  function stubSelection(text: string | null) {
    vi.stubGlobal('window', {
      getSelection: () =>
        text === null ? { isCollapsed: true, toString: () => '', anchorNode: null } : { isCollapsed: false, toString: () => text, anchorNode: null },
    });
  }

  it('annotates a text drag with text/plain and our own type', () => {
    const doc = stubDocument();
    stubSelection('something the user highlighted');
    const detach = installTextDragSource();

    const e = dragEvent([]);
    doc.fire('dragstart', e.event);
    expect(e.event.dataTransfer!.getData('text/plain')).toBe('something the user highlighted');
    expect(JSON.parse(e.event.dataTransfer!.getData(ASTRAL_SELECTION_MIME)).kind).toBe('text-selection');
    detach();
  });

  it('leaves a drag with no selection completely alone — that is an image or a link', () => {
    const doc = stubDocument();
    stubSelection(null);
    const detach = installTextDragSource();

    const e = dragEvent([]);
    doc.fire('dragstart', e.event);
    expect(e.event.dataTransfer!.getData('text/plain')).toBe('');
    expect(e.event.dataTransfer!.getData(ASTRAL_SELECTION_MIME)).toBe('');
    detach();
  });

  it('ignores a selection too short to be deliberate', () => {
    const doc = stubDocument();
    stubSelection('a');
    const detach = installTextDragSource();

    const e = dragEvent([]);
    doc.fire('dragstart', e.event);
    expect(e.event.dataTransfer!.getData('text/plain')).toBe('');
    detach();
  });

  it('detaches, so a remounted canvas does not annotate twice', () => {
    const doc = stubDocument();
    stubSelection('a selection');
    const detach = installTextDragSource();
    expect(doc.count('dragstart')).toBe(1);
    detach();
    expect(doc.count('dragstart')).toBe(0);
  });
});
