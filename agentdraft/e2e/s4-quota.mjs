import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base, local, manage, request, testIdentity, fixture, publish } from './s1.mjs';

function sqliteFile(folder) {
  const path = fileURLToPath(new URL(folder, import.meta.url));
  return join(path, readdirSync(path).find(name => /^[a-f0-9]{64}\.sqlite$/.test(name)));
}
const sql = (db, query) => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, query], { encoding: 'utf8' }).trim();
const identity = await testIdentity();
const { key, token } = identity;
try {
  const draft = await publish(key, { title: 'Pending upload expiry and quota' }, [
    fixture('/index.html', '<p>Quota fixture</p>'),
    fixture('/agentdraft.json', JSON.stringify({ collections: {
      notes: { viewers: ['add', 'read'], files: { types: ['text/plain'], max_mb: 2 } },
    } })),
  ]);
  const start = await request(draft.url, { status: 302 });
  const streamUrl = new URL('_data/notes/upload', new URL(start.headers.get('location'), base));
  const uploadText = async (text, status) => {
    const response = await fetch(streamUrl, {
      method: 'POST', headers: { origin: 'null', 'content-type': 'text/plain', 'x-agentdraft-file-size': String(Buffer.byteLength(text)) },
      body: text,
    });
    assert.equal(response.status, status);
    return response.json();
  };
  const pending = await uploadText('pending', 201);
  assert(pending.file_id);
  const dataPath = manage + '/drafts/' + draft.slug + '/data';
  if (local) {
    const d1 = sqliteFile('../.edgespark/state/d1/miniflare-D1DatabaseObject/');
    const r2 = sqliteFile('../.edgespark/state/r2/miniflare-R2BucketObject/');
    const selector = "(select id from drafts where slug='" + draft.slug + "')";
    const physical = sql(d1, "SELECT object_path FROM viewer_uploads WHERE draft_id = " + selector);
    assert(physical);
    const inBucket = () => sql(r2, "SELECT count(*) FROM _mf_objects WHERE key='viewer-files/" + physical + "'");
    assert.equal(inBucket(), '1');
    sql(d1, "UPDATE viewer_uploads SET byte_size=524288000 WHERE draft_id = " + selector);
    assert.equal((await uploadText('over draft budget', 413)).error.code, 'draft_storage_full');
    sql(d1, "UPDATE viewer_uploads SET created_at=created_at-3601000 WHERE draft_id = " + selector);
    await request(dataPath, { key: token });
    assert.equal(sql(d1, "SELECT count(*) FROM viewer_uploads WHERE draft_id = " + selector), '0');
    assert.equal(inBucket(), '0');
    console.log('AD-24 A 500 MiB ledger reservation blocked upload. Owner read reclaimed an hour-old pending object and the D1 row.');
  }
  const eligible = await uploadText('eligible', 201);
  const post = async status => await request(new URL('_data/notes', new URL(start.headers.get('location'), base)), {
    method: 'POST', headers: { origin: 'null' }, body: { data: { text: 'Stored' }, file_id: eligible.file_id }, status,
  });
  const row = await (await post(201)).json();
  await post(400);
  assert.equal(await (await request(row.file_url)).text(), 'eligible');
  console.log('AD-24 A consumed ticket cannot be reused and the attached bytes remain available.');
} finally {
  await identity.cleanup();
}
