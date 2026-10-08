import { describe, expect, it, vi } from 'vitest';
import {
  ASTRAL_SELECTION_MIME,
  MAX_DRAG_TEXT,
  MIN_DRAG_TEXT,
  createDropDepth,
  encodeTextDrag,
  normalizeDragText,
  readTextDrag,
  selectionItemFromDrag,
  type DataTransferLike,
} from './content-drag';

/**
 * The payload half of content drag, which is the half that can be tested.
 *
 * The gesture cannot: whether a real `dragstart` fires in the Tauri WebView over
 * selected text, whether the OS draws the drag image, and whether `dragover`'s
 * `preventDefault` makes the chat a drop target are all facts about a browser
 * and were checked by hand. What IS testable is everything between the two: what
 * goes into the transfer, what comes back out of an unknown one, and what the
 * chat ends up attaching. Those are the parts where a silent wrong answer would
 * never be noticed.
 */

function transfer(data: Record<string, string>): DataTransferLike {
  return {
    types: Object.keys(data),
    getData: (format: string) => data[format] ?? '',
  };
}

describe('normalizeDragText', () => {
  it('refuses a selection too short to be deliberate', () => {
    expect(normalizeDragText('  a  ')).toBeNull();
    expect(normalizeDragText('')).toBeNull();
    expect(normalizeDragText('ab')).toBeNull();
    expect(normalizeDragText('abc')).toBe('abc');
    expect(MIN_DRAG_TEXT).toBe(3);
  });

  it('trims, because a double-click selection carries its trailing space', () => {
    expect(normalizeDragText('\n  Hacker News  \n')).toBe('Hacker News');
  });

  it('truncates at the length the gateway will actually read', () => {
    const long = 'x'.repeat(MAX_DRAG_TEXT + 500);
    const out = normalizeDragText(long)!;
    expect(out.startsWith('x'.repeat(MAX_DRAG_TEXT))).toBe(true);
    expect(out.endsWith('…(truncated)')).toBe(true);
    // Truncating here rather than at send time is the point: the chip the user
    // sees is the text the agent gets.
    expect(out.length).toBeLessThan(long.length);
  });
});

describe('readTextDrag', () => {
  it('reads our own type, with provenance', () => {
    const dt = transfer({
      [ASTRAL_SELECTION_MIME]: encodeTextDrag({
        kind: 'text-selection',
        text: 'the quick brown fox',
        panelId: 'p1',
        sourceTitle: 'Hacker News',
        serviceId: 'hn',
      }),
      'text/plain': 'the quick brown fox',
    });
    expect(readTextDrag(dt)).toEqual({
      kind: 'text-selection',
      text: 'the quick brown fox',
      panelId: 'p1',
      sourceTitle: 'Hacker News',
      serviceId: 'hn',
    });
  });

  it('accepts a drag from outside Astral, unattributed', () => {
    const dt = transfer({ 'text/plain': 'pasted from a browser' });
    expect(readTextDrag(dt)).toEqual({ kind: 'text-selection', text: 'pasted from a browser' });
  });

  it('falls back to text/plain when our own type is junk', () => {
    const dt = transfer({
      [ASTRAL_SELECTION_MIME]: '{not json',
      'text/plain': 'still useful',
    });
    expect(readTextDrag(dt)?.text).toBe('still useful');
  });

  it('falls back when our own type is valid JSON of the wrong shape', () => {
    const dt = transfer({
      [ASTRAL_SELECTION_MIME]: JSON.stringify({ kind: 'something-else', text: 'x' }),
      'text/plain': 'the real text',
    });
    expect(readTextDrag(dt)?.text).toBe('the real text');
  });

  it('drops provenance fields that are not strings', () => {
    const dt = transfer({
      [ASTRAL_SELECTION_MIME]: JSON.stringify({
        kind: 'text-selection',
        text: 'body text here',
        panelId: 42,
        sourceTitle: { nope: true },
      }),
    });
    expect(readTextDrag(dt)).toEqual({ kind: 'text-selection', text: 'body text here' });
  });

  it('refuses a drop with nothing textual in it', () => {
    expect(readTextDrag(transfer({ 'Files': '' }))).toBeNull();
    expect(readTextDrag(transfer({}))).toBeNull();
    expect(readTextDrag(null)).toBeNull();
  });

  it('refuses a drop whose only text is too short', () => {
    expect(readTextDrag(transfer({ 'text/plain': 'a' }))).toBeNull();
  });
});

describe('selectionItemFromDrag', () => {
  it('builds the same shape the Ask AI button already builds', () => {
    const item = selectionItemFromDrag(
      { kind: 'text-selection', text: 'a long body', sourceTitle: 'Hacker News', serviceId: 'hn' },
      { fallbackTitle: 'Selected text', now: 1_700_000_000_000 },
    );
    expect(item.uadpType).toBe('uadp:text_selection');
    expect(item.serviceId).toBe('hn');
    expect(item.receivedAt).toBe(1_700_000_000_000);
    expect(item.data).toEqual({ title: 'Hacker News', body: 'a long body', summary: 'a long body' });
  });

  it('attributes an outside drag to Astral itself and names it from the caller', () => {
    const item = selectionItemFromDrag(
      { kind: 'text-selection', text: 'from elsewhere' },
      { fallbackTitle: 'Selected text' },
    );
    expect(item.serviceId).toBe('astral');
    expect(item.data.title).toBe('Selected text');
  });

  it('uses the fallback title when the source title is blank', () => {
    const item = selectionItemFromDrag(
      { kind: 'text-selection', text: 'body', sourceTitle: '   ' },
      { fallbackTitle: 'Selected text' },
    );
    expect(item.data.title).toBe('Selected text');
  });

  it('summarises at 200 characters, which is what the chip renders', () => {
    const text = 'y'.repeat(500);
    const item = selectionItemFromDrag({ kind: 'text-selection', text }, { fallbackTitle: 'x' });
    expect(item.data.summary).toHaveLength(200);
    expect(item.data.body).toHaveLength(500);
  });

  it('gives every drop its own id, so two drags are two attachments', () => {
    const a = selectionItemFromDrag({ kind: 'text-selection', text: 'one' }, { fallbackTitle: 'x', now: 1 });
    const b = selectionItemFromDrag({ kind: 'text-selection', text: 'two' }, { fallbackTitle: 'x', now: 1 });
    expect(a.id).not.toBe(b.id);
  });
});

describe('createDropDepth', () => {
  it('stays over the target while the pointer crosses onto its children', () => {
    const onChange = vi.fn();
    const depth = createDropDepth(onChange);
    depth.enter(); // onto the sidebar
    depth.enter(); // onto a message inside it
    depth.leave(); // off the message, still inside the sidebar
    expect(onChange.mock.calls).toEqual([[true]]);
    depth.leave(); // off the sidebar
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it('never goes negative, so a stray leave cannot invert the next enter', () => {
    const onChange = vi.fn();
    const depth = createDropDepth(onChange);
    depth.leave();
    depth.enter();
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('resets on drop, because no leave follows a successful drop', () => {
    const onChange = vi.fn();
    const depth = createDropDepth(onChange);
    depth.enter();
    depth.enter();
    depth.reset();
    expect(onChange).toHaveBeenLastCalledWith(false);
    depth.enter();
    expect(onChange).toHaveBeenLastCalledWith(true);
  });
});
