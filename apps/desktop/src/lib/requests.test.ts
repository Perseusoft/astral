import { describe, expect, it } from 'vitest';
import type { RequestBrief, RequestHistoryEntry, SavedRequest } from './commands';
import {
  clampRepeat, diffRuns, draftFromSaved, draftToRequest, emptyDraft, folderOf, formatBytes, formatMs, groupByFolder,
  histogramBuckets, isWriteMethod, knownVarNames, offsetToLineCol, parseStatusSpec, prettyJson, splitVars, statusFamily,
  STATUS_COLOR, timingBars, unresolvedVars, validateJson, varNames,
} from './requests';

describe('variables', () => {
  it('splits text losslessly into plain and variable segments', () => {
    const text = '{{baseUrl}}/api/{{ id }}/x';
    const segs = splitVars(text);
    expect(segs.map((s) => s.text).join('')).toBe(text);
    expect(segs.filter((s) => s.name).map((s) => s.name)).toEqual(['baseUrl', 'id']);
  });

  it('lists distinct names in order of appearance', () => {
    expect(varNames('{{a}} {{b}}', undefined, '{{a}}{{c}}')).toEqual(['a', 'b', 'c']);
  });

  it('flags names that are neither built in nor known', () => {
    const known = knownVarNames([[{ name: 'apiToken', source: 'keychain', set: false }, { name: 'sku', source: 'plain' }]]);
    expect(unresolvedVars(['baseUrl', '$uuid', 'sku', 'apiToken', 'other'], known)).toEqual(['apiToken', 'other']);
  });

  it('counts a set secret and a non-empty run value as known', () => {
    const known = knownVarNames([[{ name: 'apiToken', source: 'keychain', set: true }]], { x: '1', y: '' });
    expect(known.has('apiToken')).toBe(true);
    expect(known.has('x')).toBe(true);
    expect(known.has('y')).toBe(false);
  });
});

describe('validateJson', () => {
  it('accepts valid JSON, empty text and variables in any position', () => {
    expect(validateJson('{"a":1}').ok).toBe(true);
    expect(validateJson('   ').ok).toBe(true);
    expect(validateJson('{"sku":"{{sku}}","qty":{{qty}}}').ok).toBe(true);
  });

  it('reports line and column of the first error', () => {
    const r = validateJson('{\n  "a": 1,\n  "b": ,\n}');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.line).toBe(3);
      expect(r.col).toBeGreaterThan(1);
    }
  });

  it('puts an unexpected end at the end of the text', () => {
    const r = validateJson('{"a":');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.line).toBe(1);
  });

  it('computes offsets across lines', () => {
    expect(offsetToLineCol('ab\ncd', 4)).toEqual({ line: 2, col: 2 });
  });

  it('pretty-prints JSON and returns null for anything else', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson('<html>')).toBeNull();
  });
});

describe('status and numbers', () => {
  it('maps status to a family and a colour', () => {
    expect(statusFamily(204)).toBe('2xx');
    expect(statusFamily(404)).toBe('4xx');
    expect(statusFamily(503)).toBe('5xx');
    expect(statusFamily(null)).toBe('none');
    expect(statusFamily(99)).toBe('none');
    expect(STATUS_COLOR[statusFamily(200)]).toBe('var(--green)');
    expect(STATUS_COLOR[statusFamily(500)]).toBe('var(--red)');
  });

  it('formats ms and bytes', () => {
    expect(formatMs(142.4)).toBe('142 ms');
    expect(formatMs(4.25)).toBe('4.3 ms'.replace('4.3', (4.25).toFixed(1)));
    expect(formatMs(12345)).toBe('12.3 s');
    expect(formatMs(null)).toBe('–');
    expect(formatBytes(312)).toBe('312 B');
    expect(formatBytes(2048)).toBe('2 KB');
  });
});

describe('timing bars', () => {
  it('shares the bar between the measured phases', () => {
    const bars = timingBars({ dns_ms: 1, ttfb_ms: 3, download_ms: 4, total_ms: 8 });
    expect(bars.map((b) => b.key)).toEqual(['dns', 'ttfb', 'download']);
    expect(bars.reduce((s, b) => s + b.fraction, 0)).toBeCloseTo(1);
    expect(bars[2].fraction).toBeCloseTo(0.5);
  });

  it('leaves out an unmeasured phase and falls back to the total', () => {
    expect(timingBars({ dns_ms: null, ttfb_ms: 10, download_ms: null, total_ms: 10 }).map((b) => b.key)).toEqual(['ttfb']);
    expect(timingBars({ dns_ms: null, ttfb_ms: null, download_ms: null, total_ms: 50 })).toEqual([{ key: 'ttfb', ms: 50, fraction: 1 }]);
    expect(timingBars(null)).toEqual([]);
  });
});

