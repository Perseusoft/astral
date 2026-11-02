import { describe, expect, it } from 'vitest';

import type { ProcessUsage } from './commands';
import { formatBytes, formatCpu, sharedPeers, sortProcesses } from './resources-format';

const MB = 1024 * 1024;
const proc = (pid: number, mb: number, cpu: number | null): ProcessUsage => ({
  pid,
  kind: 'webcontent',
  name: 'w',
  footprintBytes: mb * MB,
  residentBytes: 0,
  cpuPercent: cpu,
  webviews: [],
});

describe('formatting', () => {
  it('bytes in binary units', () => {
    expect(formatBytes(182 * MB)).toBe('182 MB');
    expect(formatBytes(1.25 * 1024 * MB)).toBe('1.3 GB');
    expect(formatBytes(640 * 1024)).toBe('640 KB');
    expect(formatBytes(null)).toBe('—');
  });

  it('an unknown CPU figure is a dash, never 0 %', () => {
    expect(formatCpu(null)).toBe('—');
    expect(formatCpu(0)).toBe('0.0 %');
    expect(formatCpu(3.14)).toBe('3.1 %');
    expect(formatCpu(140.6)).toBe('141 %');
  });
});

describe('sorting', () => {
  it('by memory, then by CPU with unknown last', () => {
    const list = [proc(1, 100, null), proc(2, 300, 1), proc(3, 200, 50)];
    expect(sortProcesses(list, 'memory').map((p) => p.pid)).toEqual([2, 3, 1]);
    expect(sortProcesses(list, 'cpu').map((p) => p.pid)).toEqual([3, 2, 1]);
    expect(list.map((p) => p.pid)).toEqual([1, 2, 3]);
  });
});

describe('shared tabs', () => {
  it('peers exclude the tab itself', () => {
    expect(
      sharedPeers({ label: 'a', tabId: 'a', kind: 'browser', pid: 1, sharedWith: ['a', 'b'], footprintBytes: 1, cpuPercent: null }),
    ).toEqual(['b']);
  });
});
