import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { base, local, manage, request, testIdentity, fixture, publish } from './s1.mjs';

const identity = await testIdentity();
const { key } = identity;
try {
  const password = 'review-' + randomUUID();
  const assets = [fixture('/index.html', '<p>Cookie scope fixture</p>')];
  const project = async (body, status = 201) => (await request(manage + '/projects', { method: 'POST', key, body, status })).json();
  const change = async (path, body, status = 200) => (await request(manage + path, { method: 'PATCH', key, body, status })).json();
  await project({ title: 'Short password', password: 'too-sml' }, 400);
  const explicit = await project({ title: 'Password implied', password });
  assert.equal(explicit.access, 'password');
  const link = await project({ title: 'Link to protected' });
  assert.equal((await change('/projects/' + link.slug, { password })).access, 'password');
  await change('/projects/' + link.slug, { password: 'x' }, 400);
  const draft = await publish(key, { title: 'Password on draft creation', password }, assets);
  assert(draft.unlock_url);
  await change('/drafts/' + draft.slug, { password: 'short' }, 400);
  const inherited = await publish(key, { title: 'Inherited access', project: explicit.slug }, assets);
  const own = await publish(key, { title: 'Own password', project: explicit.slug, password }, assets);

  console.log('AD-17 Password writes require eight characters.');
  if (local) {
    const wrong = async (url, ip, status) => {
      const response = await fetch(new URL('_unlock', url), { method: 'POST', redirect: 'manual',
        headers: { Origin: base, 'CF-Connecting-IP': ip }, body: new URLSearchParams({ password: 'incorrect' }) });
      assert.equal(response.status, status);
      if (status === 429) assert((await response.text()).includes('Too many tries'));
    };
    for (let i = 1; i <= 5; i++) await wrong(draft.url, '2001:db8:0:53::' + i, 401);
    await wrong(draft.url, '2001:0db8:0000:0053:0000:0000:0000:0100', 429);
    await wrong(draft.url, '2001:db8:0:54::1', 401);
    for (let i = 0; i < 94; i++) await wrong(draft.url, '2001:db8:' + (i + 100).toString(16) + '::1', 401);
    await wrong(draft.url, '2001:db8:ffff::1', 429);
    const locked = await request(draft.url, { status: 429 });
    assert((await locked.text()).includes('Too many tries'));
    await change('/drafts/' + draft.slug, { rotate_link: true });
    await wrong(draft.url, '2001:db8:ffff::1', 401);
    console.log('AD-17 IPv6 /64 and 100 failures per scope are enforced. Rotation restores attempts.');
  }

  const oldSettings = await (await request(manage + '/settings', { key })).json();
  try {
    await change('/settings', { default_expiry_days: 0 }, 400);
    await change('/settings', { default_expiry_days: 30 });
    const closed = await publish(key, { title: 'Expired first publish', expires_in_days: 0 }, assets);
    assert.equal(closed.status, 'expired');
    await request(closed.url, { status: 404 });
    const revived = await publish(key, {}, assets, closed.slug);
    assert.equal(revived.url, closed.url);
    assert.equal(revived.status, 'active');
    assert(Math.abs(revived.expires_at - Date.now() - 30 * 86_400_000) < 5000);
    await request(revived.url);
    await change('/settings', { default_expiry_days: null });
    await change('/drafts/' + closed.slug, { expires_at: '2020-01-01T00:00:00Z' });
    const never = await publish(key, {}, assets, closed.slug);
    assert.equal(never.status, 'active');
    assert.equal(never.expires_at, null);
    console.log('AD-18 Finalize reports status and exact expiry. Republishing an expired draft revives the same URL using current default.');

    await change('/drafts/' + closed.slug, { archived: true });
    const first = await (await request(manage + '/archive', { key })).json();
    const pastEnd = await (await request(manage + '/archive?offset=' + first.total, { key })).json();
    assert(first.total >= 1 && first.drafts.length <= 50);
    assert.equal(pastEnd.total, first.total);
    assert.equal(pastEnd.next_offset, null);
    assert.deepEqual(pastEnd.drafts, []);
  } finally {
    await change('/settings', oldSettings);
  }
  execFileSync('python3', [new URL('./browser-cookies.py', import.meta.url).pathname], {
    input: JSON.stringify({ project: explicit, inherited, own }), stdio: ['pipe', 'inherit', 'inherit'],
  });
  console.log('AD-19 Archive pagination and totals, default expiry validation, password inference, and browser cookie scoping verified.');
} finally {
  await identity.cleanup();
}
