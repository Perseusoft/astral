import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { setLanguage } from '../store/language';
import { loadLocale } from '../i18n';

// Spanish is loaded on demand; these tests assert Spanish output.
beforeAll(async () => {
  await loadLocale('es');
});
import type { PerfRecord } from './commands';
import { EMPTY_ACTIVITY, applyActivity, buildRequestPrompt, buildTabSummary, timingPhases, timingSegments, timingTitle } from './devtools';
import * as fx from './devtools.fixtures';
import {
  buildPerfPrompt,
  compareLoad,
  describeLcpElement,
  latestRecord,
  median,
  mergePerf,
  navTimeline,
  pageKey,
  perfHints,
  perfSummaryLines,
  poorVitalCount,
  rateValue,
  resourcesByWeight,
  trendOf,
  trendText,
  vitalRating,
  vitalText,
} from './devtools-perf';

/**
 * Performance tab (#33), the pure rules. Pins the contract's two traps: rows
 * keyed by record `id` (its `navId` changes once, the newest `seq` wins), and
 * pending / unsupported metrics never read as 0.
 */

beforeEach(() => setLanguage('es'));

describe('merging records', () => {
  it('keys by id: a record re-sent with its real navId replaces the early copy', () => {
    const a = mergePerf([], [fx.PERF_LOAD_EARLY]);
    const b = mergePerf(a, [fx.PERF_LOAD]);
    expect(b).toHaveLength(1);
    expect(b[0].navId).toBe(1);
    expect(b[0].phase).toBe('loaded');
  });

  it('a stale copy arriving late does not win; junk is ignored', () => {
    const list = mergePerf([fx.PERF_LOAD], [fx.PERF_LOAD_EARLY, { id: 3 }, null]);
    expect(list).toHaveLength(1);
    expect(list[0].seq).toBe(16);
  });

  it('orders by navigation start and caps the oldest', () => {
    const list = mergePerf([], [fx.PERF_RELOAD, fx.PERF_LOAD]);
    expect(list.map((r) => r.id)).toEqual(['doc-a', 'doc-b']);
    expect(latestRecord(list)?.id).toBe('doc-b');
    const many = Array.from({ length: 60 }, (_, i): PerfRecord => ({ ...fx.PERF_LOAD, id: `d${i}`, seq: i + 1, ts: fx.DT_T0 + i }));
    const capped = mergePerf([], many);
    expect(capped).toHaveLength(50);
    expect(capped[0].id).toBe('d10');
  });

  it('applyActivity carries perf and its sinceSeq', () => {
    const s = applyActivity(EMPTY_ACTIVITY, { perf: [fx.PERF_LOAD_EARLY, fx.PERF_LOAD], perfSeq: 20 });
    expect(s.perf.map((r) => r.id)).toEqual(['doc-a']);
    expect(s.perfSeq).toBe(20);
    expect(applyActivity(s, { perf: [fx.PERF_RELOAD] }).perfSeq).toBe(27);
  });

  it('pageKey is origin + path', () => {
    expect(pageKey('https://shop.example.com/orders/42?x=1#top')).toBe('https://shop.example.com/orders/42');
  });
});

describe('vitals', () => {
  it('rates with the web-vitals thresholds', () => {
    expect(rateValue('lcp', 2500)).toBe('good');
    expect(rateValue('lcp', 3000)).toBe('needs-improvement');
    expect(rateValue('lcp', 4001)).toBe('poor');
    expect(rateValue('cls', 0.3)).toBe('poor');
    expect(vitalRating('fcp', { status: 'measured', value: 2000 })).toBe('needs-improvement');
  });

  it('never shows a pending or unsupported metric as 0', () => {
    expect(vitalRating('cls', { status: 'unsupported', value: 0 })).toBeNull();
    expect(vitalText('cls', { status: 'unsupported' })).toMatch(/^No soportado por /);
    expect(vitalText('inp', { status: 'pending' })).toBe('Interactúa con la página para medirlo');
    expect(vitalText('lcp', { status: 'pending', value: 0 })).toBe('Esperando…');
    expect(vitalText('lcp', { status: 'measured', value: 3240 })).toBe('3,2 s');
    expect(vitalText('cls', { status: 'measured', value: 0.05 })).toBe('0,05');
  });

  it('counts poor vitals for the tab badge', () => {
    expect(poorVitalCount(fx.PERF_LOAD)).toBe(0);
    expect(poorVitalCount(fx.PERF_RELOAD)).toBe(1);
    expect(poorVitalCount(null)).toBe(0);
  });

  it('describes the LCP element in plain words', () => {
    expect(describeLcpElement('img https://shop.example.com/img/hero.png?v=2')).toBe('la imagen hero.png');
    expect(describeLcpElement('h1')).toBe('el elemento <h1>');
    expect(describeLcpElement('div https://x.example/bg.jpg')).toBe('el elemento <div> (bg.jpg)');
    expect(describeLcpElement('')).toBeNull();
  });
});

