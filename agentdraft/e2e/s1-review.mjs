import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base, local, manage, request, testIdentity, fixture, startDeploy, upload, finish, publish } from './s1.mjs';

function sqliteFile(folder) {
  const path = fileURLToPath(new URL(folder, import.meta.url));
  return join(path, readdirSync(path).find(name => /^[a-f0-9]{64}\.sqlite$/.test(name)));
}
const sql = (db, query) => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, query], { encoding: 'utf8' }).trim();
const database = local ? sqliteFile('../.edgespark/state/d1/miniflare-D1DatabaseObject/') : undefined;
const r2Db = local ? sqliteFile('../.edgespark/state/r2/miniflare-R2BucketObject/') : undefined;
const r2Keys = key => sql(r2Db, "SELECT count(*) FROM _mf_objects WHERE key = 'draft-assets/" + key + "'");
const identity = await testIdentity();
const { key, token } = identity;
const initialPublished = local ? 2 : 1;
try {
  const unique = randomUUID();

  if (local) {
    const sample = [fixture('/index.html', '<p>Slow upload ' + unique + '</p>')];
    const old = await startDeploy(key, { title: 'Long finalize window' }, sample);
    await upload(old, sample);
    assert.match(old.deploy_id, /^[A-Za-z0-9]{24}$/);
    sql(database, "UPDATE versions SET created_at = created_at - 20 * 60 * 1000 WHERE id = '" + old.deploy_id + "'");
    const completed = await finish(key, old);
    assert.equal(await (await request(completed.url)).text(), sample[0].body.toString());
    console.log('AD-12 Deployment finalized 20 minutes after creation using the uploaded file.');
  }

  const refreshFiles = [fixture('/index.html', '<p>Refresh ' + unique + '</p>'), fixture('/more.txt', unique)];
  const refreshable = await startDeploy(key, { title: 'Fresh PUTs' }, refreshFiles);
  const [firstFile, missingFile] = refreshFiles;
  await upload({ uploads: { [firstFile.hash]: refreshable.uploads[firstFile.hash] } }, refreshFiles);
  const refreshPath = manage + '/drafts/' + refreshable.slug + '/deploys/' + refreshable.deploy_id + '/uploads';
  const refreshed = await (await request(refreshPath, { method: 'POST', key })).json();
  assert(refreshed.present.includes(firstFile.hash));
  assert.deepEqual(Object.keys(refreshed.uploads), [missingFile.hash]);
  await upload(refreshed, refreshFiles);
  await finish(key, refreshable);
  await request(refreshPath, { method: 'POST', key, status: 409 });
  console.log('AD-26 A building deploy got fresh PUTs only for missing files. A ready deploy refused refresh.');

  if (local) {
    const oldFile = fixture('/index.html', '<p>Abandoned ' + unique + '</p>');
    const abandoned = await startDeploy(key, { title: 'Abandoned window' }, [oldFile]);
    await upload(abandoned, [oldFile]);
    const stage = 'pending/' + abandoned.deploy_id + '/' + oldFile.hash;
    assert.equal(r2Keys(stage), '1');
    sql(database, "UPDATE versions SET created_at=created_at-86401000 WHERE id='" + abandoned.deploy_id + "'");
    const stalePath = manage + '/drafts/' + abandoned.slug + '/deploys/' + abandoned.deploy_id + '/uploads';
    await request(stalePath, { method: 'POST', key, status: 409 });
    await request(manage + '/drafts/' + abandoned.slug, { key });
    assert.equal(sql(database, "SELECT count(*) FROM versions WHERE id='" + abandoned.deploy_id + "'"), '0');
    assert.equal(r2Keys(stage), '0');
    console.log('AD-27 Reading a draft reclaimed a deploy and its staged object after 24 hours.');
  }


  const getKeys = async () => (await (await request(manage + '/keys', { key: token })).json()).keys;
  const namedKey = (await getKeys()).find(row => key.startsWith(row.prefix));
  assert.equal(namedKey.draftCount, initialPublished);
  await publish(token, {}, refreshFiles, refreshable.slug);
  assert.equal((await getKeys()).find(row => row.id === namedKey.id).draftCount, initialPublished - 1);
  await request(manage + '/drafts/' + refreshable.slug + '/rollback', {
    method: 'POST', key, body: { version_id: refreshable.deploy_id },
  });
  assert.equal((await getKeys()).find(row => row.id === namedKey.id).draftCount, initialPublished);
  await request(manage + '/drafts/' + refreshable.slug, { method: 'DELETE', key });
  assert.equal((await getKeys()).find(row => row.id === namedKey.id).draftCount, initialPublished - 1);
  console.log('D6 Key counts follow the current version, owner publishing, rollback and draft deletion.');

  const shared = fixture('/shared.txt', 'Reused ' + unique);
  const first = await publish(key, { title: 'Shared blob first' }, [fixture('/index.html', '<p>First</p>'), shared]);
  const second = await startDeploy(key, { title: 'Shared blob second' }, [fixture('/index.html', '<p>Second</p>'), shared]);
  assert(second.present.includes(shared.hash));
  assert(!Object.hasOwn(second.uploads, shared.hash));
  await upload(second, [fixture('/index.html', '<p>Second</p>'), shared]);
  const secondReady = await finish(key, second);
  const third = await startDeploy(key, {}, [fixture('/index.html', '<p>Third</p>'), shared], second.slug);
  assert(third.present.includes(shared.hash));
  assert(!Object.hasOwn(third.uploads, shared.hash));
  await upload(third, [fixture('/index.html', '<p>Third</p>'), shared]);
  await finish(key, third);
  const keyPath = local ? sql(database, "SELECT r2_key FROM blob_objects WHERE id LIKE '%" + shared.hash + "%'") : null;
  if (keyPath) {
    assert.equal(sql(database, "SELECT ref_count FROM blob_objects WHERE r2_key = '" + keyPath + "'"), '3');
    assert.equal(r2Keys(keyPath), '1');
  }
  await request(manage + '/drafts/' + first.slug, { method: 'DELETE', key });
  if (keyPath) assert.equal(sql(database, "SELECT ref_count FROM blob_objects WHERE r2_key = '" + keyPath + "'"), '2');
  assert.equal(await (await request(secondReady.url + 'shared.txt')).text(), shared.body.toString());
  await request(manage + '/drafts/' + second.slug, { method: 'DELETE', key });
  if (keyPath) {
    assert.equal(sql(database, "SELECT count(*) FROM blob_objects WHERE r2_key = '" + keyPath + "'"), '0');
    assert.equal(r2Keys(keyPath), '0');
  }
  console.log('AD-13 Existing hashes omitted from uploads and shared files survived the first draft deletion.');
  if (local) console.log('D1 references moved from 3 to 2 to 0 and the local R2 object was removed.');
} finally {
  await identity.cleanup();
}
