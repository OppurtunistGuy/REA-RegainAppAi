import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveKeys } from '../src/keys.js';
import { app } from '../src/server.js';

test('saving a key keeps other settings and hides the file from other users', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'keys-'));
  t.after(() => rm(dir, { recursive: true }));
  const file = join(dir, '.env');
  await writeFile(file, 'PORT=5000\nRAILKIT_API_KEY=old', { mode: 0o644 });
  await saveKeys({ rail: 'new-key-1', air: 'air-key-1' }, file);
  assert.equal(await readFile(file, 'utf8'), 'PORT=5000\nRAILKIT_API_KEY=new-key-1\nSERPAPI_KEY=air-key-1\n');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('keys: accepted ones are saved and used, refused ones are not, other sites are blocked', async (t) => {
  const saved = [];
  const server = app({ check: async (kind) => (kind === 'air' ? 'ok' : 'refused'), save: async (k) => saved.push(k) }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (body, headers = {}) => fetch(`${base}/api/keys`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...headers }, body });
  const keys = JSON.stringify({ rail: 'rail-key-1', air: 'air-key-1' });

  for (const h of [{ Origin: 'https://evil.example' }, { 'Content-Type': 'text/plain' }]) assert.equal((await post(keys, h)).status, 403);
  assert.deepEqual(saved, []);
  const res = await post(keys);
  assert.deepEqual(await res.json(), { rail: 'refused', air: 'ok' });
  assert.deepEqual(saved, [{ air: 'air-key-1' }]);
  const status = await (await fetch(`${base}/api/status`)).json();
  assert.deepEqual([status.train, status.flight], [false, true]);
  assert.equal((await post(JSON.stringify({ air: 'bad key\nPORT=1' }))).status, 200);
  assert.equal(saved.length, 1);
  assert.equal((await post('{}')).status, 400);
});
