import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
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
let originalSettings
const errors = []
const suffix = randomUUID().slice(0, 6)
const testKeyName = `W3 browser ${suffix}`
let keyAttempted = false

const passed = line => { log.push(line); console.log(line) }
const redact = value => Object.values(credentials).reduce((text, secret) => text.replaceAll(secret, '[redacted]'), String(value))
  .replace(/(?:esk_[A-Za-z0-9]+|\?k=[^\s"']+)/g, '[redacted]')
const api = (path, options = {}) => request(manage + path, { key: credentials.agentKey, ...options })
const pull = async path => (await api(path)).json()
const button = name => page.getByRole('button', { name, exact: typeof name === 'string' })
const dialog = () => page.getByRole('dialog')
const sidebar = () => page.locator('.ad-sidebar')
const open = (path) => page.goto(base + path)
const mutate = async (locator, path, method = 'PATCH') => {
  const [res] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === manage + path && res.request().method() === method),
    locator.click(),
  ])
  assert.ok(res.ok(), `${method} management request returned ${res.status()}`)
  assert.ok(res.request().headers().authorization?.startsWith('Bearer '), 'Owner write carries a Bearer')
  return res.json()
}
const requestedShots = new Set(process.argv.slice(2))
const comps = {
  'd4-data': 'd4-draft-detail-data',
  'd5-archive': 'd5-archive',
  'd6-agent-keys': 'd6-agent-keys',
  'd7-settings': 'd7-settings',
}
async function shot(name) {
  if (requestedShots.size && !requestedShots.has(name)) return
  await page.waitForLoadState('domcontentloaded')
  const toastDismiss = page.getByRole('button', { name: 'Dismiss notification' })
  if (await toastDismiss.isVisible() && !(await dialog().count())) await toastDismiss.click()
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
  const screenshot = fileURLToPath(new URL(`./w3-${name}.png`, import.meta.url))
  await page.screenshot({
    path: screenshot,
    fullPage: true,
    mask: [page.locator('.ad-dialog .ad-copy-field code:visible')],
    maskColor: '#e9ebe6',
    animations: 'disabled',
  })
  if (comps[name]) {
    const reference = fileURLToPath(new URL(`../../../../docs/design/agentdraft/comps/${comps[name]}.png`, import.meta.url))
    const result = fileURLToPath(new URL(`./w3-${name.slice(0, 2)}-comparison.png`, import.meta.url))
    const profile = process.env.SRGB_PROFILE ?? '/System/Library/ColorSync/Profiles/sRGB Profile.icc'
    execFileSync('magick', ['(', reference, '-profile', profile, ')', screenshot, '-background', '#edefea', '-gravity', 'north', '+append', result])
  }
}

