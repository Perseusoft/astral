// Runs the conformance suite against the music mock, in both modes, and checks
// that the suite catches a non-conforming plugin. Node's own test runner (not
// Vitest — the root vitest config excludes tools/mock-plugins):
//
//   node --test tools/mock-plugins/test/*.test.mjs
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const SERVER = join(DIR, 'music', 'server.mjs');
const CONFORMANCE = join(DIR, 'conformance.mjs');

/** Start the mock on an ephemeral port; resolves once it prints its URL. */
function startMock(args = [], env = {}) {
  const proc = spawn(process.execPath, [SERVER, '--port', '0', ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const url = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`mock did not start:\n${out}`)), 5000);
    proc.stdout.on('data', (c) => {
      out += c;
      const m = out.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    proc.stderr.on('data', (c) => { out += c; });
    proc.on('exit', (code) => { clearTimeout(t); reject(new Error(`mock exited (${code}):\n${out}`)); });
  });
  const exited = new Promise((resolve) => proc.on('exit', resolve));
  return {
    url, proc, output: () => out,
    stop: async () => { if (proc.exitCode === null) proc.kill('SIGTERM'); await exited; },
  };
}

function runConformance(url, args = []) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [CONFORMANCE, url, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    proc.stdout.on('data', (c) => { out += c; });
    proc.stderr.on('data', (c) => { out += c; });
    proc.on('exit', (code) => resolve({ code, out }));
  });
}

// Every test starts its own mock on an ephemeral port, so they can run at once.
describe('music mock + conformance', { concurrency: true }, () => {
  test('the full music mock passes the conformance suite', { timeout: 120_000 }, async () => {
    const mock = startMock(['--code', '123456', '--keepalive-ms', '500', '--quiet']);
    try {
      const { code, out } = await runConformance(await mock.url, ['--code', '123456']);
      assert.equal(code, 0, out);
      assert.match(out, / 0 failed, 0 skipped, 0 warnings/, out);
    } finally { await mock.stop(); }
  });

  test('the --no-optional mock passes the conformance suite with --no-optional', { timeout: 120_000 }, async () => {
    const mock = startMock(['--code', '123456', '--keepalive-ms', '500', '--quiet', '--no-optional']);
    try {
      const { code, out } = await runConformance(await mock.url, ['--code', '123456', '--no-optional']);
      assert.equal(code, 0, out);
      assert.match(out, /PASS .*--no-optional: only the required actions are declared/, out);
    } finally { await mock.stop(); }
  });

  test('conformance with --no-optional fails against the full mock', { timeout: 120_000 }, async () => {
    const mock = startMock(['--code', '123456', '--quiet']);
    try {
      const { code, out } = await runConformance(await mock.url, ['--code', '123456', '--no-optional', '--skip-keepalive']);
      assert.equal(code, 1, out);
      assert.match(out, /FAIL .*--no-optional: only the required actions are declared/, out);
    } finally { await mock.stop(); }
  });

  test('a pre-seeded --token is accepted and pairing checks are skipped', { timeout: 120_000 }, async () => {
    const token = 'ab'.repeat(32);
    const mock = startMock(['--token', token, '--quiet']);
    try {
      const { code, out } = await runConformance(await mock.url, ['--token', token, '--skip-keepalive']);
      assert.equal(code, 0, out);
      assert.match(out, /SKIP .*pairing flow/, out);
    } finally { await mock.stop(); }
  });

  // Each fault breaks one rule of the SDK; the suite must notice it.
  const FAULTS = {
    'allow-origin': /FAIL .*Origin present → 403 forbidden_origin/,
    'allow-any-host': /FAIL .*bad Host → 403 forbidden_host/,
    'no-scope-check': /FAIL .*403 scope_missing needed=player:control/,
    'no-ready': /FAIL .*first event is "ready"/,
    'slow-events': /FAIL .*toggle flips "playing" and the event arrives in < 500 ms/,
    'no-rate-limit': /FAIL .*> 20 requests\/s → 429/,
  };

  test('the conformance suite catches each injected fault', { timeout: 180_000 }, async () => {
    await Promise.all(Object.entries(FAULTS).map(async ([fault, expected]) => {
      const mock = startMock(['--code', '123456', '--quiet', '--fault', fault]);
      try {
        const { code, out } = await runConformance(await mock.url, ['--code', '123456', '--skip-keepalive']);
        assert.equal(code, 1, `--fault ${fault} should fail the suite:\n${out}`);
        assert.match(out, expected, `--fault ${fault}:\n${out}`);
      } finally { await mock.stop(); }
    }));
  });

  test('conformance exits 2 when the plugin is unreachable', { timeout: 30_000 }, async () => {
    const mock = startMock(['--quiet']);
    const url = await mock.url;
    await mock.stop();
    const { code } = await runConformance(url);
    assert.equal(code, 2);
  });

  test('--registry writes the registration file at the per-OS path (0600) and removes it on exit', { timeout: 30_000 }, async () => {
    const home = mkdtempSync(join(tmpdir(), 'astral-mock-home-'));
    const env = { HOME: home, USERPROFILE: home, XDG_DATA_HOME: join(home, 'xdg'), APPDATA: join(home, 'appdata') };
    const dataDir = process.platform === 'darwin' ? join(home, 'Library', 'Application Support')
      : process.platform === 'win32' ? env.APPDATA : env.XDG_DATA_HOME;
    const file = join(dataDir, 'astral', 'plugins', 'registry', 'mockmusic.json');
    const mock = startMock(['--registry', '--quiet'], env);
    try {
      const url = await mock.url;
      await new Promise((r) => setTimeout(r, 100));
      assert.ok(existsSync(file), `registry file missing at ${file}\n${mock.output()}`);
      const entry = JSON.parse(readFileSync(file, 'utf8'));
      assert.equal(entry.astral_plugin, 1);
      assert.equal(entry.id, 'mockmusic');
      assert.equal(entry.type, 'music');
      assert.equal(entry.pid, mock.proc.pid);
      assert.equal(`http://127.0.0.1:${entry.port}`, url);
      assert.equal(entry.manifest, '/.well-known/uadp.json');
      assert.equal(typeof entry.started_at, 'number');
      assert.equal(typeof entry.exe, 'string');
      if (process.platform !== 'win32') {
        assert.equal(statSync(file).mode & 0o777, 0o600);
        assert.equal(statSync(join(dataDir, 'astral', 'plugins', 'registry')).mode & 0o777, 0o700);
      }
      const manifest = await (await fetch(`${url}/.well-known/uadp.json`)).json();
      assert.equal(manifest.service_id, entry.id);
      assert.equal(manifest.plugin.type, entry.type);
    } finally { await mock.stop(); }
    assert.ok(!existsSync(file), 'registry file still present after SIGTERM');
    rmSync(home, { recursive: true, force: true });
  });
});
