import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const base = (process.env.AGENTDRAFT_BASE_URL ?? 'http://localhost:7775').replace(/\/$/, '');
export const manage = '/api/public/manage';
export const local = ['localhost', '127.0.0.1'].includes(new URL(base).hostname);
const disposables = new Map();

export async function request(path, { method = 'GET', body, key, headers, status = 200 } = {}) {
  const url = new URL(path, base);
  if (key && url.origin !== new URL(base).origin) throw new Error('Management credential supplied to a different origin.');
  const response = await fetch(url, {
    method, redirect: 'manual',
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(key ? { authorization: 'Bearer ' + key } : {}), ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (![].concat(status).includes(response.status)) {
    const safePath = url.pathname.replace(/\/~c\/[^/]+/, '/~c/[redacted]');
    throw new Error(method + ' ' + safePath + ': expected ' + status + ', got ' + response.status + ' ' +
      ((await response.clone().json().catch(() => null))?.error?.code ?? ''));
  }
  // Only successful creations authenticated by this test's disposable key are eligible for cleanup.
  const cleanup = key && disposables.get(key);
  if (cleanup && method === 'POST' && response.status === 201 &&
    [manage + '/drafts', manage + '/projects'].includes(url.pathname)) {
    const { slug } = await response.clone().json();
    cleanup.track(url.pathname.endsWith('/drafts') ? 'drafts' : 'projects', slug);
  }
  return response;
}

export async function ownerSession() {
  let cookie = process.env.AGENTDRAFT_E2E_OWNER_COOKIE;
  if (!cookie && local) {
    const credentials = JSON.parse(readFileSync(new URL('./fixture.local.json', import.meta.url), 'utf8'));
    const result = await request('/api/_es/auth/sign-in/email', {
      method: 'POST', body: { email: credentials.email, password: credentials.password }, headers: { origin: base },
    });
    cookie = result.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
  }
  if (!cookie) throw new Error('Hosted E2E requires AGENTDRAFT_E2E_OWNER_COOKIE; local E2E uses the dev seed.');
  return cookie;
}

export async function testIdentity() {
  const cookie = await ownerSession();
  const headers = { cookie, referer: base + '/app', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty' };
  const { token } = await (await request('/api/me/token', { headers })).json();
  const { plaintext: key, key: row } = await (await request(manage + '/keys', {
    method: 'POST', status: 201, key: token, body: { name: 'AgentDraft E2E ' + randomUUID() },
  })).json();
  const resources = { drafts: new Set(), projects: new Set() };
  const track = (type, slug) => {
    assert(/^[A-Za-z0-9]{24}$/.test(slug));
    resources[type].add(slug);
  };
  disposables.set(key, { track });
  const keys = new Set([row.id]);
  async function cleanup() {
    disposables.delete(key);
    const failures = [];
    const { token: cleanupToken } = await (await request('/api/me/token', { headers })).json();
    for (const [type, slugs] of Object.entries(resources)) {
      for (const slug of slugs) {
        await request(manage + '/' + type + '/' + slug, { method: 'DELETE', key: cleanupToken, status: [200, 404] })
          .catch(error => failures.push(error));
      }
    }
    for (const id of keys) {
      await request(manage + '/keys/' + id, { method: 'DELETE', key: cleanupToken, status: [200, 404] })
        .catch(error => failures.push(error));
    }
    if (failures.length) throw new AggregateError(failures, 'E2E cleanup failed');
    console.log('Cleaned up test drafts and projects and revoked the disposable key.');
  }
  return { key, token, headers, track, trackKey: id => keys.add(id), cleanup };
}

export function fixture(path, body) {
  return {
    path, body: Buffer.from(body),
    hash: createHash('sha256').update(body).digest('hex'),
    size: Buffer.byteLength(body),
  };
}

export async function startDeploy(key, fields, files, slug) {
  const body = { ...fields, manifest: files.map(({ body, ...entry }) => entry) };
  return await (await request(manage + '/drafts' + (slug ? '/' + slug + '/deploys' : ''), {
    method: 'POST', body, key, status: 201,
  })).json();
}

export async function upload(deploy, files) {
  for (const [hash, entry] of Object.entries(deploy.uploads)) {
    const response = await fetch(new URL(entry.uploadUrl, base), {
      method: 'PUT', headers: entry.requiredHeaders, body: files.find(file => file.hash === hash).body,
    });
    assert(response.ok, 'Presigned PUT returned ' + response.status);
  }
}

export async function finish(key, deploy, status = 200) {
  return await (await request(manage + '/drafts/' + deploy.slug + '/deploys/' + deploy.deploy_id + '/finalize', {
    method: 'POST', key, status,
  })).json();
}

export async function publish(key, fields, files, slug) {
  const deploy = await startDeploy(key, fields, files, slug);
  await upload(deploy, files);
  return { ...deploy, ...await finish(key, deploy) };
}

export function browserFiles({ cdn = true } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'agentdraft-e2e-'));
  let movie;
  try {
    const path = join(temp, 'seek.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24', '-t', '3',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path]);
    movie = readFileSync(path);
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
  const libraries = cdn
    ? '<script src="https://cdn.tailwindcss.com"></script>' +
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Albert+Sans">' +
      '<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>'
    : '';
  const html = '<!doctype html><!--' + randomUUID() + '--><title>v1</title>' + libraries + '<body style="font-family:Albert Sans">' +
    '<script type="module" src="app.js"></script>' +
    '<strong class="block w-28">Chart</strong><img src="image.svg"><video controls src="seek.mp4"></video><a href="nested/">Nested</a>' +
    '<script>Promise.all(["/api/me/token","/api/public/manage/projects"].map(path => ' +
    'fetch(path,{credentials:"include"}).then(response=>!response.ok).catch(()=>true)))' +
    '.then(results=>document.body.dataset.isolated=String(results.every(Boolean)))</script>';
  const files = [fixture('/index.html', html), fixture('/seek.mp4', movie),
    fixture('/image.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2" fill="teal"/></svg>'),
    fixture('/nested/index.html', '<p>Nested</p>'),
    fixture('/app.js', "import { mark } from './dependency.js'; const response = await fetch('./data.json'); mark((await response.json()).value);"),
    fixture('/dependency.js', "export const mark = value => { document.body.dataset.moduleWorked = value }"),
    fixture('/data.json', '{"value":"loaded"}'),
    fixture('/feed.xml', '<root/>')];
  return { files, movie, html };
}

export function verifyBrowser(fixture) {
  execFileSync('python3', [new URL('./browser.py', import.meta.url).pathname], {
    input: JSON.stringify({ base, ...fixture }),
    stdio: ['pipe', 'inherit', 'inherit'],
  });
}

async function main() {
  const identity = await testIdentity();
  const { key, headers } = identity;
  try {
    const { projects } = await (await request(manage + '/projects', { key })).json();
    assert(projects.some(project => project.title === 'Inbox'));
    await request(manage + '/projects', { method: 'POST', headers, body: { title: 'Rejected' }, status: 401 });
    await request('/api/me/token', { headers: { ...headers, referer: base + '/api/public/d/example/' }, status: 403 });
    console.log('Inbox exists, owner can mint a key, cookie-only mutation and draft token mint rejected');

    const { files, movie, html } = browserFiles();
    const pending = await startDeploy(key, { title: 'Core E2E' }, files);
    await finish(key, pending, 400);
    await upload(pending, files);
    const v1 = await finish(key, pending);
    assert.equal((await finish(key, pending)).version, v1.version);
    const page = await request(v1.url);
    assert.equal(await page.text(), html);
    assert.equal(page.headers.get('access-control-allow-origin'), '*');
    assert.equal(page.headers.get('access-control-allow-credentials'), null);
    for (const flag of ['allow-popups', 'allow-popups-to-escape-sandbox', 'allow-modals']) {
      assert(page.headers.get('content-security-policy').includes(flag));
    }
    const feed = await request(v1.url + 'feed.xml');
    assert.equal(feed.headers.get('content-disposition'), 'attachment');
    const twisted = new URL(v1.url);
    twisted.pathname = twisted.pathname.replace(pending.slug, '%' + pending.slug.charCodeAt(0).toString(16) + pending.slug.slice(1));
    await request(twisted, { status: 404 });
    assert.match(await (await request('/robots.txt')).text(), /Disallow: \/api\/public\/d\//);
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow, noai');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    for (const source of ['cdn.tailwindcss.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com']) {
      assert(page.headers.get('content-security-policy').includes(source));
    }
    assert.equal(await (await request(v1.url + 'nested/')).text(), '<p>Nested</p>');
    const redirect = await request(v1.url + 'seek.mp4', { status: 302 });
    const range = await fetch(new URL(redirect.headers.get('location'), base), { headers: { range: 'bytes=200-399' } });
    if (range.status === 200 && local) {
      assert.deepEqual(Buffer.from(await range.arrayBuffer()), movie);
      console.log('Local EdgeSpark storage returns full bytes for Range. Provider 206 remains a production check.', range.headers.get('content-type'), range.headers.get('accept-ranges'));
    } else {
      assert.equal(range.status, 206);
      assert.equal(range.headers.get('content-range'), 'bytes 200-399/' + movie.length);
      assert.deepEqual(Buffer.from(await range.arrayBuffer()), movie.subarray(200, 400));
    }
    console.log('§12.9 HTML bytes and CDN CSP verified.');
    verifyBrowser({ url: v1.url, cookie: headers.cookie });

    const protectedDraft = await publish(key, { title: 'Protected', access: 'password', password: randomUUID() }, [
      fixture('/index.html', '<p>Hidden</p>'),
    ]);
    const closed = await request(protectedDraft.url, { status: 401 });
    assert.equal(closed.headers.get('x-robots-tag'), 'noindex, nofollow, noai');
    assert.equal(closed.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(closed.headers.get('access-control-allow-origin'), null);
    assert.match(closed.headers.get('content-security-policy'), /^default-src 'none'/);
    assert(!closed.headers.get('content-security-policy').includes('cdn.jsdelivr.net'));
    assert.equal(closed.headers.get('cache-control'), 'private, no-store');
    assert(!(await closed.text()).includes('<p>Hidden</p>'));
    console.log('§12.10 Password-protected draft has privacy headers before access is granted.');

    const v2 = await publish(key, {}, [fixture('/index.html', '<title>v2</title>')], pending.slug);
    assert.equal(v2.url, v1.url);
    assert.equal(await (await request(v2.url)).text(), '<title>v2</title>');
    await request(v2.url + 'seek.mp4', { status: 404 });
    await request(manage + '/drafts/' + pending.slug + '/rollback', {
      method: 'POST', key, body: { version_id: v1.version },
    });
    assert.equal(await (await request(v1.url)).text(), html);
    console.log('§12.13 Republishing keeps the URL, removes stale files, and rollback restores v1.');

    const extinct = await publish(key, { title: 'Expired', expires_in_days: 0 }, [fixture('/index.html', '<p>Expired</p>')]);
    await request(manage + '/drafts/' + pending.slug, { method: 'DELETE', key });
    const signatures = [];
    for (const url of [extinct.url, v1.url, '/api/public/d/aaaaaaaaaaaaaaaaaaaaaaaa/']) {
      const result = await request(url, { status: 404 });
      signatures.push([await result.text(), result.headers.get('cache-control'), result.headers.get('x-robots-tag')]);
    }
    assert.deepEqual(signatures[0], signatures[1]);
    assert.deepEqual(signatures[1], signatures[2]);
    console.log('§12.7 Expired, deleted and unknown drafts return identical 404 bodies and privacy headers.');
  } finally {
    await identity.cleanup();
  }

}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  await main();
}