describe('timeline and weight', () => {
  it('lays the phases back from the first byte and orders the markers', () => {
    const tl = navTimeline(fx.PERF_LOAD);
    expect(tl.phases.map((p) => p.key)).toEqual(['dns', 'connect', 'tls', 'wait', 'download']);
    const wait = tl.phases.find((p) => p.key === 'wait')!;
    expect(wait.start + wait.ms).toBe(190);
    const tls = tl.phases.find((p) => p.key === 'tls')!;
    expect(tls.ms).toBe(22);
    expect(tl.phases.find((p) => p.key === 'connect')!.ms).toBe(18);
    expect(tl.marks.map((m) => m.key)).toEqual(['domInteractive', 'domContentLoaded', 'fcp', 'lcp', 'load']);
    expect(tl.span).toBe(3400);
  });

  it('has no first-paint mark where the engine gives none (WebKit)', () => {
    expect(navTimeline(fx.PERF_LOAD).marks.some((m) => m.key === 'fp')).toBe(false);
    expect(navTimeline({ ...fx.PERF_LOAD, fpMs: 400 }).marks.some((m) => m.key === 'fp')).toBe(true);
  });

  it('sorts resource types heaviest first', () => {
    const shuffled = { ...fx.PERF_LOAD, resources: { ...fx.PERF_LOAD.resources, byType: [...fx.PERF_LOAD.resources.byType].reverse() } };
    expect(resourcesByWeight(shuffled).map((x) => x.initiatorType)).toEqual(['img', 'script', 'link']);
  });
});

describe('hints', () => {
  it('names the LCP element, the heavy part and the restricted resources', () => {
    const hints = perfHints(fx.PERF_LOAD);
    expect(hints[0].key).toBe('lcp');
    expect(hints[0].text).toBe('LCP lento: la imagen hero.png tarda 3,2 s en aparecer.');
    expect(hints.find((h) => h.key === 'heavy')?.text).toContain('Imágenes');
    expect(hints.find((h) => h.key === 'restricted')?.tone).toBe('info');
    expect(hints.some((h) => h.key === 'cls')).toBe(false);
  });

  it('says so when everything measured is good, and never while loading', () => {
    const good: PerfRecord = { ...fx.PERF_RELOAD, vitals: { ...fx.PERF_RELOAD.vitals, inp: { status: 'pending' } }, resources: { count: 1, transferBytes: 1000, decodedBytes: 1000, restricted: 0, byType: [] } };
    expect(perfHints(good).map((h) => h.key)).toEqual(['good']);
    expect(perfHints({ ...good, phase: 'loading' }).map((h) => h.key)).toEqual([]);
  });

  it('flags a poor INP', () => {
    expect(perfHints(fx.PERF_RELOAD).find((h) => h.key === 'inp')?.tone).toBe('poor');
  });
});

describe('comparing loads', () => {
  it('compares a load against the median of the ones before', () => {
    const c = compareLoad(fx.PERF_HISTORY, 0);
    const lcp = c.find((x) => x.metric === 'lcp')!;
    expect(lcp.median).toBe((3240 + 4600) / 2);
    expect(lcp.over).toBe(2);
    expect(lcp.trend).toBe('faster');
    expect(compareLoad(fx.PERF_HISTORY, 2)).toEqual([]);
  });

  it('trends ignore noise', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
    expect(trendOf(1030, 1000)).toBe('same');
    expect(trendOf(1500, 1000)).toBe('slower');
    expect(trendText(500, 1000)).toBe('↓ 50%');
    expect(trendText(1000, 1000)).toBe('=');
  });
});

