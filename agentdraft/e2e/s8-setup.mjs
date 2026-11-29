import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base, local, manage, ownerSession, request } from './s1.mjs';

const publicOnly = process.argv.includes('--public-only');
const expected = !process.argv.includes('--no-owner');
const setup = async () => {
  const response = await request('/api/public/setup');
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), { owner_exists: expected });
};
await setup();
console.log('AD-33 Public setup returned only owner_exists=' + expected + ' with no-store.');

if (!publicOnly) {
  const dashboard = cookie => ({ cookie, referer: base + '/app', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty' });
  const authHeaders = { origin: base };
  let cookie = process.env.AGENTDRAFT_E2E_NON_OWNER_COOKIE;
  let localUserId;
  try {
    if (!cookie && local) {
      const email = 'ad33-' + randomUUID() + '@example.com';
      const signup = await request('/api/_es/auth/sign-up/email', {
        method: 'POST', headers: authHeaders, body: { email, password: randomUUID(), name: 'AD-33 E2E' },
      });
      localUserId = (await signup.json()).user.id;
      cookie = signup.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
    }
    if (!cookie) throw new Error('Set AGENTDRAFT_E2E_NON_OWNER_COOKIE for a hosted non-owner test, or use --public-only.');
    const session = await (await request('/api/_es/auth/get-session', { headers: { cookie } })).json();
    assert(session?.user?.email, 'The non-owner cookie must be an authenticated session.');
    if (expected) {
      const owner = dashboard(await ownerSession());
      const profile = await (await request('/api/me', { headers: owner })).json();
      assert.notEqual(session.user.email.toLowerCase(), profile.email.toLowerCase());
      await request('/api/me/token', { headers: owner });
      await request(manage + '/keys', { headers: owner });
    }
    const draft = '/drafts/' + 'x'.repeat(24);
    const project = '/projects/' + 'x'.repeat(24);
    const version = draft + '/deploys/' + 'x'.repeat(24);
    const notes = draft + '/data/notes';
    const key = '/keys/' + 'x'.repeat(24);
    const endpoints = [
      ['GET', '/api/me'], ['GET', '/api/me/token'],
      ...[
        ['GET', '/projects'], ['POST', '/projects'], ['PATCH', project], ['DELETE', project], ['GET', project + '/drafts'],
        ['POST', '/drafts'], ['GET', draft], ['PATCH', draft], ['DELETE', draft],
        ['GET', draft + '/versions'], ['POST', draft + '/rollback'],
        ['POST', draft + '/deploys'], ['POST', version + '/uploads'], ['POST', version + '/finalize'],
        ['GET', '/settings'], ['PATCH', '/settings'], ['GET', '/activity'], ['GET', '/archive'], ['GET', '/icons'],
        ['GET', draft + '/data'], ['GET', notes], ['POST', notes], ['GET', notes + '/export'],
        ['DELETE', notes], ['DELETE', notes + '/' + 'x'.repeat(24)],
        ['GET', '/keys'], ['POST', '/keys'], ['DELETE', key],
        ['POST', '/connect-codes'], ['GET', '/connect-codes/' + 'x'.repeat(24)],
      ].map(([method, path]) => [method, manage + path]),
    ];
    for (const [method, path] of endpoints) {
      const response = await request(path, { method, headers: dashboard(cookie), status: 403 });
      assert.equal((await response.json()).error.code, 'owner_required');
    }
    await setup();
    console.log('AD-33 Authenticated non-owner received 403 owner_required across ' + endpoints.length + ' owner and management routes.');
    if (expected) console.log('AD-33 Owner session retained dashboard, token, and key access.');
  } finally {
    if (localUserId) {
      assert.match(localUserId, /^[0-9A-Za-z-]+$/);
      const dir = fileURLToPath(new URL('../.edgespark/state/d1/miniflare-D1DatabaseObject/', import.meta.url));
      const db = join(dir, readdirSync(dir).find(name => /^[a-f0-9]{64}\.sqlite$/.test(name)));
      execFileSync('sqlite3', ['-cmd', '.timeout 5000', db,
        "PRAGMA foreign_keys=ON; DELETE FROM es_system__auth_user WHERE id='" + localUserId + "';"]);
      console.log('Removed the disposable local auth user and its session.');
    }
  }
}
