import { describe, expect, it } from 'vitest';
import type { LocalService, LocalServiceProbe } from './commands';
import {
  applyLayout, baseName, canStop, createGroup, deleteGroup, emptyLayout, groupServices, healthTone, isDefaultLayout, loginChip,
  matchesFilter, moveRow, parseLayout, renameGroup, reorderGroups, resetLayout, rowHideKey, serializeLayout, serviceUrl,
  stoppableKeys, summarizeStopMany, urlFor, viewOf,
} from './local-services';

const probe = (over: Partial<LocalServiceProbe>): LocalServiceProbe => ({
  scheme: 'http', status: 200, title: null, ms: 3, redirect: null, error: null, ...over,
});
const svc = (over: Partial<LocalService> = {}): LocalService => ({
  key: 'p:4561', port: 4561, addrs: ['127.0.0.1'], url: null, process: null, container: null,
  probe: null, agent: null, relevant: true, ...over,
});

describe('healthTone', () => {
  it('maps status classes', () => {
    expect(healthTone(probe({ status: 204 }))).toBe('ok');
    expect(healthTone(probe({ status: 302 }))).toBe('redirect');
    expect(healthTone(probe({ status: 404 }))).toBe('client');
    expect(healthTone(probe({ status: 503 }))).toBe('server');
    expect(healthTone(probe({ status: null, error: 'timeout' }))).toBe('server');
    expect(healthTone(probe({ status: null, skipped: true, scheme: 'tcp' }))).toBe('unknown');
    expect(healthTone(null)).toBe('unknown');
  });
});

describe('serviceUrl', () => {
  it('uses localhost only when ::1 or a wildcard is bound, keeps a v6 url, upgrades to https', () => {
    expect(serviceUrl(svc(), null)).toBe('http://127.0.0.1:4561/');
    expect(serviceUrl(svc({ addrs: ['*'] }), null)).toBe('http://localhost:4561/');
    expect(serviceUrl(svc({ url: 'http://[::1]:4561/' }), null)).toBe('http://[::1]:4561/');
    expect(serviceUrl(svc({ addrs: ['127.0.0.1', '::1'] }), probe({ scheme: 'https' }))).toBe('https://localhost:4561/');
    expect(serviceUrl(svc({ port: null }), null)).toBeNull();
  });
});

describe('urlFor', () => {
  it('follows the same rule as the Rust url_for', () => {
    expect(urlFor(['127.0.0.1'], 80)).toBe('http://127.0.0.1:80/');
    expect(urlFor(['::1'], 80)).toBe('http://[::1]:80/');
    expect(urlFor(['[::1]'], 80)).toBe('http://[::1]:80/');
    expect(urlFor(['127.0.0.1', '::1'], 80)).toBe('http://localhost:80/');
    expect(urlFor(['0.0.0.0'], 80)).toBe('http://localhost:80/');
    expect(urlFor(['::'], 80)).toBe('http://localhost:80/');
    expect(urlFor([], 80)).toBe('http://127.0.0.1:80/');
  });
});

describe('loginChip', () => {
  const e = (origin: string, username: string) => ({ origin, username });
  it('prefers the exact origin, localhost first', () => {
    expect(loginChip([e('http://127.0.0.1:4561', 'bob'), e('http://localhost:4561', 'ana')], 4561)).toEqual({ kind: 'exact', username: 'ana' });
  });
  it('counts other loopback ports and ignores remote origins', () => {
    expect(loginChip([e('http://localhost:3000', 'a'), e('http://127.0.0.1:5173', 'b'), e('https://example.com', 'c')], 4561)).toEqual({ kind: 'other', count: 2 });
    expect(loginChip([e('https://example.com', 'c')], 4561)).toBeNull();
  });
});

describe('helpers', () => {
  it('baseName and filter', () => {
    expect(baseName('/Users/me/dev/astral/')).toBe('astral');
    expect(matchesFilter(svc({ process: { pid: 1, name: 'node', cwd: null, startedTs: null } }), null, 'NODE')).toBe(true);
    expect(matchesFilter(svc(), null, 'postgres')).toBe(false);
  });
});

