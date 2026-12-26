import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/server.js';

async function start(t, options) {
  const server = app({ hosted: true, ...options }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, init) => fetch(base + path, { redirect: 'manual', ...init });
}
const signIn = (password) => ({ method: 'POST', body: new URLSearchParams({ password }) });

test('online without a good password, nothing works', async (t) => {
  for (const password of [null, 'short']) {
    const go = await start(t, { password });
    assert.equal((await go('/')).status, 503);
    assert.equal((await go('/api/places?q=pune')).status, 503);
    assert.equal((await go('/login', signIn('short'))).status, 503);
  }
});

test('online, only a signed-in visitor gets in', async (t) => {
  const go = await start(t, { password: 'correct horse battery' });
  assert.match(await (await go('/')).text(), /name="password"/);
  for (const p of ['/api/places?q=pune', '/api/status', '/api/search', '/api']) assert.equal((await go(p)).status, 401);
  assert.equal((await go('/login', signIn('wrong'))).status, 401);

  const res = await go('/login', signIn('correct horse battery'));
  assert.equal(res.status, 303);
  const set = res.headers.get('set-cookie');
  assert.match(set, /HttpOnly.*SameSite=Lax.*Secure/);
  const cookie = set.split(';')[0];
  assert.equal((await go('/api/places?q=pune', { headers: { cookie } })).status, 200);
  assert.equal((await go('/api/status', { headers: { cookie: cookie.replace(/=\d/, '=9') } })).status, 401);
  assert.equal((await go('/api/keys', { method: 'POST', headers: { cookie } })).status, 403);
});

test('guessing is slowed down', async (t) => {
  const go = await start(t, { password: 'correct horse battery' });
  for (let i = 0; i < 8; i++) await go('/login', signIn(`guess${i}`));
  assert.equal((await go('/login', signIn('correct horse battery'))).status, 429);
});
