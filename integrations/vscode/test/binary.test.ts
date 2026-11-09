import { describe, expect, it } from 'vitest';

import { installHint, resolveBinary, type LookupEnv } from '../src/cli/binary';

const env = (files: string[], over: Partial<LookupEnv> = {}): LookupEnv => ({
  platform: 'darwin',
  path: '/usr/bin:/bin',
  home: '/Users/me',
  isExecutable: (p) => files.includes(p),
  ...over,
});

describe('resolveBinary', () => {
  it('uses the setting when it is a path', () => {
    expect(resolveBinary('astral-test', '/opt/x/astral-test', env(['/opt/x/astral-test'])).path).toBe('/opt/x/astral-test');
    expect(resolveBinary('astral-test', '~/bin/astral-test', env(['/Users/me/bin/astral-test'])).path).toBe('/Users/me/bin/astral-test');
    const bad = resolveBinary('astral-test', '/nope/astral-test', env([]));
    expect(bad).toMatchObject({ path: undefined, settingInvalid: '/nope/astral-test' });
  });

  it('looks in the PATH, then the usual install folders', () => {
    expect(resolveBinary('astral-test', '', env(['/bin/astral-test'])).path).toBe('/bin/astral-test');
    expect(resolveBinary('astral-test', undefined, env(['/Users/me/.cargo/bin/astral-test'])).path).toBe('/Users/me/.cargo/bin/astral-test');
    expect(resolveBinary('astral-mcp', '', env(['/Applications/Astral.app/Contents/MacOS/astral-mcp'])).path).toBe('/Applications/Astral.app/Contents/MacOS/astral-mcp');
  });

  it('adds .exe on Windows', () => {
    const e = env(['C:\\tools\\astral-test.exe'], { platform: 'win32', path: 'C:\\tools;C:\\Windows', home: 'C:\\Users\\me' });
    expect(resolveBinary('astral-test', '', e).path).toBe('C:\\tools\\astral-test.exe');
  });

  it('says where it looked when missing, with an install hint', () => {
    const r = resolveBinary('astral-test', '', env([]));
    expect(r.path).toBeUndefined();
    expect(r.searched).toContain('/Users/me/.cargo/bin/astral-test');
    expect(installHint('astral-test')).toContain('cargo install --path crates/astral-test');
  });
});