describe('network timing', () => {
  it('adds the queue phase and takes TLS out of the connection in the stacked bar', () => {
    const r = { ...fx.ORDER_1, timing: { queueMs: 4, ...fx.ORDER_1.timing } };
    expect(timingPhases(r).map((p) => p.key)).toEqual(['queueMs', 'dnsMs', 'connectMs', 'tlsMs', 'ttfbMs', 'downloadMs']);
    const segs = timingSegments(r.timing);
    // The fixture's TLS (14 ms) is longer than its connection (8 ms): clamped, so the connection is all TLS.
    expect(segs.find((s) => s.key === 'connectMs')).toBeUndefined();
    expect(segs.find((s) => s.key === 'tlsMs')?.ms).toBe(8);
    const real = timingSegments({ connectMs: 30, tlsMs: 20, ttfbMs: 50 });
    expect(real.map((s) => [s.key, s.ms])).toEqual([['connectMs', 10], ['tlsMs', 20], ['ttfbMs', 50]]);
    expect(Math.round(segs.reduce((n, s) => n + s.pct, 0))).toBe(100);
    expect(timingTitle(r)).toContain('Cola 4 ms');
  });

  it('a restricted request has no phases and says why', () => {
    expect(timingSegments(fx.CDN_RESTRICTED.timing)).toEqual([]);
    expect(timingTitle(fx.CDN_RESTRICTED)).toBe('Fases ocultas: sin Timing-Allow-Origin');
    expect(buildRequestPrompt(fx.CDN_RESTRICTED)).toContain('Timing-Allow-Origin');
  });
});

describe('text for a model', () => {
  it('summarises the current document with vitals, weight, hints and history', () => {
    const lines = perfSummaryLines(fx.PERF_LOAD, fx.PERF_HISTORY).join('\n');
    expect(lines).toContain('https://shop.example.com/orders/42 · Cargada · navigate · h2');
    expect(lines).toContain('LCP 3,2 s (regular) [img https://shop.example.com/img/hero.png]');
    expect(lines).toContain('CLS No soportado por');
    expect(lines).toContain('INP Interactúa con la página para medirlo');
    expect(lines).not.toMatch(/CLS 0\b/);
    expect(lines).toContain('1 sin Timing-Allow-Origin');
    expect(lines).toContain('LCP de las últimas cargas de esta página (la más reciente primero): 1,3 s, 3,2 s, 4,6 s');
  });

  it('the tab summary has a performance section and a page_performance hint for agents', () => {
    const state = { ...applyActivity(EMPTY_ACTIVITY, { navigations: fx.ALL_NAVS, perf: [fx.PERF_LOAD, fx.PERF_RELOAD] }) };
    const withMcp = buildTabSummary({ state, issues: [], slowMs: 1000, mcpTabId: fx.DT_TAB, perfHistory: fx.PERF_HISTORY });
    expect(withMcp).toContain('**Rendimiento (página actual)**');
    expect(withMcp).toContain('INP 620 ms (malo)');
    expect(withMcp).toContain(`page_performance({"tabId":"${fx.DT_TAB}"})`);
    const local = buildTabSummary({ state, issues: [], slowMs: 1000 });
    expect(local).not.toContain('page_performance');
    const none = buildTabSummary({ state: { ...state, perf: [] }, issues: [], slowMs: 1000, mcpTabId: fx.DT_TAB });
    expect(none).not.toContain('Rendimiento');
    expect(none).not.toContain('page_performance');
  });

  it('"Ask AI" about performance', () => {
    const p = buildPerfPrompt(fx.PERF_LOAD, { mcpTabId: fx.DT_TAB });
    expect(p.startsWith('Revisa el rendimiento de /orders/42')).toBe(true);
    expect(p).toContain('page_performance');
    expect(buildPerfPrompt(fx.PERF_LOAD)).not.toContain('page_performance');
  });
});
