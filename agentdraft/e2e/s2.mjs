import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { base, manage, request, testIdentity, fixture, publish, browserFiles, verifyBrowser } from './s1.mjs';

const identity = await testIdentity();
const { key, headers } = identity;
try {
  const password = randomUUID();
  const file = fixture('/index.html', '<p>Private fixture</p>');
  const newProject = async (title) => await (await request(manage + '/projects', {
    method: 'POST', body: { title, access: 'password', password }, key, status: 201,
  })).json();
  const a = await newProject('Private project A');
  const b = await newProject('Private project B');
  const inherited = await publish(key, { title: 'Inherited', project: a.slug }, [file]);
  const direct = await publish(key, { title: 'Direct', project: a.slug, access: 'password', password }, [file]);
  const sibling = await publish(key, { title: 'Sibling', project: a.slug }, [file]);

  function cookieFrom(response) {
    const raw = response.headers.get('set-cookie');
    assert.match(raw, /HttpOnly/i);
    assert.match(raw, /Secure/i);
    assert.match(raw, /SameSite=Lax/i);
    assert.match(raw, /Path=\/api\/public\//i);
    return raw.split(';', 1)[0];
  }
  async function unlock(url) {
    const response = await request(url, { status: 302 });
    assert(!new URL(response.headers.get('location'), base).searchParams.has('k'));
    return cookieFrom(response);
  }
  const bare = await request(inherited.url, { status: 401 });
  assert(!((await bare.text()).includes('Private fixture')));
  const aCookie = await unlock(a.unlock_url);
  assert.match(aCookie, /^ap_/);
  const inheritedOpen = await request(inherited.url, { headers: { cookie: aCookie }, status: 302 });
  const cap = new URL(inheritedOpen.headers.get('location'), base);
  assert.match(cap.pathname, /\/~c\/[^/]+\/$/);
  assert.equal(await (await request(cap.href, { headers: { cookie: aCookie } })).text(), '<p>Private fixture</p>');
  await request(sibling.url, { headers: { cookie: aCookie }, status: 302 });
  await request(a.url, { headers: { cookie: aCookie } });
  await request(inherited.url, { status: 401 });
  await request(direct.url, { headers: { cookie: aCookie }, status: 401 });
  const directCookie = await unlock(direct.unlock_url);
  assert.match(directCookie, /^ad_/);
  await request(direct.url, { headers: { cookie: directCookie }, status: 302 });
  await request(a.url, { headers: { cookie: directCookie }, status: 401 });
  await request(sibling.url, { headers: { cookie: directCookie }, status: 401 });
  for (const path of [cap.pathname.replace(inherited.slug, sibling.slug), cap.pathname.replace(/~c\/./, '~c/!')]) {
    await request(path, { status: 404 });
  }
  console.log('§12.1, 3, 11, 12 Project and draft cookies stay within their scope. Foreign and malformed capabilities return 404.');

  await request(manage + '/drafts/' + inherited.slug, { method: 'PATCH', key, body: { project: b.slug } });
  await request(inherited.url, { headers: { cookie: aCookie }, status: 401 });
  await request(cap.href, { status: 404 });
  const bCookie = await unlock(b.unlock_url);
  const bOpen = await request(inherited.url, { headers: { cookie: bCookie }, status: 302 });
  const bCap = bOpen.headers.get('location');
  await request(bCap, { headers: { cookie: bCookie } });
  await request(manage + '/projects/' + b.slug, { method: 'PATCH', key, body: { rotate_link: true } });
  await request(inherited.url, { headers: { cookie: bCookie }, status: 401 });
  await request(bCap, { status: 404 });
  await request(b.unlock_url, { status: 401 });
  console.log('§12.4, 14 Moving and rotating invalidate the old scope cookie and capability without changing the share URL.');

  const formUrl = new URL('_unlock', direct.url);
  const wrong = async (pw, expected) => {
    const response = await fetch(formUrl, {
      method: 'POST', redirect: 'manual', headers: { origin: base },
      body: new URLSearchParams({ password: pw }),
    });
    assert.equal(response.status, expected);
    return response;
  };
  const correct = await wrong(password, 302);
  assert.match(cookieFrom(correct), /^ad_/);
  for (let index = 0; index < 5; index++) {
    assert.match(await (await wrong('incorrect', 401)).text(), /doesn.t open/);
  }
  const limited = await wrong(password, 429);
  assert.match(await limited.text(), /Too many tries/i);
  assert(Number(limited.headers.get('retry-after')) > 0);
  console.log('§12.2 Password form accepts the correct credential and limits attempts after five failures.');

  const assets = await publish(key, { title: 'Sandboxed private media', access: 'password', password }, browserFiles({ cdn: false }).files);
  verifyBrowser({ url: assets.url, cookie: headers.cookie, password, unlockUrl: assets.unlock_url, checkLibraries: false });
} finally {
  await identity.cleanup();
}
