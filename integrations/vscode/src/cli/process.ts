// Running the CLI. Arguments are paths, ids and env names only; credentials
// reach `astral-test` through the inherited environment (ASTRAL_TEST_*) or
// `.astral/secrets.local.json`, exactly as in a terminal. The environment is
// never logged.

import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

import type { LookupEnv } from './binary';
import { LineSplitter } from './ndjson';

export function nodeLookupEnv(): LookupEnv {
  return {
    platform: process.platform,
    path: process.env.PATH ?? process.env.Path,
    home: process.env.HOME ?? process.env.USERPROFILE,
    localAppData: process.env.LOCALAPPDATA,
    isExecutable: (p: string) => {
      try {
        if (!statSync(p).isFile()) return false;
        if (process.platform !== 'win32') accessSync(p, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** A command line for logs: quoted where needed. Holds no secrets by construction. */
export function displayCommand(bin: string, args: string[]): string {
  const q = (s: string): string => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  return [bin, ...args].map(q).join(' ');
}

export interface Cancellable {
  isCancellationRequested: boolean;
  onCancellationRequested(listener: () => void): { dispose(): void };
}

export interface StreamOptions {
  cwd?: string;
  onLine: (line: string) => void;
  onStderr?: (text: string) => void;
  token?: Cancellable;
}

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** The last lines of stderr, for crash messages. */
  stderrTail: string;
  cancelled: boolean;
  spawnError?: Error;
}

/**
 * Run a CLI streaming stdout line by line. Cancelling sends SIGINT (the CLI
 * stops the current test, marks it stopped, skips the rest and still prints
 * `run_end`), then SIGKILL if it has not exited after 10 s.
 */
export function runStreaming(bin: string, args: string[], opts: StreamOptions): Promise<ExitInfo> {
  return new Promise((resolve) => {
    let cancelled = false;
    let stderrTail = '';
    const child = spawn(bin, args, { cwd: opts.cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const split = new LineSplitter();
    const dec = new StringDecoder('utf8');
    const errDec = new StringDecoder('utf8');
    child.stdout.on('data', (b: Buffer) => split.push(dec.write(b)).forEach(opts.onLine));
    child.stderr.on('data', (b: Buffer) => {
      const t = errDec.write(b);
      stderrTail = (stderrTail + t).slice(-2000);
      opts.onStderr?.(t);
    });
    let killTimer: NodeJS.Timeout | undefined;
    const sub = opts.token?.onCancellationRequested(() => {
      cancelled = true;
      child.kill('SIGINT');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    });
    let spawnError: Error | undefined;
    child.on('error', (e) => {
      spawnError = e;
    });
    child.on('close', (code, signal) => {
      if (killTimer) clearTimeout(killTimer);
      sub?.dispose();
      split.push(dec.end()).forEach(opts.onLine);
      split.flush().forEach(opts.onLine);
      resolve({ code, signal, stderrTail: stderrTail.trim().split(/\r?\n/).slice(-8).join('\n'), cancelled, spawnError });
    });
  });
}

/** Run a CLI to completion and collect its output. */
export function runCollect(bin: string, args: string[], cwd?: string, timeoutMs = 60_000): Promise<{ code: number | null; stdout: string; stderr: string; error?: Error }> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let error: Error | undefined;
    child.stdout.on('data', (b: Buffer) => (stdout += b.toString('utf8')));
    child.stderr.on('data', (b: Buffer) => (stderr += b.toString('utf8')));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => (error = e));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, error });
    });
  });
}