describe('groupServices and rowHideKey', () => {
  const mk = (port: number, project?: LocalService['project']): LocalService => ({
    key: `p:${port}`, port, addrs: [], url: null, process: { pid: 1, name: 'node', cwd: null, startedTs: null },
    container: null, probe: null, agent: null, relevant: true, ...(project ? { project } : {}),
  });
  it('orders astral, then by name, then the rows without a project', () => {
    const g = groupServices([
      mk(1), mk(2, { root: '/b', name: 'Beta', kind: 'git' }), mk(3, { root: '/z', name: 'zed', kind: 'astral' }),
      mk(4, { root: '/a', name: 'alpha', kind: 'compose' }), mk(5, { root: '/b', name: 'Beta', kind: 'git' }),
    ]);
    expect(g.map((x) => x.id)).toEqual(['/z', '/a', '/b', '']);
    expect(g[2].rows.map((r) => r.port)).toEqual([2, 5]);
  });
  it('identifies a row by project root, process name and port', () => {
    expect(rowHideKey(mk(3000, { root: '/a', name: 'a', kind: 'git' }))).not.toBe(rowHideKey(mk(3000)));
    expect(rowHideKey(mk(3000))).not.toBe(rowHideKey(mk(3001)));
  });
  it('offers Stop only on process rows', () => {
    expect(canStop(mk(1))).toBe(true);
    expect(canStop({ ...mk(1), key: 'c:abc', process: null })).toBe(false);
  });
  it('matches the project name in the filter', () => {
    expect(matchesFilter(mk(1, { root: '/a', name: 'Checkout', kind: 'git' }), null, 'check')).toBe(true);
  });
});

