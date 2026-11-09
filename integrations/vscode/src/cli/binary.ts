// Finding `astral-test` / `astral-mcp`: the setting when set, else the PATH,
// else the usual install locations (an editor started from the Dock or the
// Start menu often has a shorter PATH than a terminal).

export type BinaryName = 'astral-test' | 'astral-mcp';

export interface LookupEnv {
  platform: NodeJS.Platform;
  /** `PATH` (or `Path` on Windows). */
  path: string | undefined;
  home: string | undefined;
  localAppData?: string;
  /** Whether an executable file exists at this path. */
  isExecutable: (p: string) => boolean;
}

function join(platform: NodeJS.Platform, ...parts: string[]): string {
  const sep = platform === 'win32' ? '\\' : '/';
  return parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(sep);
}

function expandHome(p: string, home: string | undefined): string {
  return home && (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) ? home + p.slice(1) : p;
}

function isPathLike(p: string): boolean {
  return p.includes('/') || p.includes('\\');
}

/** The directories searched after the PATH. */
export function extraDirs(name: BinaryName, env: LookupEnv): string[] {
  const dirs: string[] = [];
  if (env.home) dirs.push(join(env.platform, env.home, '.cargo', 'bin'));
  if (env.platform === 'darwin') {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin');
    if (name === 'astral-mcp') {
      // The app ships astral-mcp as a sidecar next to its executable.
      dirs.push('/Applications/Astral.app/Contents/MacOS');
      if (env.home) dirs.push(join(env.platform, env.home, 'Applications', 'Astral.app', 'Contents', 'MacOS'));
    }
  } else if (env.platform === 'linux') {
    dirs.push('/usr/local/bin', '/usr/bin');
    if (env.home) dirs.push(join(env.platform, env.home, '.local', 'bin'));
  } else if (env.platform === 'win32' && env.localAppData && name === 'astral-mcp') {
    dirs.push(join(env.platform, env.localAppData, 'Astral'));
  }
  return dirs;
}

export interface Resolution {
  path: string | undefined;
  /** Where it looked, for the error message. */
  searched: string[];
  /** The setting named a file that does not exist. */
  settingInvalid?: string;
}

/**
 * Resolve a binary. `setting` may be an absolute path, a `~/` path, or a
 * bare command name looked up like the default.
 */
export function resolveBinary(name: BinaryName, setting: string | undefined, env: LookupEnv): Resolution {
  const exe = env.platform === 'win32' ? '.exe' : '';
  const wanted = setting?.trim();
  if (wanted && isPathLike(wanted)) {
    const p = expandHome(wanted, env.home);
    if (env.isExecutable(p)) return { path: p, searched: [p] };
    if (exe && !p.toLowerCase().endsWith(exe) && env.isExecutable(p + exe)) return { path: p + exe, searched: [p] };
    return { path: undefined, searched: [p], settingInvalid: p };
  }
  const file = (wanted || name) + (exe && !(wanted || name).toLowerCase().endsWith(exe) ? exe : '');
  const sep = env.platform === 'win32' ? ';' : ':';
  const dirs = [...(env.path ?? '').split(sep).filter(Boolean), ...extraDirs(name, env)];
  const searched: string[] = [];
  for (const d of dirs) {
    const p = join(env.platform, d, file);
    if (searched.includes(p)) continue;
    searched.push(p);
    if (env.isExecutable(p)) return { path: p, searched };
  }
  return { path: undefined, searched };
}

/** How to install the binary, for error messages. */
export function installHint(name: BinaryName): string {
  return name === 'astral-test'
    ? 'Install it with `cargo install --path crates/astral-test` from the Astral repo (or download a release), or set `astral.testBinary` to its path. Then run "Astral: Run Doctor".'
    : 'It ships with the Astral app (next to its executable) or `cargo install --path crates/astral-mcp`; set `astral.mcpBinary` to its path if it is not on the PATH.';
}
