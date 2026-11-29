import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base, finish, fixture, local, manage, request, startDeploy, testIdentity, upload } from './s1.mjs';

const identity = await testIdentity();
const unique = randomUUID();
const title = 'AD-31 ' + unique;
let temp;
try {
  temp = mkdtempSync(join(tmpdir(), 'agentdraft-publish-safety-'));
  const cli = join(temp, 'agentdraft.mjs');
  writeFileSync(cli, await (await request('/api/public/agentdraft.mjs')).text());
  const env = { AGENTDRAFT_BASE_URL: base, AGENTDRAFT_API_KEY: identity.key };
  const run = (...args) => spawnSync(process.execPath, args, { env, cwd: temp, encoding: 'utf8' });
  const folder = join(temp, 'draft');
  mkdirSync(join(folder, 'hidden'), { recursive: true });
  writeFileSync(join(folder, 'index.html'), '<p>' + unique + '</p>');
  writeFileSync(join(folder, '.env.local'), 'synthetic fixture');
  writeFileSync(join(folder, 'hidden', 'credentials.json'), '{}');
  writeFileSync(join(folder, 'hidden', 'include.txt'), 'included by negation');
  writeFileSync(join(folder, '.npmrc'), 'synthetic fixture');
  writeFileSync(join(folder, '.agentdraftignore'), '# fixtures\nhidden/\n!hidden/include.txt\n');
  const rejected = run(cli, 'publish', folder, '--title', title, '--json');
  if (rejected.status === 0) identity.track('drafts', JSON.parse(rejected.stdout).slug);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /\.env\.local/);
  assert.match(rejected.stderr, /\.npmrc/);

  const inject = join(temp, 'retry.mjs');
  writeFileSync(inject, `
    const original = globalThis.fetch;
    let creates = 0, putAttempts = 0, refreshes = 0, first;
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST' && String(url).endsWith('/manage/drafts')) {
        const response = await original(url, init);
        if (response.ok) {
          const body = await response.clone().json();
          if (++creates === 1) {
            first = body.slug;
            console.error('Created for test cleanup: ' + first);
            await response.body.cancel();
            return new Response(null, { status: 503 });
          }
          if (body.slug !== first) {
            console.error('Created for test cleanup: ' + body.slug);
            throw new Error('The retry created a second draft.');
          }
        }
        return response;
      }
      if (init?.method === 'PUT') {
        init.body?.on?.('error', () => {});
        if (++putAttempts === 1) {
          init.body?.destroy?.();
          throw new TypeError('Simulated network error');
        }
        if (putAttempts === 2) {
          init.body?.destroy?.();
          return new Response(null, { status: 502 });
        }
        if (refreshes < 2) {
          init.body?.destroy?.();
          return new Response(null, { status: 403 });
        }
      }
      if (init?.method === 'POST' && String(url).endsWith('/uploads')) refreshes++;
      return original(url, init);
    };
    process.on('exit', () => {
      if (creates !== 2 || putAttempts < 5 || refreshes !== 2) process.exitCode = 1;
    });
  `);
  const published = run('--import', inject, cli, 'publish', folder, '--title', title,
    '--include', '.env*', '--include', '.npmrc', '--json');
  for (const match of published.stderr.matchAll(/^Created for test cleanup: ([A-Za-z0-9]{24})$/gm)) identity.track('drafts', match[1]);
  assert.equal(published.status, 0, published.stderr);
  assert.match(published.stderr, /4 files/);
  assert.match(published.stderr, /largest files/i);
  const draft = JSON.parse(published.stdout);
  identity.track('drafts', draft.slug);
  assert.equal(await (await request(new URL('.env.local', draft.url))).text(), 'synthetic fixture');
  assert.equal(await (await request(new URL('hidden/include.txt', draft.url))).text(), 'included by negation');
  await request(new URL('hidden/credentials.json', draft.url), { status: 404 });
  await request(new URL('.agentdraftignore', draft.url), { status: 404 });
  assert.equal((await request(draft.url)).headers.get('access-control-allow-origin'), '*');
  console.log('File summary, secret refusal, repeated include globs, ignore rules and JSON stdout passed.');
  console.log('Committed create response loss, transient network/5xx PUT failures and two URL refreshes passed.');

  const repeatPost = async (path, body) => {
    const headers = { 'Idempotency-Key': randomUUID() };
    const create = async () => (await (await request(manage + path, {
      method: 'POST', key: identity.key, body, status: 201, headers,
    })).json());
    return [await create(), await create()];
  };
  const [project, replayedProject] = await repeatPost('/projects', { title });
  assert.equal(replayedProject.slug, project.slug);
  const nextFiles = [fixture('/index.html', '<p>Next ' + unique + '</p>'),
    fixture('/agentdraft.json', '{"collections":{"notes":{"viewers":["read"]}}}')];
  const [deploy, replayedDeploy] = await repeatPost('/drafts/' + draft.slug + '/deploys', {
    manifest: nextFiles.map(({ body, ...entry }) => entry),
  });
  assert.equal(replayedDeploy.deploy_id, deploy.deploy_id);
  await upload(replayedDeploy, nextFiles);
  await finish(identity.key, replayedDeploy);
  const [record, replayedRecord] = await repeatPost('/drafts/' + draft.slug + '/data/notes', { data: { unique } });
  assert.equal(replayedRecord.id, record.id);
  const recordList = await (await request(manage + '/drafts/' + draft.slug + '/data/notes', { key: identity.key })).json();
  assert.equal(recordList.records.length, 1);
  console.log('Project creation, republish deploy start, and record creation reuse resources on a matching retry.');

  const files = [fixture('/index.html', '<p>Protected ' + unique + '</p>'), fixture('/data.json', JSON.stringify({ unique }))];
  const protectedDraft = await startDeploy(identity.key, { title, access: 'password', password: 'temporary-e2e-password' }, files);
  await upload(protectedDraft, files);
  const stage = 'pending/' + protectedDraft.deploy_id + '/' + files[0].hash;
  let stageCount;
  if (local) {
    const dir = fileURLToPath(new URL('../.edgespark/state/r2/miniflare-R2BucketObject/', import.meta.url));
    const db = join(dir, readdirSync(dir).find(name => /^[a-f0-9]{64}\.sqlite$/.test(name)));
    stageCount = () => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db,
      "SELECT count(*) FROM _mf_objects WHERE key = 'draft-assets/" + stage + "'"], { encoding: 'utf8' }).trim();
    assert.equal(stageCount(), '1');
  }
  const [sealed, concurrent] = await Promise.all([finish(identity.key, protectedDraft), finish(identity.key, protectedDraft)]);
  assert.equal(concurrent.version, sealed.version);
  if (stageCount) assert.equal(stageCount(), '0');
  assert.equal((await finish(identity.key, protectedDraft)).version, sealed.version);
  const unlock = await request(sealed.unlock_url, { status: 302 });
  const cookie = unlock.headers.getSetCookie()[0].split(';', 1)[0];
  const gate = await request(sealed.url, { status: 302, headers: { cookie } });
  const cap = new URL(gate.headers.get('location'), base);
  for (const origin of ['null', 'https://example.invalid']) {
    const asset = await request(new URL('data.json', cap), { headers: { origin } });
    assert.equal(asset.headers.get('access-control-allow-origin'), 'null');
    assert.deepEqual(await asset.json(), { unique });
  }
  console.log('Protected 200 asset CORS is null. A repeated finalize still returns the same version.');
  if (stageCount) console.log('R2 staging object existed before finalize and was absent after sealing.');

  const guide = await (await request('/api/public/agentdraft-skill.md')).text();
  const library = guide.match(/src="(https:\/\/[^"]+html-to-image[^"]+)" integrity="(sha384-[^"]+)" crossorigin="anonymous"/);
  assert(library);
  const response = await fetch(library[1]);
  assert(response.ok);
  assert.equal(library[2], 'sha384-' + createHash('sha384').update(Buffer.from(await response.arrayBuffer())).digest('base64'));
  for (const docs of [guide, await (await request('/llms.txt')).text()]) {
    assert.match(docs, /never put.*agent key.*passwords.*unlock links/i);
  }
  console.log('Pinned recipe SHA-384 matches the downloaded library. Both docs prohibit embedding credentials.');
} finally {
  if (temp) rmSync(temp, { force: true, recursive: true });
  await identity.cleanup();
}
