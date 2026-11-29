import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base, request, testIdentity } from './s1.mjs';

const entry = new URL('/api/public/llms.txt', base);
const llms = await (await request(entry)).text();
const cliUrl = llms.match(/^CLI: (\S+)$/m)?.[1];
const guideUrl = llms.match(/^Skill and recipes: (\S+)$/m)?.[1];
assert(cliUrl && guideUrl);
const [cli, skill] = await Promise.all([cliUrl, guideUrl].map(async link => (await request(link)).text()));
assert.equal(cli, JSON.parse(readFileSync(new URL('../server/src/lib/agentAssets.json', import.meta.url), 'utf8')).cli);
for (const phrase of ['screenshot', 'video notes', 'poll', 'survey', 'variant', 'untrusted-json', 'localStorage']) {
  assert(skill.toLowerCase().includes(phrase.toLowerCase()), 'Skill misses ' + phrase);
}
const identity = await testIdentity();
let temp;
try {
  temp = mkdtempSync(join(tmpdir(), 'agentdraft-fresh-'));
  writeFileSync(join(temp, 'package.json'), JSON.stringify({ type: 'module' }));
  const script = join(temp, 'agentdraft.mjs');
  writeFileSync(script, cli);
  const env = { AGENTDRAFT_API_KEY: identity.key, AGENTDRAFT_BASE_URL: entry.origin };
  const command = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args, '--json'], {
    env, cwd: temp, encoding: 'utf8',
  }));
  writeFileSync(join(temp, 'password'), randomUUID(), { mode: 0o600 });
  const project = command('project', 'new', 'Fresh agent smoke', '--password-file', './password');
  identity.track('projects', project.slug);
  assert.equal(project.access, 'password');
  const folder = join(temp, 'draft');
  mkdirSync(folder);
  const recipeScript = skill.match(/```js\n(async function commentOnChart[\s\S]*?)\n```/)?.[1];
  const recipeIncludes = skill.match(/```html\n([\s\S]*?)\n```/)?.[1];
  assert(recipeScript && recipeIncludes);
  writeFileSync(join(folder, 'index.html'), '<!doctype html><title>First draft</title>' +
    '<section id="chart" style="width:160px;padding:16px;background:#a1ffcb">Chart source' +
    '<img src="https://asset.agentdraft.invalid/tile.png" width="10" height="10"></section>' +
    '<button disabled>Send comment</button><p id="receipt" hidden></p>' + recipeIncludes +
    '<script>' + recipeScript + ';const button=document.querySelector("button");button.disabled=false;' +
    'button.onclick=async()=>{const receipt=document.querySelector("#receipt");try{' +
    'const saved=await commentOnChart("Recipe comment");receipt.textContent=saved.file_url?"Attached":"Metadata only";' +
    '}catch(error){receipt.textContent=error.message;}receipt.hidden=false;};</script>');
  writeFileSync(join(folder, 'agentdraft.json'), JSON.stringify({ collections: {
    comments: { viewers: ['add', 'read'], files: { types: ['image/png'], max_mb: 2 } },
  } }));
  const published = command('publish', './draft', '--project', project.slug, '--title', 'Fresh agent smoke');
  identity.track('drafts', published.slug);
  assert(published.url && published.unlock_url);
  assert.equal(published.status, 'active');
  const browser = execFileSync('python3', [new URL('./browser-recipe.py', import.meta.url).pathname], {
    input: JSON.stringify({ url: published.unlock_url,
      external_image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5Z8AAAAASUVORK5CYII=' }),
    encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'],
  }).trim();
  const recipeRecords = command('data', published.slug, 'comments');
  const captured = recipeRecords.records.find(record => record.data.fenced.includes('Recipe comment'));
  assert(captured?.data.fenced.includes('#chart') && captured.data.fenced.includes('Chart source'));
  if (browser === 'Attached') {
    const png = Buffer.from(await (await request(captured.file_url)).arrayBuffer());
    assert(png.length > 100 && png[0] === 137 && png[1] === 80);
    console.log('The hosted comment recipe captured and saved a DOM PNG in opaque Chrome, omitting the cross-origin image.');
  } else {
    assert.equal(captured.file_url, null);
    console.log('The hosted comment recipe saved selector, rectangle and quote through its metadata fallback.');
  }

  const unlock = await request(published.unlock_url, { status: 302 });
  const scope = unlock.headers.getSetCookie()[0].split(';', 1)[0];
  const gated = await request(published.url, { headers: { cookie: scope }, status: 302 });
  const capability = new URL(gated.headers.get('location'), entry);
  const comment = await (await request(new URL('_data/comments', capability), {
    method: 'POST', headers: { origin: 'null' }, body: { data: { text: 'Fresh agent comment' } }, status: 201,
  })).json();
  const collections = command('data', published.slug);
  assert.deepEqual(collections.collections.map(collection => collection.name), ['comments']);
  const rows = command('data', published.slug, 'comments', '--since', '1h');
  assert.equal(rows.records[0].id, comment.id);
  assert.match(rows.records[0].data.fenced, /Fresh agent comment/);
  const reply = command('data', 'add', published.slug, 'comments', JSON.stringify({ reply_to: comment.id, text: 'Resolved' }));
  assert.equal(reply.author_kind, 'agent');
  writeFileSync(join(temp, 'standalone.html'), '<title>Second version</title><!-- ' + randomUUID() + ' -->');
  const inject = join(temp, 'expired-upload.mjs');
  writeFileSync(inject, [
    'const fetchHost = globalThis.fetch;',
    'let expired = false, refreshed = false;',
    'globalThis.fetch = async (url, options) => {',
    '  if (!expired && options?.method === "PUT") { expired = true; return new Response("Request expired", {status:403}); }',
    '  if (options?.method === "POST" && String(url).endsWith("/uploads")) refreshed = true;',
    '  return fetchHost(url, options);',
    '};',
    'process.on("exit", () => { if (!expired || !refreshed) process.exitCode = 1; });',
  ].join('\n'));
  const republish = JSON.parse(execFileSync(process.execPath,
    ['--import', inject, script, 'publish', './standalone.html', '--draft', published.slug, '--json'],
    { env, cwd: temp, encoding: 'utf8' }));
  console.log('The CLI refreshed a simulated expired PUT URL and completed its actual EdgeSpark deploy.');
  assert.equal(republish.url, published.url);
  assert.notEqual(republish.version, published.version);
  console.log('Fresh agent used only the key and llms.txt URL to discover the hosted CLI, create a protected project, publish, read a viewer comment and add a reply.');
  console.log('Republishing a single HTML file retained the same share URL. Hosted CLI exactly matches the downloadable source.');
} finally {
  if (temp) rmSync(temp, { force: true, recursive: true });
  await identity.cleanup();
}
