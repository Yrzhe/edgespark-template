import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { base, fixture, manage, request } from '../s1.mjs'
import { fixtureRun, readFixture, revokeTestKey } from './walkthrough-fixtures.mjs'

const credentials = await readFixture()
const run = fixtureRun(credentials)
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage()
page.setDefaultTimeout(8000)
const log = []
const requestedShots = new Set(process.argv.slice(2))
const suffix = randomUUID().slice(0, 6)
const testKeyName = `W2 browser ${suffix}`
let keyAttempted = false
const errors = []

const passed = line => { log.push(line); console.log(line) }
const sanitize = value => Object.values(credentials).reduce((text, secret) => text.replaceAll(secret, '[redacted]'), String(value))
  .replace(/(?:esk_[A-Za-z0-9]+|\?k=[^\s"']+)/g, '[redacted]')

const api = (path, options = {}) => request(manage + path, { key: credentials.agentKey, ...options })
const pull = async path => (await api(path)).json()
const view = path => page.goto(base + path)
const dialog = () => page.getByRole('dialog')
const button = name => page.getByRole('button', { name, exact: true })
const response = (path, method = 'GET') => page.waitForResponse(res => new URL(res.url()).pathname === path && res.request().method() === method)
const mutate = async (locator, path, method = 'PATCH') => {
  const [res] = await Promise.all([response(manage + path, method), locator.click()])
  assert.ok(res.ok(), `${method} management request returned ${res.status()}`)
  assert.ok(res.request().headers().authorization?.startsWith('Bearer '), 'Owner write carries a Bearer')
  return res.json()
}

async function shot(name) {
  if (requestedShots.size && !requestedShots.has(name)) return
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({
    path: new URL(`./w2-${name}.png`, import.meta.url).pathname,
    mask: [page.locator('.ad-dialog .ad-copy-field code')],
    maskColor: '#e9ebe6',
    animations: 'disabled',
  })
}

async function createProject(title, customize = false, locked = false) {
  await page.locator('.ad-sidebar-brand').getByRole('button', { name: 'New project' }).click()
  await dialog().getByRole('textbox', { name: 'Name' }).fill(title)
  if (customize) {
    await dialog().getByRole('button', { name: 'Change', exact: true }).click()
    await dialog().getByRole('searchbox', { name: 'Search icons' }).fill('camera')
    await dialog().getByRole('button', { name: 'camera', exact: true }).click()
    await dialog().getByRole('button', { name: 'Peach', exact: true }).click()
    await dialog().getByRole('button', { name: 'Done', exact: true }).click()
  }
  if (locked) await dialog().getByRole('button', { name: 'Password', exact: true }).click()
  await shot(locked ? 'd9-new-project-locked' : 'd9-new-project')
  const result = await mutate(dialog().getByRole('button', { name: 'Create project' }), '/projects', 'POST')
  run.trackProject(result.slug)
  assert.equal(result.title, title)
  return result
}

page.on('pageerror', error => errors.push(error.message))
try {
  await view('/app')
  await button('Sign in').waitFor()
  await shot('d10-sign-in')
  await page.getByLabel('Email').fill(credentials.email)
  await page.getByLabel('Password').fill(credentials.password)
  await button('Sign in').click()
  await page.locator('.ad-sidebar .ad-user').waitFor()
  await page.locator('.ad-main').getByRole('heading', { level: 1 }).first().waitFor()
  passed('D10: EdgeSpark SDK sign-in and authenticated dashboard session')

  const initial = await pull('/projects')
  const inbox = initial.projects.find(project => project.id === 'inbox')
  const inboxRows = await pull(`/projects/${inbox.slug}/drafts`)
  if (inboxRows.total === 0 && (await pull(`/projects/${inbox.slug}/drafts?archived=true`)).total === 0) {
    await page.getByRole('heading', { name: 'Nothing here yet.' }).waitFor()
    await shot('d0-first-run')
    await page.locator('.ad-first-run').getByRole('button', { name: 'Copy setup prompt' }).waitFor()
    passed('D0: empty Inbox and Connect an agent')
    const keyAction = page.locator('.ad-first-run').getByRole('button', { name: 'New key' })
    if (await keyAction.isVisible()) {
      await keyAction.click()
      await dialog().getByRole('textbox', { name: 'Key name' }).fill(testKeyName)
      keyAttempted = true
      const created = await mutate(dialog().getByRole('button', { name: 'Create key' }), '/keys', 'POST')
      await shot('d9-key-created')
      await dialog().getByRole('button', { name: 'Copy agent key' }).click()
      assert.ok((await page.evaluate(() => navigator.clipboard.readText())) === created.plaintext, 'Copied new key')
      await dialog().getByRole('button', { name: 'Copy export command' }).click()
      assert.ok((await page.evaluate(() => navigator.clipboard.readText())).startsWith('export AGENTDRAFT_KEY='), 'Copied export command')
      await dialog().getByRole('button', { name: 'I’ve saved it' }).click()
      passed('D9: created an agent key and verified one-time clipboard actions')
    }
  } else {
    const projectsUrl = base + manage + '/projects'
    const draftPattern = base + manage + `/projects/${inbox.slug}/drafts?*`
    await page.route(projectsUrl, route => route.fulfill({
      json: { projects: [{ ...inbox, draftCount: 0 }] },
    }))
    await page.route(draftPattern, route => route.fulfill({
      json: { project: inbox, drafts: [], total: 0, next_offset: null },
    }))
    try {
      await view('/app')
      await page.getByRole('heading', { name: 'Nothing here yet.' }).waitFor()
      await page.evaluate(() => {
        const label = document.createElement('span')
        label.dataset.visualEvidence = 'mocked-reads'
        label.textContent = 'Visual state only · mocked reads'
        label.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:100;padding:8px 12px;border-radius:8px;background:#1e2620;color:white'
        document.body.append(label)
      })
      await shot('d0-first-run-mocked-reads')
      await page.locator('.ad-first-run').getByRole('button', { name: 'Copy setup prompt' }).waitFor()
      passed('D0: visual state only using intercepted empty Inbox reads; connection card visible')
    } finally {
      await page.unroute(projectsUrl)
      await page.unroute(draftPattern)
      await view('/app')
    }
  }

  const project = await createProject(`Walkthrough ${suffix}`, true)
  assert.equal(project.icon, 'camera')
  assert.equal(project.iconMode, 'manual')
  assert.equal(project.tint.toUpperCase(), '#F6D9C2')
  const lockedProject = await createProject(`Locked walkthrough ${suffix}`, false, true)
  assert.equal(lockedProject.access, 'password')
  await dialog().getByRole('button', { name: 'Copy password', exact: true }).click()
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).length > 12)
  await dialog().getByRole('button', { name: 'Copy link and password', exact: true }).click()
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes('Password: '))
  await shot('d9-password-set')
  await dialog().getByRole('button', { name: 'Done', exact: true }).click()
  passed('D9: created customized and password-protected projects, then copied the one-time password')

  await view(`/app/p/${project.slug}`)
  await button('Change project icon').click()
  await dialog().getByRole('searchbox').fill('sprout')
  await shot('d2-icon-picker')
  const changedIcon = await mutate(dialog().getByRole('button', { name: 'sprout', exact: true }).last(), `/projects/${project.slug}`)
  assert.equal(changedIcon.icon, 'sprout')
  const changedTint = await mutate(dialog().getByRole('button', { name: 'Mint', exact: true }), `/projects/${project.slug}`)
  assert.equal(changedTint.tint.toUpperCase(), '#A1FFCB')
  const matched = await mutate(dialog().getByRole('button', { name: 'Auto-match', exact: true }), `/projects/${project.slug}`)
  assert.equal(matched.iconMode, 'match')
  const shuffled = await mutate(dialog().getByRole('button', { name: 'Shuffle', exact: true }), `/projects/${project.slug}`)
  assert.equal(shuffled.iconMode, 'random')
  await page.keyboard.press('Escape')
  passed('D2: icon search, selection, tint, auto-match, shuffle, and Escape against S3')

  const title = `A/B onboarding walkthrough ${suffix}`
  const v1Body = '<main><h1>Onboarding A/B comparison</h1><p>First version</p></main>'
  const v2Body = '<main><h1>Onboarding A/B comparison</h1><p>Second version</p></main>'
  const initialPublish = await run.publish({ title, project: project.slug, expires_in_days: 2 }, [fixture('/index.html', v1Body)])
  const draftSlug = initialPublish.slug
  await run.publish({}, [fixture('/index.html', v2Body)], draftSlug)
  const route = `/drafts/${draftSlug}`
  const projectRoute = `/projects/${project.slug}/drafts`
  assert.equal(await (await request(initialPublish.url)).text(), v2Body)
  await view(`/app/p/${project.slug}`)
  await page.locator('.ad-draft-table').getByText(title).waitFor()
  assert.ok(await page.locator('.ad-draft-table').getByRole('cell', { name: 'v2', exact: true }).isVisible(), 'Version ordinal comes from the API')
  await shot('d1-project-drafts')
  await page.getByRole('searchbox', { name: /Search .* drafts/ }).fill('missing draft')
  await page.getByRole('heading', { name: 'No matching drafts' }).waitFor()
  await page.getByRole('searchbox', { name: /Search .* drafts/ }).clear()
  await button('Expiring 1').click()
  await page.locator('.ad-draft-table').getByText(title).waitFor()
  await button('Own password 0').click()
  await page.getByRole('heading', { name: 'No drafts here yet' }).waitFor()
  await button('Archived 0').click()
  await page.getByRole('heading', { name: 'No archived drafts' }).waitFor()
  await button('All 1').click()
  await button('Project actions').click()
  await page.locator('.ad-menu-panel').getByRole('button', { name: 'Delete project' }).click()
  const [blockedDelete] = await Promise.all([response(manage + `/projects/${project.slug}`, 'DELETE'), dialog().getByRole('button', { name: 'Delete project' }).click()])
  assert.equal(blockedDelete.status(), 409)
  assert.equal((await blockedDelete.json()).draftCount, 1)
  await dialog().getByRole('alert').getByText('Move or delete 1 draft before deleting this project.').waitFor()
  await shot('d9-delete-project-blocked')
  await dialog().getByRole('button', { name: 'Cancel' }).click()
  passed('D1: non-empty project delete shows the count from the API 409')
  await passed('D1: API-backed project list, filters, counts, and search')
  await page.locator('.ad-draft-table').getByText(title).click()
  await page.getByRole('heading', { name: title }).waitFor()
  await page.frameLocator('.ad-preview iframe').getByRole('heading', { name: 'Onboarding A/B comparison' }).waitFor()
  const pinned = page.locator('.ad-sidebar .ad-project-links a[data-selected=true]')
  await pinned.getByText(project.title, { exact: true }).waitFor()
  assert.ok(await page.locator('.ad-sidebar .ad-user span:nth-child(2)').innerText())
  assert.equal(await page.locator('.ad-sidebar kbd').innerText(), '⌘K')
  assert.equal(await button('Copy unlock link').count(), 0)
  for (const viewport of [1440, 1280]) {
    await page.setViewportSize({ width: viewport, height: 900 })
    const sheet = await page.locator('.ad-main').boundingBox()
    for (const selector of ['.ad-inspector', '.ad-copy-field', '.ad-access-segments', '.ad-access-segments button:last-child']) {
      const bounds = await page.locator(selector).first().boundingBox()
      assert.ok(bounds.x + bounds.width <= sheet.x + sheet.width + 1, `${selector} fits at ${viewport}px`)
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport)
    assert.ok(await page.getByLabel('Expiry duration').isVisible())
    await shot(viewport === 1440 ? 'd3-overview' : 'd3-overview-1280')
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('Desktop').click()
  assert.equal(await button('Desktop').getAttribute('aria-pressed'), 'true')
  await button('Phone').click()
  const [opened] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'Open', exact: true }).click()])
  await opened.waitForLoadState()
  assert.equal(new URL(opened.url()).pathname, new URL(initialPublish.url).pathname)
  await opened.close()
  await button('Copy link').click()
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).endsWith(`/${draftSlug}/`))
  await button('Copy draft link').click()
  await page.getByRole('button', { name: /^Versions/ }).click()
  await page.getByText('Current', { exact: true }).waitFor()
  await mutate(button('Roll back to v1'), route + '/rollback', 'POST')
  assert.equal(await (await request(initialPublish.url)).text(), v1Body)
  await button('Overview').click()
  passed('D3: opened and copied the draft link, switched preview sizes, and restored the v1 bytes')

  const expiry = page.getByLabel('Expiry duration')
  const [expiryUpdate] = await Promise.all([response(manage + route, 'PATCH'), expiry.selectOption('30')])
  assert.equal(expiryUpdate.status(), 200)
  assert.ok((await expiryUpdate.json()).expiresAt > Date.now() + 28 * 86400000)
  await button('Own password').click()
  await dialog().getByRole('radio', { name: /Own password/ }).check()
  await dialog().getByLabel(/^Password/).fill('short')
  assert.ok(await dialog().getByRole('button', { name: 'Set password' }).isDisabled(), 'Short password cannot be submitted')
  await dialog().getByLabel(/^Password/).clear()
  await mutate(dialog().getByRole('button', { name: 'Set password' }), route)
  await dialog().getByRole('button', { name: 'Done' }).click()
  await request(initialPublish.url, { status: 401 })
  await button('Copy unlock link').click()
  const unlock = await page.evaluate(() => navigator.clipboard.readText())
  assert.ok(unlock.includes('?k='), 'Copied scoped unlock link')
  const { status: unlockStatus } = await fetch(unlock, { redirect: 'manual' })
  assert.ok(unlockStatus === 200 || unlockStatus === 302, 'Unlock link grants access')
  await button('Own password').click()
  await dialog().getByText('Unlock links do not expire. Reset link revokes every copy.').waitFor()
  const rotated = await mutate(dialog().getByRole('button', { name: 'Reset link', exact: true }), route)
  assert.ok(rotated.unlock_url && rotated.unlock_url !== unlock, 'Unlock link rotated')
  await request(unlock, { status: 401 })
  await dialog().getByRole('button', { name: 'Close dialog' }).click()
  await button('Anyone with link').click()
  await dialog().getByRole('radio', { name: /Anyone with link/ }).check()
  await mutate(dialog().getByRole('button', { name: 'Save access' }), route)
  await request(initialPublish.url)
  passed('D3: access changes persist and the anonymous viewer route enforces them')

  await api(route, { method: 'PATCH', body: { expires_at: new Date(Date.now() - 86400000).toISOString() } })
  await view(`/app/d/${draftSlug}`)
  await page.getByText(/Link closed · expired/).waitFor()
  await shot('d8-expired')
  const priorExpiry = (await pull(route)).expiresAt
  await request(initialPublish.url, { status: 404 })
  const extended = await mutate(page.locator('.ad-expired-banner').getByRole('button', { name: '30 days' }), route)
  assert.equal(extended.expired, false)
  await request(initialPublish.url)
  await mutate(button('Undo'), route)
  assert.equal((await pull(route)).expiresAt, priorExpiry, 'Undo restored the exact deadline')
  await request(initialPublish.url, { status: 404 })
  await button('Extend and reopen').click()
  await mutate(dialog().getByRole('button', { name: 'Never' }), route)
  assert.equal((await pull(route)).expiresAt, null)
  passed('D8: closed link, 30-day reopen, exact expiry Undo, and Never verified against server and viewer URLs')

  await page.setViewportSize({ width: 390, height: 844 })
  await view('/app')
  const mobileProjects = page.locator('.ad-mobile-projects').getByRole('navigation', { name: 'Project list' })
  await mobileProjects.getByRole('link', { name: /Inbox/ }).waitFor()
  const moreProjects = mobileProjects.getByRole('button', { name: /more projects/ })
  if (await moreProjects.isVisible()) await moreProjects.click()
  await mobileProjects.getByText(lockedProject.title, { exact: true }).waitFor()
  await shot('m1-projects')
  await page.locator('.ad-mobile-projects').getByRole('searchbox').press('A')
  const mobileSearch = page.getByRole('searchbox', { name: 'Find a draft' })
  await mobileSearch.waitFor()
  assert.ok(await mobileSearch.evaluate(node => node === document.activeElement), 'Mobile search keeps focus after navigation')
  await mobileSearch.fill(title)
  await page.locator('.ad-results').getByRole('link', { name: new RegExp(title) }).waitFor()
  await view('/app')
  await mobileProjects.getByText(project.title, { exact: true }).click()
  await page.locator('.ad-draft-list').getByText(title).waitFor()
  await shot('m2-project-drafts')
  await page.locator('.ad-draft-list').getByText(title).click()
  await page.getByRole('heading', { name: title }).waitFor()
  await shot('m3-draft-detail')
  await button('Share').click()
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).endsWith(`/${draftSlug}/`))
  await page.locator('.ad-inspector').getByRole('button', { name: /^Access/ }).click()
  await shot('m4-access-sheet')
  const bounds = await dialog().boundingBox()
  assert.equal(Math.round(bounds.y + bounds.height), 844)
  await dialog().getByRole('button', { name: 'Close dialog' }).click()
  await page.locator('.ad-inspector').getByRole('button', { name: /^Expires/ }).click()
  await dialog().getByRole('button', { name: 'Close dialog' }).click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  passed('M1–M4: mobile project and draft navigation, Share, bottom sheet, expiry, and no overflow')

  await page.setViewportSize({ width: 1440, height: 900 })
  await button('Move to project').click()
  await dialog().getByRole('searchbox').fill('Locked walkthrough')
  await dialog().getByRole('button', { name: lockedProject.title, exact: true }).click()
  await shot('d9-move')
  const moved = await mutate(dialog().getByRole('button', { name: `Move to ${lockedProject.title}` }), route)
  assert.equal(moved.projectSlug, lockedProject.slug)
  assert.equal(moved.url, initialPublish.url)
  assert.ok((await pull(`/projects/${lockedProject.slug}/drafts`)).drafts.some(row => row.slug === draftSlug))
  assert.ok(!(await pull(projectRoute)).drafts.some(row => row.slug === draftSlug))
  await button('Project').click()
  await dialog().getByRole('radio', { name: /^Project/ }).check()
  await mutate(dialog().getByRole('button', { name: 'Save access' }), route)
  await button('Project').click()
  await dialog().getByText('Project unlocks keep working after a draft link reset. Change the project password to revoke them.').waitFor()
  await shot('d9-inherited-access')
  await dialog().getByRole('button', { name: 'Close dialog' }).click()
  await page.locator('.ad-inspector-access').getByText(/The project unlock link opens this draft too/).waitFor()
  await page.locator('.ad-inspector .ad-copy-field').getByText(/Unlock · .*\?k=…/).waitFor()
  await shot('d3-inherited-access')
  passed('AD-20: minimum password length, unlock link rotation, and inherited-access helper verified')

  await mutate(page.locator('.ad-inspector-actions').getByRole('button', { name: 'Archive', exact: true }), route)
  assert.equal((await pull(route)).archived, true)
  await mutate(button('Undo'), route)
  assert.equal((await pull(route)).archived, false)
  await button('Delete draft').click()
  await shot('d9-delete')
  assert.ok(await dialog().getByRole('button', { name: 'Delete forever' }).isDisabled())
  await dialog().getByRole('button', { name: 'Cancel' }).click()
  await button('Delete draft').click()
  await dialog().getByRole('textbox', { name: 'Type the draft name to confirm' }).fill(title)
  await mutate(dialog().getByRole('button', { name: 'Delete forever' }), route, 'DELETE')
  await request(initialPublish.url, { status: 404 })
  await api(route, { status: 404 })
  passed('D9: move retained URL, archive/Undo persisted, and typed delete closed the viewer URL')

  const search = page.locator('.ad-sidebar').getByRole('searchbox')
  await page.keyboard.press('Meta+k')
  assert.ok(await search.evaluate(node => node === document.activeElement))
  await search.fill(`missing ${suffix}`)
  await page.getByRole('heading', { name: 'No matching drafts' }).waitFor()
  if (keyAttempted) {
    await revokeTestKey(page, testKeyName)
    keyAttempted = false
  }
  await page.locator('.ad-user').click()
  await button('Sign in').waitFor()
  assert.deepEqual(errors, [])
  passed('Dashboard search shortcut and sign-out verified. No browser page errors.')
} catch (error) {
  console.error(sanitize(error.stack))
  log.push(sanitize(error.stack))
  process.exitCode = 1
} finally {
  for (const step of [
    async () => { if (keyAttempted) await revokeTestKey(page, testKeyName) },
    async () => { passed(`Cleanup verified ${await run.cleanData()} draft and project resources absent`) },
  ]) {
    try { await step() }
    catch (error) { passed('Cleanup failed: ' + sanitize(error.message)); process.exitCode = 1 }
  }
  await browser.close()
  await writeFile(new URL('./w2-walkthrough.log', import.meta.url), [new Date().toISOString(), ...log, ''].join('\n'))
}