describe('manual layout', () => {
  const mk = (port: number, root?: string): LocalService => ({
    key: `p:${port}`, port, addrs: [], url: null, process: { pid: 1, name: 'node', cwd: null, startedTs: null },
    container: null, probe: null, agent: null, relevant: true,
    ...(root ? { project: { root, name: root.slice(1), kind: 'git' as const } } : {}),
  });
  const rows = [mk(1, '/a'), mk(2, '/a'), mk(3, '/b'), mk(4)];
  const id = (port: number) => rowHideKey(mk(port, port <= 2 ? '/a' : port === 3 ? '/b' : undefined));
  const show = (l = emptyLayout(), r = rows) => applyLayout(r, l, rows);
  const shape = (g: ReturnType<typeof show>) => g.map((x) => `${x.id || 'other'}:${x.rows.map((r) => r.port).join(',')}`);

  it('matches the detected grouping with an empty layout', () => {
    expect(shape(show())).toEqual(shape(groupServices(rows) as never));
    expect(shape(show())).toEqual(['/a:1,2', '/b:3', 'other:4']);
  });

  it('moves a row to another group, overriding the detected project', () => {
    const l = moveRow(emptyLayout(), viewOf(show()), id(1), '/b');
    expect(shape(show(l))).toEqual(['/a:2', '/b:3,1', 'other:4']);
  });

  it('moves a row before another row in the same group', () => {
    const l = moveRow(emptyLayout(), viewOf(show()), id(2), '/a', id(1));
    expect(shape(show(l))).toEqual(['/a:2,1', '/b:3', 'other:4']);
  });

  it('reorders groups', () => {
    const l = reorderGroups(emptyLayout(), viewOf(show()), '', '/a');
    expect(shape(show(l))).toEqual(['other:4', '/a:1,2', '/b:3']);
    const l2 = reorderGroups(emptyLayout(), viewOf(show()), '/a', null);
    expect(shape(show(l2))).toEqual(['/b:3', 'other:4', '/a:1,2']);
  });

  it('creates, renames and deletes a custom group; its rows return to the detected group', () => {
    let l = createGroup(emptyLayout(), viewOf(show()), 'c:1', '  My   stack ');
    expect(shape(show(l))).toEqual(['/a:1,2', '/b:3', 'other:4', 'c:1:']);
    expect(show(l).at(-1)?.customName).toBe('My stack');
    l = moveRow(l, viewOf(show(l)), id(3), 'c:1');
    expect(shape(show(l))).toEqual(['/a:1,2', 'other:4', 'c:1:3']);
    l = renameGroup(l, 'c:1', 'Backend');
    expect(show(l).at(-1)?.customName).toBe('Backend');
    expect(renameGroup(l, 'c:1', '   ')).toBe(l);
    expect(renameGroup(l, '/a', 'x')).toBe(l);
    l = deleteGroup(l, 'c:1');
    expect(shape(show(l))).toEqual(['/a:1,2', '/b:3', 'other:4']);
    expect(l.custom).toEqual([]);
    expect(l.assign).toEqual({});
    expect(l.groupOrder).not.toContain('c:1');
  });

  it('ignores an assignment to a group that no longer exists', () => {
    const l = moveRow(emptyLayout(), viewOf(show()), id(1), '/b');
    const gone = rows.filter((r) => r.port !== 3);
    expect(shape(applyLayout(gone, l, gone))).toEqual(['/a:2,1', 'other:4']);
  });

  it('keeps an assignment when a filter empties the target group', () => {
    const l = moveRow(emptyLayout(), viewOf(show()), id(1), '/b');
    const filtered = rows.filter((r) => r.port === 1);
    expect(shape(applyLayout(filtered, l, rows, false))).toEqual(['/b:1']);
  });

  it('hides empty custom groups only when asked', () => {
    const l = createGroup(emptyLayout(), viewOf(show()), 'c:1', 'x');
    expect(applyLayout(rows, l, rows, false).map((g) => g.id)).not.toContain('c:1');
  });

  it('resets to the detected grouping', () => {
    const l = moveRow(emptyLayout(), viewOf(show()), id(1), '/b');
    expect(resetLayout()).toEqual(emptyLayout());
    expect(shape(show(resetLayout()))).toEqual(['/a:1,2', '/b:3', 'other:4']);
    expect(isDefaultLayout(l)).toBe(false);
  });

  it('round-trips through storage and tolerates garbage', () => {
    let l = createGroup(emptyLayout(), viewOf(show()), 'c:1', 'Mine');
    l = moveRow(l, viewOf(show(l)), id(1), 'c:1');
    expect(parseLayout(serializeLayout(l))).toEqual(l);
    for (const bad of [null, '', 'nope', '[]', '{"custom":[{"id":"x","name":"y"},5],"assign":[],"rowOrder":{"a":"b"},"groupOrder":[1,"a"]}']) {
      expect(() => parseLayout(bad)).not.toThrow();
    }
    expect(parseLayout('{"custom":[{"id":"x","name":"y"},5],"groupOrder":[1,"a"]}')).toEqual({ ...emptyLayout(), groupOrder: ['a'] });
  });
});

describe('stop a group', () => {
  it('sends only process rows', () => {
    const p = { key: 'p:1', process: { pid: 1, name: 'n', cwd: null, startedTs: null }, container: null } as unknown as LocalService;
    const c = { key: 'c:abc', process: null, container: {} } as unknown as LocalService;
    expect(stoppableKeys([p, c])).toEqual(['p:1']);
  });
  it('folds a result into stopped, survivors and refused', () => {
    expect(
      summarizeStopMany({
        results: [
          { key: 'p:1', stillRunning: false }, { key: 'p:2', stillRunning: false }, { key: 'p:3', stillRunning: true },
          { key: 'p:4', stillRunning: false, error: 'denied' },
        ],
        refused: [{ key: 'p:5' }],
      }),
    ).toEqual({ stopped: 2, still: ['p:3'], refused: 2 });
  });
});