describe('histogramBuckets', () => {
  it('counts every sample once', () => {
    const b = histogramBuckets([10, 11, 12, 50, 100], 4);
    expect(b).toHaveLength(4);
    expect(b.reduce((s, x) => s + x.count, 0)).toBe(5);
    expect(b[3].count).toBe(1);
  });

  it('handles equal and empty samples', () => {
    expect(histogramBuckets([7, 7, 7])).toEqual([{ from: 7, to: 7, count: 3 }]);
    expect(histogramBuckets([])).toEqual([]);
  });
});

describe('history diff', () => {
  const e = (over: Partial<RequestHistoryEntry>): RequestHistoryEntry => ({ runId: 'r', name: 'n', at: 1, passed: true, repeats: 1, ...over });
  it('reports status change and ms delta', () => {
    expect(diffRuns(e({ status: 500, ms: 300, passed: false }), e({ status: 200, ms: 100 }))).toEqual({ status: '200 → 500', deltaMs: 200, verdictChanged: true });
    expect(diffRuns(e({ status: 200, ms: 90 }), e({ status: 200, ms: 100 }))).toEqual({ status: null, deltaMs: -10, verdictChanged: false });
    expect(diffRuns(e({}), undefined)).toBeNull();
  });
});

describe('list', () => {
  const b = (id: string, over: Partial<RequestBrief> = {}): RequestBrief => ({
    id, name: id, method: 'GET', url: '{{baseUrl}}/x', transport: 'auto', summary: id, ...over,
  });
  it('groups by folder with the top level first and filters', () => {
    const list = [b('orders/create'), b('ping'), b('auth/login'), b('orders/list', { method: 'POST' })];
    expect(groupByFolder(list).map((g) => g.folder)).toEqual(['', 'auth', 'orders']);
    expect(groupByFolder(list, 'post').flatMap((g) => g.items.map((i) => i.id))).toEqual(['orders/list']);
    expect(folderOf('orders/create')).toBe('orders');
    expect(folderOf('ping')).toBe('');
  });
});

describe('draft', () => {
  const saved: SavedRequest = {
    version: 1, name: 'Create order', method: 'POST', url: '{{baseUrl}}/api/orders',
    query: { dryRun: 'true' }, headers: { authorization: 'Bearer {{apiToken}}' },
    body: { type: 'json', json: { sku: '{{sku}}', qty: 2 } },
    expect: { status: 201, maxMs: 800, contains: 'pending', jsonPath: [{ path: '$.id', exists: true }, { path: '$.status', equals: 'pending' }] },
  };

  it('round-trips a saved request', () => {
    expect(draftToRequest(draftFromSaved(saved, 'orders/create'))).toEqual(saved);
  });

  it('parses status specs', () => {
    expect(parseStatusSpec('201')).toBe(201);
    expect(parseStatusSpec('2XX')).toBe('2xx');
    expect(parseStatusSpec('200, 204')).toEqual([200, 204]);
    expect(parseStatusSpec('nope')).toBeUndefined();
  });

  it('keeps a body with a bare variable as JSON text instead of dropping it', () => {
    const d = { ...emptyDraft(), bodyType: 'json' as const, bodyText: '{"qty":{{qty}}}' };
    expect(draftToRequest(d).body).toEqual({ type: 'text', text: '{"qty":{{qty}}}', contentType: 'application/json' });
  });

  it('leaves empty optional parts out', () => {
    const r = draftToRequest({ ...emptyDraft(), name: 'x', url: 'http://localhost:1/' });
    expect(Object.keys(r).sort()).toEqual(['method', 'name', 'url', 'version']);
  });

  it('knows which methods write and clamps repeat', () => {
    expect(isWriteMethod('post')).toBe(true);
    expect(isWriteMethod('GET')).toBe(false);
    expect([clampRepeat(0), clampRepeat(7.4), clampRepeat(99), clampRepeat(NaN)]).toEqual([1, 7, 50, 1]);
  });
});