page.on('pageerror', error => errors.push(error.message))
try {
  await open('/app')
  await page.getByLabel('Email').fill(credentials.email)
  await page.getByLabel('Password').fill(credentials.password)
  await button('Sign in').click()
  await sidebar().locator('.ad-user').waitFor()

  const title = `Archive walkthrough ${suffix}`
  const draft = await run.publish({ title, expires_in_days: null, access: 'link' }, [fixture('/index.html', '<p>Archive walkthrough</p>')])
  const draftRoute = `/drafts/${draft.slug}`
  const archive = () => api(draftRoute, { method: 'PATCH', body: { archived: true } })
  await archive()
  await sidebar().getByRole('link', { name: /^Archive/ }).click()
  await page.getByRole('heading', { name: 'Archive', exact: true }).waitFor()
  await page.locator('.ad-management-table').waitFor()
  const archivePreview = page.getByRole('row').filter({ hasText: title })
  await archivePreview.getByRole('button', { name: /^More actions/ }).click()
  await shot('d5-archive')
  await page.keyboard.press('Escape')
  const loadMore = button('Load more')
  if (await loadMore.isVisible()) {
    const before = await page.locator('.ad-management-table tbody tr').count()
    await loadMore.click()
    assert.ok(await page.locator('.ad-management-table tbody tr').count() > before)
  }
  await button(/^Link open/).click()
  await button(/^Expired/).click()
  await button(/^All/).click()
  await page.getByRole('searchbox', { name: 'Search archive' }).fill(title)
  const row = page.getByRole('row').filter({ hasText: title })
  await row.waitFor()
  await row.getByRole('button', { name: /^More actions/ }).click()
  await row.getByRole('button', { name: 'Copy link', exact: true }).click()
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())).endsWith(`/${draft.slug}/`))
  await row.getByRole('button', { name: /^More actions/ }).click()
  const closeLink = row.getByRole('button', { name: 'Close link', exact: true })
  if (await closeLink.isVisible()) {
    await mutate(closeLink, draftRoute)
    await request(draft.url, { status: 404 })
    await mutate(button('Undo'), draftRoute)
    assert.equal((await pull(draftRoute)).expiresAt, null)
  } else { await page.keyboard.press('Escape') }
  await mutate(row.getByRole('button', { name: 'Unarchive' }), draftRoute)
  assert.equal((await pull(draftRoute)).archived, false)
  await mutate(button('Undo'), draftRoute)
  assert.equal((await pull(draftRoute)).archived, true)
  passed('D5: archive filters, search, link copy, closing/reopening, unarchive and Undo verified')
  await page.getByRole('link', { name: 'Archive settings' }).click()
  await page.waitForURL('**/app/settings#archive-settings')

  originalSettings = await pull('/settings')
  await page.getByRole('heading', { name: 'Default expiry for new drafts' }).waitFor()
  await page.setViewportSize({ width: 1440, height: 1250 })
  await shot('d7-settings')
  await page.setViewportSize({ width: 1440, height: 900 })
  const change = (locator) => mutate(locator, '/settings')
  const expiryOptions = page.getByRole('group', { name: 'Default expiry for new drafts' })
  for (const [label, days] of [['Never', null], ['30 days', 30], ['60 days', 60]]) {
    assert.equal((await change(expiryOptions.getByRole('button', { name: label, exact: true }))).default_expiry_days, days)
  }
  await button('Custom').click()
  await page.getByLabel('Days', { exact: true }).fill('0')
  assert.equal(await page.getByLabel('Days', { exact: true }).evaluate(node => node.checkValidity()), false)
  await page.getByLabel('Days', { exact: true }).fill('45')
  assert.equal((await change(button('Save expiry'))).default_expiry_days, 45)
  const expiryRule = originalSettings.expired_action === 'archive' ? 'keep' : 'archive'
  assert.equal((await change(page.getByRole('radio', { name: expiryRule === 'archive' ? 'Move it to Archive' : 'Keep it in the project' }))).expired_action, expiryRule)
  for (const [label, key] of [['Archived links keep working', 'archived_links_open'], ['Republishing unarchives', 'republish_unarchives']]) {
    const toggle = page.getByRole('switch', { name: label })
    const next = !originalSettings[key]
    assert.equal((await change(toggle))[key], next)
    await toggle.getAttribute('aria-checked').then(value => assert.equal(value, String(next)))
  }
  assert.equal((await change(button('Random'))).project_icon_mode, 'random')
  assert.equal((await change(button('Match name'))).project_icon_mode, 'match')
  for (const [label, limit] of [['Off', 0], ['1 MB', 1], ['2 MB', 2], ['10 MB', 10]]) {
    assert.equal((await change(button(label))).max_upload_mb, limit)
  }
  await page.getByRole('button', { name: /^Change records per draft/ }).click()
  await page.getByLabel('Record limit', { exact: true }).fill('9000')
  assert.equal((await change(button('Save limit'))).max_records_per_draft, 9000)
  assert.equal((await change(button('Increase record limit'))).max_records_per_draft, 9001)
  assert.equal((await change(button('Decrease record limit'))).max_records_per_draft, 9000)
  assert.equal((await pull('/settings')).max_records_per_draft, 9000)
  await api('/settings', { method: 'PATCH', body: originalSettings })
  originalSettings = undefined
  passed('D7: each setting type persisted through the API; defaults restored')

  await sidebar().getByRole('link', { name: /^Agent keys/ }).click()
  await page.locator('.ad-keys-table').first().waitFor()
  const activeKeys = await page.evaluate(async () => (await (await fetch('/api/public/manage/keys')).json()).keys.filter(key => key.revokedAt === null).length)
  assert.ok((await page.locator('.ad-management-head p').innerText()).startsWith(activeKeys + ' active'))
  assert.equal(await sidebar().getByRole('link', { name: /^Agent keys/ }).locator('small').innerText(), String(activeKeys))
  await shot('d6-agent-keys')
  await page.getByRole('region', { name: 'Connect an agent' }).getByRole('button', { name: 'Copy setup prompt' }).waitFor()
  const keyName = testKeyName
  await button('New key').click()
  await dialog().getByLabel('Key name').fill(keyName)
  keyAttempted = true
  const created = await mutate(dialog().getByRole('button', { name: 'Create key' }), '/keys', 'POST')
  await shot('d6-key-created')
  await dialog().getByRole('button', { name: 'Copy agent key' }).click()
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())) === created.plaintext)
  await dialog().getByRole('button', { name: 'Copy export command' }).click()
  assert.ok((await page.evaluate(() => navigator.clipboard.readText())) === 'export AGENTDRAFT_KEY=' + created.plaintext)
  await dialog().getByRole('button', { name: 'I’ve saved it' }).click()
  await api('/projects', { key: created.plaintext })
  await page.getByRole('columnheader', { name: 'Drafts', exact: true }).first().waitFor()
  await run.publish({ title: `Key attribution walkthrough ${suffix}`, expires_in_days: null }, [fixture('/index.html', '<p>Key attribution</p>')], undefined, created.plaintext)
  await open('/app/agents')
  const createdRow = page.locator('.ad-keys-table').first().getByRole('row').filter({ hasText: keyName })
  await createdRow.getByRole('cell', { name: '1', exact: true }).waitFor()
  assert.ok(created.key.prefix.length > 'esk_'.length)
  assert.ok(created.key.prefix.length < created.plaintext.length)
  assert.ok(created.plaintext.startsWith(created.key.prefix))
  assert.equal(await createdRow.locator('td:nth-child(2) code').innerText(), created.key.prefix + '…')
  await shot('d6-agent-keys')
  passed('D6: a draft published by the test key increments only that key’s API count')
  await button('Revoke ' + keyName).click()
  await dialog().getByRole('button', { name: 'Cancel' }).click()
  await button('Revoke ' + keyName).click()
  await mutate(dialog().getByRole('button', { name: 'Revoke key' }), '/keys/' + created.key.id, 'DELETE')
  await api('/projects', { key: created.plaintext, status: 401 })
  const active = page.locator('.ad-keys-table').first()
  await active.getByRole('row').filter({ hasText: keyName }).waitFor({ state: 'detached' })
  await page.locator('.ad-revoked-keys summary').click()
  await page.locator('.ad-revoked-keys').getByRole('row').filter({ hasText: keyName }).getByText('Revoked', { exact: true }).waitFor()
  await page.locator('.ad-revoked-keys summary').click()
  passed('D6: Connect an agent entry, manual key creation, one-time clipboard copy, and actual Bearer revocation verified')

  const docs = page.getByRole('link', { name: 'Agent docs', exact: true })
  assert.equal(await docs.getAttribute('href'), '/llms.txt')
  const [docsResponse] = await Promise.all([page.waitForNavigation(), docs.click()])
  passed(`D6: docs link reached /llms.txt (${docsResponse.status()} ${docsResponse.headers()['content-type']})`)
  await page.goBack()

  const dataTitle = `Viewer feedback walkthrough ${suffix}`
  const schema = fixture('/agentdraft.json', JSON.stringify({ collections: {
    comments: { viewers: ['add', 'read'], files: { types: ['image/png', 'text/csv'], max_mb: 2 } },
    picks: { viewers: ['add'], one_per_viewer: true },
  } }))
  const longPage = '/content/review/iterations/hero-v2/publish/index.html'
  const dataDraft = await run.publish({ title: dataTitle, expires_in_days: null, access: 'link' }, [
    fixture('/index.html', '<p>Viewer feedback</p>'), fixture(longPage, '<p>Detailed results</p>'), schema,
  ])
  const dataRoute = `/drafts/${dataDraft.slug}`
  const viewerResponse = await request(dataDraft.url, { status: 302 })
  const capabilityPage = new URL(viewerResponse.headers.get('location'), base)
  const add = async (collection, data, status = 201, file_id, pagePath = '/index.html') => {
    const response = await request(new URL('_data/' + collection, capabilityPage), {
      method: 'POST', headers: { origin: 'null' }, body: { data, file_id, page: pagePath }, status,
    })
    return response.json()
  }
  const art = fileURLToPath(new URL('../../web/public/agentdraft-art/rousseau-meadow.jpg', import.meta.url))
  const png = execFileSync('magick', [art, '-resize', '136x84^', '-gravity', 'center', '-extent', '136x84', 'png:-'])
  const uploadAttachment = async (body, type) => {
    const result = await fetch(new URL('_data/comments/upload', capabilityPage), {
      method: 'POST',
      headers: { origin: 'null', 'Content-Type': type, 'X-AgentDraft-File-Size': String(body.length) },
      body,
    })
    assert.equal(result.status, 201)
    return result.json()
  }
  const upload = await uploadAttachment(png, 'image/png')
  const csvFile = Buffer.from('label,value\nalpha,1\n')
  const csvUpload = await uploadAttachment(csvFile, 'text/csv')
  const literal = '<strong>Keep angle brackets visible</strong>'
  const original = await add('comments', { text: literal, selector: 'main h1', region: { x: 20, y: 10, width: 500, height: 148 } }, 201, upload.file_id)
  await add('comments', { text: 'Here are the sample results from the first version.' }, 201, csvUpload.file_id, longPage)
  await run.publish({}, [fixture('/index.html', '<p>Viewer feedback, second version</p>'), schema], dataDraft.slug)
  await add('comments', { text: 'The updated layout reads well.' })
  await add('picks', { value: 'Draft B' })
  await api(dataRoute + '/data/comments', { method: 'POST', body: { data: { text: 'The updated layout is in v2.', reply_to: original.id }, page: '/' }, status: 201 })
  const summary = await pull(dataRoute + '/data')
  assert.equal(summary.count, 5)
  assert.equal(summary.newCount, 2)

  await open(`/app/d/${dataDraft.slug}`)
  const summaryPanel = page.locator('.ad-inspector .ad-data-summary')
  await summaryPanel.getByText('Collects', { exact: true }).waitFor()
  assert.ok(await summaryPanel.getByText('comments', { exact: true }).isVisible())
  assert.ok(await page.getByRole('button', { name: 'Data 2 new', exact: true }).isVisible())
  await shot('d3-data-summary')
  await summaryPanel.getByRole('button', { name: 'Open data' }).click()
  await page.getByText(literal, { exact: true }).waitFor()
  await page.getByText('selector "main h1" · region 500×148', { exact: true }).waitFor()
  await page.getByText('files: png, csv ≤ 2 MB', { exact: true }).waitFor()
  await page.getByText('one per viewer', { exact: true }).waitFor()
  await page.locator('.ad-record-table tr[data-new=true] .ad-new-record-dot').waitFor()
  const agentChip = page.locator('.ad-record-table .ad-agent-chip')
  await agentChip.waitFor()
  assert.ok((await agentChip.locator('xpath=ancestor::tr').boundingBox()).height <= 70, 'Agent row keeps compact author and version labels')
  const longPathCell = page.locator(`.ad-record-page[title="${longPage}"]`)
  assert.equal(await longPathCell.getAttribute('title'), longPage)
  assert.ok(await longPathCell.evaluate(node => {
    const prefix = node.querySelector('.ad-record-page-start')
    return prefix.scrollWidth > prefix.clientWidth && getComputedStyle(node).whiteSpace === 'nowrap'
  }))
  assert.equal(await page.locator('.ad-record-table time').first().evaluate(node => getComputedStyle(node).whiteSpace), 'nowrap')
  assert.equal(await page.locator('.ad-record-table .ad-record-text strong').count(), 0, 'Viewer markup is rendered as literal text')
  const column = await page.locator('.ad-data-sidebar').boundingBox()
  const collectionCard = await page.locator('.ad-collecting').boundingBox()
  assert.ok(Math.abs(column.y + column.height - collectionCard.y - collectionCard.height) <= 22, 'Collecting stays pinned at the bottom')
  const file = page.getByRole('link', { name: 'Open image attachment', exact: true })
  await file.locator('img').evaluate(image => image.decode())
  await shot('d4-data')
  const versionFilter = page.getByLabel('Filter by version')
  await versionFilter.selectOption({ label: 'v1' })
  assert.ok(await page.getByText(literal, { exact: true }).isVisible())
  assert.equal(await page.getByText('The updated layout reads well.', { exact: true }).count(), 0)
  await versionFilter.selectOption('all')
  assert.equal(await file.getAttribute('target'), '_blank')
  assert.equal(await page.locator('.ad-record-table iframe, .ad-record-table object').count(), 0)
  assert.equal(await file.locator('img').getAttribute('src'), await file.getAttribute('href'))
  const thumbnail = await file.locator('img').boundingBox()
  assert.equal(thumbnail.width, 68)
  assert.equal(thumbnail.height, 42)
  const csvAttachment = page.getByRole('link', { name: 'Open CSV attachment' })
  assert.ok(await csvAttachment.isVisible())
  assert.equal(await csvAttachment.locator('img').count(), 0)
  assert.equal(await csvAttachment.getAttribute('target'), '_blank')
  const csvAttachmentResponse = await fetch(await csvAttachment.getAttribute('href'))
  assert.deepEqual(Buffer.from(await csvAttachmentResponse.arrayBuffer()), csvFile)
  const fileResponse = await fetch(await file.getAttribute('href'))
  assert.deepEqual(Buffer.from(await fileResponse.arrayBuffer()), png)
  const [popup, fileDownload] = await Promise.all([
    page.waitForEvent('popup', { timeout: 2000 }).catch(() => null),
    page.waitForEvent('download', { timeout: 2000 }).catch(() => null),
    file.click(),
  ])
  assert.ok(popup || fileDownload, 'Attachment action opened a tab or triggered a download')
  if (popup) await popup.close()
  if (fileDownload) await fileDownload.delete()

  for (const format of ['JSON', 'CSV']) {
    await button('Export').click()
    const [download] = await Promise.all([page.waitForEvent('download'), button('Export ' + format).click()])
    assert.equal(download.suggestedFilename(), `comments.${format.toLowerCase()}`)
    const bytes = await readFile(await download.path(), 'utf8')
    if (format === 'JSON') assert.equal(JSON.parse(bytes).records.length, 4)
    else assert.ok(bytes.includes('created_at') && bytes.includes('The updated layout reads well.'))
    await download.delete()
  }
  const paused = await mutate(page.getByRole('switch', { name: 'Stop collecting' }), dataRoute)
  assert.equal(paused.collecting, false)
  await add('comments', { text: 'This write is rejected while paused' }, 403)
  assert.equal((await pull(dataRoute + '/data')).count, 5)
  const resumed = await mutate(page.getByRole('switch', { name: 'Resume collecting' }), dataRoute)
  assert.equal(resumed.collecting, true)
  const third = await add('comments', { text: 'A new answer after resuming.' })
  assert.ok(third.id)

  const firstRecord = page.getByRole('row').filter({ hasText: literal })
  await firstRecord.getByRole('button', { name: 'Record actions' }).click()
  await firstRecord.getByRole('button', { name: 'Delete record' }).click()
  await dialog().getByRole('button', { name: 'Cancel' }).click()
  await firstRecord.getByRole('button', { name: 'Record actions' }).click()
  await firstRecord.getByRole('button', { name: 'Delete record' }).click()
  await mutate(dialog().getByRole('button', { name: 'Delete record' }), dataRoute + '/data/comments/' + original.id, 'DELETE')
  assert.ok(!(await pull(dataRoute + '/data/comments')).records.some(row => row.id === original.id))
  await page.getByRole('button', { name: /^picks / }).click()
  await page.getByText(/Draft B/).waitFor()
  await page.getByRole('button', { name: /^comments / }).click()
  await button('Collection actions').click()
  await button('Clear collection').click()
  assert.ok(await dialog().getByRole('button', { name: 'Clear records' }).isDisabled())
  await dialog().getByRole('textbox', { name: 'Type the collection name to confirm' }).fill('comments')
  await shot('d4-clear')
  await mutate(dialog().getByRole('button', { name: 'Clear records' }), dataRoute + '/data/comments', 'DELETE')
  assert.equal((await pull(dataRoute + '/data/comments')).records.length, 0)
  assert.equal((await pull(dataRoute + '/data/picks')).records.length, 1)
  passed('D4: collections and counts, literal viewer text, attachment bytes, version filter, JSON/CSV downloads, pause/resume, record delete, and collection clear verified')

  await page.setViewportSize({ width: 390, height: 844 })
  await open(`/app/d/${dataDraft.slug}`)
  await page.getByRole('button', { name: 'See all 1' }).waitFor()
  await shot('m3-viewer-data')
  await page.getByRole('button', { name: 'See all 1' }).click()
  await page.getByRole('heading', { name: 'Collections' }).waitFor()
  await page.locator('.ad-data-grid').getByRole('button', { name: 'Overview' }).click()
  await page.getByRole('button', { name: 'See all 1' }).waitFor()
  await open('/app')
  const activity = page.locator('.ad-activity')
  await activity.locator('summary').waitFor()
  await shot('m1-activity')
  await activity.locator('summary').click()
  const latestActivity = await pull('/activity')
  const visibleDraft = latestActivity.drafts.find(row => row.slug === dataDraft.slug) ?? latestActivity.drafts[0]
  await activity.locator(`a[href="/app/d/${visibleDraft.slug}?view=data"]`).click()
  await page.getByRole('heading', { name: 'Collections' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  passed('M1/M3: 24-hour activity digest and mobile Viewer data navigation verified')
  assert.deepEqual(errors, [])
} catch (error) {
  const message = redact(error.stack)
  log.push(message)
  console.error(message)
  process.exitCode = 1
} finally {
  for (const step of [
    async () => { if (originalSettings) await api('/settings', { method: 'PATCH', body: originalSettings }) },
    async () => { if (keyAttempted) { await revokeTestKey(page, testKeyName); passed('Cleanup verified no active walkthrough key remains') } },
    async () => { passed(`Cleanup verified ${await run.cleanData()} draft and project resources absent`) },
  ]) {
    try { await step() }
    catch (error) { passed('Cleanup failed: ' + redact(error.message)); process.exitCode = 1 }
  }
  await browser.close()
  await writeFile(new URL('./w3-walkthrough.log', import.meta.url), [new Date().toISOString(), ...log, ''].join('\n'))
}
