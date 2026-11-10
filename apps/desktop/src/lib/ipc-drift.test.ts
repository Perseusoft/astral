import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Every command the frontend invokes must be registered in Rust's
 * `generate_handler!`. A name that is not fails at run time with "Command not
 * found" and nothing at build time says so (this is how `secret_get`,
 * `minitv_request_playback` and `minitv_confirm_release` shipped).
 */

const SRC = join(__dirname, '..');
const MAIN_RS = join(SRC, '..', 'src-tauri', 'src', 'main.rs');

/**
 * Commands that are not in `generate_handler!` on purpose. Plugin commands
 * (`plugin:<name>|<command>`) are registered by the plugin, not by main.rs.
 * Add to this list only with a reason.
 */
const ALLOWLIST: RegExp[] = [
  /^plugin:/, // Tauri plugins register their own commands (dialog, opener, updater, ...).
];

function registeredCommands(): Set<string> {
  const rs = readFileSync(MAIN_RS, 'utf8');
  const names = new Set<string>();
  const re = /generate_handler!\s*\[([\s\S]*?)\]/g;
  for (const block of rs.matchAll(re)) {
    const body = block[1]
      .split('\n')
      .map((line) => line.replace(/\/\/.*$/, ''))
      .join('\n');
    for (const entry of body.split(',')) {
      const path = entry.trim();
      if (!path) continue;
      names.add(path.split('::').pop()!.trim());
    }
  }
  return names;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules') continue;
      out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.(test|client-spec)\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** `invoke('name'`, `invoke<T>('name'`, and the same split across lines. */
const INVOKE = /\binvoke\s*(?:<[^()]*?>)?\s*\(\s*(['"`])([^'"`$]+)\1/g;

function invokedCommands(): Array<{ name: string; file: string }> {
  const found: Array<{ name: string; file: string }> = [];
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(INVOKE)) found.push({ name: m[2], file: relative(SRC, file) });
  }
  return found;
}

describe('IPC drift', () => {
  const registered = registeredCommands();

  it('parses the handler list from main.rs', () => {
    expect(registered.size).toBeGreaterThan(50);
    expect(registered.has('browser_tab_open')).toBe(true);
    expect(registered.has('playback_claim')).toBe(true);
  });

  it('finds the invocations in the frontend', () => {
    expect(invokedCommands().length).toBeGreaterThan(50);
  });

  it('registers every command the frontend invokes', () => {
    const missing = invokedCommands().filter(
      ({ name }) => !registered.has(name) && !ALLOWLIST.some((re) => re.test(name)),
    );
    const report = [...new Set(missing.map((m) => `${m.name} (${m.file})`))];
    expect(report).toEqual([]);
  });

  it('no longer ships wrappers for commands Rust does not have', () => {
    const names = new Set(invokedCommands().map((c) => c.name));
    for (const gone of ['secret_get', 'secret_list', 'minitv_request_playback', 'minitv_confirm_release']) {
      expect(names.has(gone)).toBe(false);
    }
  });
});
