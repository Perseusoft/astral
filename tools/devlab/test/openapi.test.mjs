// The OpenAPI spec must match what the server really does: every operation is
// called with its examples and must answer with a status the spec declares.
//   node --test tools/devlab/test/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options'];
let child;
let base;
let spec;

before(async () => {
  child = spawn(process.execPath, [SERVER, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  base = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('server did not start')), 5000);
    child.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${m[1]}`);
      }
    });
    child.stderr.on('data', (d) => process.stderr.write(d));
    child.on('exit', (code) => reject(new Error(`server exited (${code})`)));
  });
  await fetch(`${base}/__devlab/reset`, { method: 'POST' });
  spec = await (await fetch(`${base}/openapi.json`)).json();
});

after(() => child?.kill('SIGTERM'));

test('openapi.json is an OpenAPI 3.1 document for the DevLab Store API', async () => {
  const res = await fetch(`${base}/openapi.json`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.match(spec.openapi, /^3\.1\./);
  assert.equal(spec.info.title, 'DevLab Store API');
  assert.deepEqual(spec.servers.map((s) => s.url), ['/']);
});

test('every operation answers with a status its spec declares', async () => {
  let checked = 0;
  for (const [template, item] of Object.entries(spec.paths)) {
    for (const method of METHODS.filter((m) => item[m])) {
      const op = item[method];
      const label = `${method.toUpperCase()} ${template}`;
      const params = op.parameters ?? [];
      let path = template;
      for (const p of params.filter((x) => x.in === 'path')) {
        assert.notEqual(p.example, undefined, `${label}: path param ${p.name} needs an example`);
        path = path.replace(`{${p.name}}`, encodeURIComponent(p.example));
      }
      const query = new URLSearchParams();
      for (const p of params.filter((x) => x.in === 'query' && x.example !== undefined)) query.set(p.name, String(p.example));
      const headers = {};
      let payload;
      const media = op.requestBody?.content?.['application/json'];
      if (media) {
        headers['content-type'] = 'application/json';
        if (media.example !== undefined) payload = JSON.stringify(media.example);
        else assert.equal(op.requestBody.required, false, `${label}: a required body needs an example`);
      }
      const res = await fetch(`${base}${path}${query.size ? `?${query}` : ''}`, { method: method.toUpperCase(), headers, body: payload });
      const text = await res.text();
      // A 404 from a missing route has code `not_found`; a 404 for an unknown reset token is a real answer.
      const missing = res.status === 405 || (res.status === 404 && text.includes('"not_found"'));
      assert.ok(!missing, `${label} hit no route (${res.status})`);
      const declared = Object.keys(op.responses).map(Number);
      assert.ok(declared.includes(res.status), `${label} answered ${res.status}, spec declares ${declared.join(', ')}`);
      checked++;
    }
  }
  assert.ok(checked >= 20, `only ${checked} operations checked`);
});

for (const [path, name] of [['/docs', 'Swagger UI'], ['/scalar', 'Scalar']]) {
  test(`${path} serves the ${name} page`, async () => {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.equal(res.headers.get('content-security-policy'), null);
    const html = await res.text();
    const script = await (await fetch(`${base}${path === '/docs' ? '/docs.js' : '/scalar.js'}`)).text();
    assert.ok((html + script).includes('/openapi.json'));
    assert.match(html, /cdn\.jsdelivr\.net\/npm\/[^"]*@\d+\.\d+\.\d+\//, 'CDN assets are pinned to an exact version');
  });
}
