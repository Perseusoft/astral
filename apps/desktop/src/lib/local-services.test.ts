import { describe, expect, it } from 'vitest';
import type { LocalService, LocalServiceProbe } from './commands';
import { baseName, canStop, groupServices, healthTone, loginChip, matchesFilter, rowHideKey, serviceUrl, urlFor } from './local-services';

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
