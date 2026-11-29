import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { manage, request, testIdentity, fixture, publish } from './s1.mjs';

const identity = await testIdentity();
const { key } = identity;
try {
  const get = async path => (await request(manage + path, { key })).json();
  const set = async (path, body) => (await request(manage + path, { key, method: 'PATCH', body })).json();
  const draftPath = slug => '/drafts/' + slug;
  const html = [fixture('/index.html', '<p>Lifecycle</p>')];
  const title = 'Lifecycle ' + randomUUID().slice(0, 8);
  const existing = await get('/settings');
  try {
    await set('/settings', { default_expiry_days: 30, expired_action: 'keep', archived_links_open: true, republish_unarchives: true });
    const regular = await publish(key, { title }, html);
    const forever = await publish(key, { title: title + ' forever', expires_in_days: null }, html);
    const before = await get(draftPath(regular.slug));
    assert.equal(before.expiresAt - before.createdAt, 30 * 86_400_000);
    assert.equal((await get(draftPath(forever.slug))).expiresAt, null);
    await set('/settings', { default_expiry_days: null });
    assert.equal((await get(draftPath(regular.slug))).expiresAt, before.expiresAt);
    const defaultNever = await publish(key, { title: title + ' default never' }, html);
    assert.equal((await get(draftPath(defaultNever.slug))).expiresAt, null);
    console.log('§12.15 The 30-day default applies only at publish. Explicit and default never both work.');

    await set(draftPath(regular.slug), { expires_in_days: 0 });
    const expired = await request(regular.url, { status: 404 });
    const unknown = await request('/api/public/d/unknown/', { status: 404 });
    assert.equal(await expired.text(), await unknown.text());
    assert.equal((await get(draftPath(regular.slug))).versions.length, 1);
    await set('/settings', { expired_action: 'archive' });
    assert((await get('/archive')).drafts.some(draft => draft.slug === regular.slug));
    await set(draftPath(regular.slug), { expires_in_days: 30 });
    assert.equal(await (await request(regular.url)).text(), '<p>Lifecycle</p>');
    console.log('§12.16 Expiry hides the link and retains version files. Extending revives the same URL.');

    await set(draftPath(regular.slug), { archived: true });
    const projectPath = '/projects/' + before.projectSlug + '/drafts';
    assert(!(await get(projectPath)).drafts.some(draft => draft.slug === regular.slug));
    assert((await get(projectPath + '?archived=true')).drafts.some(draft => draft.slug === regular.slug));
    await request(regular.url);
    await set('/settings', { archived_links_open: false });
    await request(regular.url, { status: 404 });
    await publish(key, {}, html, regular.slug);
    await request(regular.url);
    assert.equal((await get(draftPath(regular.slug))).archived, false);
    console.log('§12.17 Archive visibility and links follow settings. Republish restores the draft to its project.');

    const project = async title => await (await request(manage + '/projects', {
      method: 'POST', key, body: { title }, status: 201,
    })).json();
    await set('/settings', { project_icon_mode: 'match' });
    const growth = await project('Growth experiments');
    assert.equal(growth.icon, 'sprout');
    const unknownTitle = await project('zxxvqqnt');
    assert(unknownTitle.icon && unknownTitle.tint);
    assert.equal((await get('/projects')).projects.find(p => p.slug === unknownTitle.slug).icon, unknownTitle.icon);
    const projectPathBySlug = '/projects/' + growth.slug;
    const manual = await set(projectPathBySlug, { icon: 'camera', tint: '#123abc' });
    assert.equal(manual.iconMode, 'manual');
    assert.equal(manual.icon, 'camera');
    assert.equal(manual.tint.toLowerCase(), '#123abc');
    assert.equal((await set(projectPathBySlug, { icon_mode: 'match' })).icon, 'sprout');
    const options = await get('/icons?q=sprout&title=Growth%20experiments');
    assert(options.icons.includes('sprout') && options.suggestions[0] === 'sprout');
    console.log('§12.18 Lucide matching, deterministic fallback, owner overrides and title suggestions verified.');

    const assets = [
      fixture('/index.html', '<meta content="./second.png" property="og:image"><p>Cover</p>'),
      fixture('/first.png', 'first'), fixture('/second.png', 'second'),
    ];
    const coverDraft = await publish(key, { title: title + ' covers', project: growth.slug, cover: '/first.png' }, assets);
    const cover = slug => get(draftPath(slug)).then(result => result.cover);
    assert.equal(await cover(coverDraft.slug), coverDraft.url + 'first.png');
    assert.equal((await get(draftPath(coverDraft.slug))).versionNumber, 1);
    await publish(key, {}, assets, coverDraft.slug);
    assert.equal(await cover(coverDraft.slug), coverDraft.url + 'second.png');
    assert.equal((await get(draftPath(coverDraft.slug))).versionNumber, 2);
    await publish(key, {}, [fixture('/index.html', '<meta property="og:image" content="https://example.test/second.png">'), ...assets.slice(1)], coverDraft.slug);
    assert.equal(await cover(coverDraft.slug), coverDraft.url + 'first.png');
    assert.equal(await cover(forever.slug), null);
    assert((await get(projectPathBySlug + '/drafts')).drafts.some(draft => draft.cover === coverDraft.url + 'first.png'));
    await set(draftPath(coverDraft.slug), { access: 'password', password: randomUUID() });
    const protectedCover = await cover(coverDraft.slug);
    assert(protectedCover.includes('/~c/'));
    await request(protectedCover);
    await request(coverDraft.url + 'first.png', { status: 401 });
    const custom = await (await request(manage + '/projects', {
      method: 'POST', key, body: { title: title + ' custom', icon: 'camera', tint: '#123abc', icon_mode: 'manual' }, status: 201,
    })).json();
    assert.equal(custom.icon, 'camera');
    assert.equal(custom.tint, '#123abc');
    assert.equal(custom.iconMode, 'manual');
    await request(manage + '/projects', { method: 'POST', key,
      body: { title: title + ' invalid', icon: 'bad-icon' }, status: 400 });
    const current = await publish(key, { title: title + ' active', project: custom.slug }, html);
    const gone = await publish(key, { title: title + ' expired', project: custom.slug, expires_in_days: 0 }, html);
    const shelved = await publish(key, { title: title + ' archived', project: custom.slug }, html);
    await set(draftPath(shelved.slug), { archived: true });
    assert.equal((await get('/projects')).projects.find(project => project.slug === custom.slug).draftCount, 1);
    assert.equal((await get('/projects/' + custom.slug + '/drafts')).total, 1);
    assert.equal((await get('/projects/' + custom.slug + '/drafts?offset=1')).total, 1);
    assert((await get('/projects/' + custom.slug + '/drafts?archived=true')).drafts.some(draft => draft.slug === gone.slug));
    const deadline = new Date(Date.now() + 34567890).toISOString();
    assert.equal((await set(draftPath(current.slug), { expires_at: deadline })).expiresAt, Date.parse(deadline));
    const originalExpired = '2020-01-01T00:00:00.123Z';
    const restored = await set(draftPath(current.slug), { expires_at: originalExpired });
    assert.equal(restored.expiresAt, Date.parse(originalExpired));
    assert(restored.expired);
    await request(current.url, { status: 404 });
    for (const body of [{ expires_at: deadline, expires_in_days: 30 }, { expires_at: 'invalid' }]) {
      await request(manage + draftPath(current.slug), { method: 'PATCH', key, body, status: 400 });
    }
    console.log('W2 additions: active draftCount, filtered total, exact expires_at, and project icon creation validated.');
    const versionPath = draftPath(coverDraft.slug);
    const beforeRollback = await get(versionPath);
    assert.equal(beforeRollback.versionNumber, 3);
    await request(manage + versionPath + '/rollback', { method: 'POST', key, body: { version_id: coverDraft.version } });
    assert.equal((await get(versionPath)).versionNumber, 1);
    assert((await get(projectPathBySlug + '/drafts')).drafts.some(draft => draft.slug === coverDraft.slug && draft.versionNumber === 1));
    await set(versionPath, { archived: true });
    assert((await get('/archive')).drafts.some(draft => draft.slug === coverDraft.slug && draft.versionNumber === 1));
    console.log('Current version ordinals update across publish, rollback, project lists and archive.');
    console.log('Cover priority and same-draft restrictions verified. Protected cover requires access.');
    const deleteTarget = await project('Delete contract ' + randomUUID());
    const live = await publish(key, { title: 'Only draft', project: deleteTarget.slug }, html);
    const deletePath = manage + '/projects/' + deleteTarget.slug;
    const busy = await (await request(deletePath, { method: 'DELETE', key, status: 409 })).json();
    assert.equal(busy.error.code, 'project_not_empty');
    assert.equal(busy.draftCount, 1);
    await request(live.url);
    await request(manage + draftPath(live.slug), { method: 'DELETE', key });
    await request(live.url, { status: 404 });
    assert.equal((await (await request(deletePath, { method: 'DELETE', key })).json()).deleted, true);
    await request(deleteTarget.url, { status: 404 });
    console.log('AD-21 Project deletion returns a 409 draft count while occupied and succeeds after the only draft is deleted.');

  } finally {
    await set('/settings', Object.fromEntries(Object.entries(existing).filter(([field]) => field !== 'id')));
  }
} finally {
  await identity.cleanup();
}
