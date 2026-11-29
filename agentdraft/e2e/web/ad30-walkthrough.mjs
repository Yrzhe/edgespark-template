import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { base, manage, request } from '../s1.mjs'
import { readFixture, revokeTestKey } from './walkthrough-fixtures.mjs'

const credentials = await readFixture()
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await context.newPage()
page.setDefaultTimeout(9000)

const log = []
const issued = []
const cleanupNames = new Set()
const protectedStrings = new Set(Object.values(credentials))
const nonce = randomUUID().slice(0, 6)
const errors = []
const passes = line => { log.push(line); console.log(line) }
const redact = message => [...protectedStrings].reduce((value, secret) => value.replaceAll(secret, '[redacted]'), String(message))
const open = path => page.goto(base + path)
const region = () => page.getByRole('region', { name: 'Connect an agent' })
const sheet = () => page.getByRole('dialog', { name: 'Connect an agent' })
const picker = () => region().getByRole('group', { name: 'Choose an agent' })
const more = () => picker().getByRole('button', { name: 'More agents', exact: true })
const search = () => picker().getByRole('combobox', { name: 'Search agents' })
const topAgents = ['Claude Code', 'Codex', 'Antigravity', 'Cursor', 'OpenClaw', 'OpenCode']
const screenshotStyle = '.ad-keys-table td:nth-child(2) code { visibility: hidden; }'

async function pickerShot(filename) {
  if (!process.argv.includes('--ad35-captures')) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: fileURLToPath(new URL(`./${filename}.png`, import.meta.url)), animations: 'disabled', style: screenshotStyle })
}

async function screenshot(width, state, intercepted = false) {
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
  if (intercepted) {
    await page.evaluate(() => {
      const parent = document.querySelector('dialog[open] .ad-dialog-content') ?? document.querySelector('.ad-connect-card')
      const label = document.createElement('p')
      label.dataset.ad30Evidence = 'expired'
      label.textContent = 'expired state: status read intercepted'
      label.style.cssText = 'background:#f7efe1;color:#573813;font-size:12px;padding:6px 10px;border-radius:6px;margin-top:2px'
      parent?.append(label)
    })
  }
  try {
    assert.equal(await region().locator('pre[data-setup-code-revealed=true]').count(), 0)
    await page.screenshot({
      path: fileURLToPath(new URL(`./ad30-${width}-${state}.png`, import.meta.url)),
      fullPage: width === 1440,
      animations: 'disabled',
      style: screenshotStyle,
    })
  } finally {
    if (intercepted) await page.evaluate(() => document.querySelector('[data-ad30-evidence]')?.remove())
  }
}

async function choose(label) {
  const chip = picker().getByRole('button', { name: label, exact: true })
  await chip.click()
  assert.equal(await chip.getAttribute('aria-pressed'), 'true')
}

async function issue(agent) {
  const reply = page.waitForResponse(response =>
    new URL(response.url()).pathname === manage + '/connect-codes' && response.request().method() === 'POST',
  ).then(async response => {
    assert.equal(response.status(), 201)
    assert.ok(response.request().headers().authorization?.startsWith('Bearer '), 'Issuing uses the owner token')
    assert.equal(response.request().postDataJSON().agent, agent)
    const value = await response.json()
    protectedStrings.add(value.code)
    const entry = { ...value, agent, redeemed: false }
    issued.push(entry)
    return entry
  })
  const [entry] = await Promise.all([reply, region().getByRole('button', { name: 'Copy setup prompt', exact: true }).click()])
  await region().getByText('Setup prompt copied.', { exact: true }).waitFor()
  const clipboard = await page.evaluate(() => navigator.clipboard.readText())
  assert.ok(clipboard === entry.prompt && clipboard.includes(entry.code), 'Clipboard contains the complete server prompt')
  assert.ok(clipboard.includes(base + '/install.sh'), 'Setup instructions come from the server')
  assert.ok(clipboard.includes(` --agent ${agent} --base `), 'Server prompt includes the exact chosen harness ID')
  return entry
}

async function redeem(entry, machine) {
  const response = await request('/api/public/connect', {
    method: 'POST', body: { code: entry.code, agent: entry.agent, machine },
  })
  const result = await response.json()
  protectedStrings.add(result.key)
  entry.redeemed = true
  cleanupNames.add(result.key_name)
  assert.ok(result.base_url === base && result.key_name.endsWith(machine), 'Redeem returned the expected agent and machine')
  return result
}

async function mobileSheet() {
  await page.locator('.ad-agent-guides').getByRole('button', { name: 'Connect an agent', exact: true }).click()
  await sheet().waitFor()
  const box = await sheet().boundingBox()
  assert.equal(Math.round(box.y + box.height), 844, 'Mobile connect uses a bottom sheet')
}

async function verifyFirstRun() {
  const projectsUrl = base + manage + '/projects'
  const inbox = await page.evaluate(async url => {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Could not read Inbox for the first-run fixture')
    return (await response.json()).projects.find(project => project.id === 'inbox')
  }, projectsUrl)
  assert.ok(inbox)
  const draftPattern = projectsUrl + `/${inbox.slug}/drafts?*`
  await page.route(projectsUrl, route => route.fulfill({ json: { projects: [{ ...inbox, draftCount: 0 }] } }))
  await page.route(draftPattern, route => route.fulfill({ json: { project: inbox, drafts: [], total: 0, next_offset: null } }))
  try {
    await open('/app')
    await page.getByRole('heading', { name: 'Nothing here yet.' }).waitFor()
    await more().click()
    await search().fill('claw')
    await picker().getByRole('option', { name: 'OpenClaw', exact: true }).click()
    assert.equal(await picker().getByRole('button', { name: 'OpenClaw', exact: true }).getAttribute('aria-pressed'), 'true')
    passes('D0: intercepted empty Inbox reads, then opened search and selected OpenClaw in the first-run card')
  } finally {
    await page.unroute(projectsUrl)
    await page.unroute(draftPattern)
  }
  await open('/app/agents')
}

page.on('pageerror', error => errors.push(error.message))
try {
  await open('/app/agents')
  await page.getByLabel('Email').fill(credentials.email)
  await page.getByLabel('Password').fill(credentials.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('heading', { name: 'Agent keys', exact: true }).waitFor()
  await page.evaluate(() => localStorage.setItem('agentdraft.last-setup-agent', 'trae-cn'))
  await open('/app/agents')
  await picker().getByRole('button', { name: 'TRAE', exact: true, pressed: true }).waitFor()
  passes('A saved TRAE China preference selects the unified TRAE entry after reload')
  await verifyFirstRun()

  for (const width of [1440, 390]) {
    const mobile = width === 390
    if (mobile) {
      await page.setViewportSize({ width, height: 844 })
      await open('/app')
      await page.locator('.ad-mobile-projects').getByRole('button', { name: 'Connect an agent' }).click()
      await sheet().getByRole('button', { name: 'New key', exact: true }).click()
      await page.getByRole('dialog', { name: 'New agent key' }).getByRole('button', { name: 'Cancel' }).click()
      await open('/app/agents')
      await mobileSheet()
      await picker().getByRole('button', { name: 'DeepSeek Harness', exact: true, pressed: true }).waitFor()
      assert.ok(await picker().getByRole('button').evaluateAll(buttons => buttons.every(button => button.getBoundingClientRect().height >= 44)))
      await more().click()
      await search().fill('warp')
      const warp = picker().getByRole('option', { name: 'Warp', exact: true })
      assert.equal(await warp.locator('.ad-agent-letter').textContent(), 'W')
      assert.ok((await warp.boundingBox()).height >= 44)
      await search().press('Escape')
      await sheet().waitFor()
      assert.equal(await more().getAttribute('aria-expanded'), 'false')
      await more().click()
      await search().fill('warp')
      await warp.click()
      await picker().getByRole('button', { name: 'Warp', exact: true, pressed: true }).waitFor()
      await page.evaluate(() => document.activeElement.blur())
      await pickerShot('ad35-picker-390')
      passes('390px: remembered off-chip selection, accessible manual path, lettermark row, and Escape dismisses search while keeping the sheet open')
    } else {
      await picker().getByRole('button', { name: 'OpenClaw', exact: true, pressed: true }).waitFor()
      assert.deepEqual(await picker().getByRole('button').allTextContents(), [...topAgents, 'More agents'])
      for (const label of [...topAgents.slice(1), topAgents[0]]) await choose(label)
      assert.equal(await picker().locator('img').count(), 6)
      await page.evaluate(() => document.activeElement.blur())
      await pickerShot('ad35-picker-1440')
      await more().press('Enter')
      assert.ok(await search().evaluate(input => input === document.activeElement))
      const options = picker().getByRole('option')
      assert.equal(await options.count(), 32)
      assert.equal(await options.last().getAttribute('id'), await picker().getByRole('option', { name: 'Other', exact: true }).getAttribute('id'))
      await search().press('ArrowDown')
      assert.equal(await search().getAttribute('aria-activedescendant'), await picker().getByRole('option', { name: 'Codex', exact: true }).getAttribute('id'))
      await search().fill('trae')
      assert.equal(await options.count(), 1)
      await picker().getByRole('option', { name: 'TRAE', exact: true }).waitFor()
      await search().fill('no agent matches this')
      await picker().getByRole('status').getByText('No agents found.').waitFor()
      await search().fill('')
      await search().pressSequentially('deep')
      assert.equal(await options.count(), 1)
      await picker().getByRole('option', { name: 'DeepSeek Harness', exact: true }).waitFor()
      await pickerShot('ad35-picker-search-1440')
      await search().press('Enter')
      assert.ok(await more().evaluate(button => button === document.activeElement))
      await open('/app/agents')
      await picker().getByRole('button', { name: 'DeepSeek Harness', exact: true, pressed: true }).waitFor()
      passes('1440px: six logo chips, 32 options with one TRAE and Other last, keyboard search, and DeepSeek Harness still selected after reload')
    }
    if (mobile) await choose('Codex')
    const agent = mobile ? 'codex' : 'deepseek'
    const copy = region().getByRole('button', { name: 'Copy setup prompt', exact: true })
    assert.ok(await copy.isEnabled())
    await screenshot(width, 'idle')

    const attempt = await issue(agent)
    passes(`${width}px: live setup prompt includes --agent ${agent}`)
    const prompt = region().locator('pre')
    const [first, ...rest] = attempt.code.split('-')
    assert.ok((await prompt.innerText()).includes(first + '-' + rest.map(group => '•'.repeat(group.length)).join('-')))
    assert.ok(!(await prompt.innerText()).includes(attempt.code))
    await region().getByRole('button', { name: 'Reveal code' }).click()
    assert.ok((await prompt.innerText()).includes(attempt.code), 'Reveal opens the actual code in memory')
    await region().getByRole('button', { name: 'Hide code' }).click()
    assert.ok(!(await prompt.innerText()).includes(attempt.code), 'Hide restores masking')
    await region().getByText(/Waiting for your agent · expires in \d+:\d{2}/).waitFor()
    const poll = await page.waitForResponse(response => new URL(response.url()).pathname === manage + '/connect-codes/' + attempt.id)
    assert.equal((await poll.json()).status, 'pending')
    await screenshot(width, 'waiting')

    const redeemed = await redeem(attempt, `Browser ${width} ${nonce}`)
    await region().getByText('Connected as ' + redeemed.key_name, { exact: true }).waitFor()
    await request('/api/public/connect', { method: 'POST', body: { code: attempt.code, agent, machine: 'Repeat' }, status: 404 })
    assert.equal(await region().getByRole('button', { name: 'Reveal code' }).count(), 0)
    await screenshot(width, 'connected')
    if (mobile) await sheet().getByRole('button', { name: 'Close dialog' }).click()
    await page.locator('.ad-keys-table').first().getByRole('row').filter({ hasText: redeemed.key_name }).waitFor()
    if (mobile) await mobileSheet()
    passes(`${width}px: copied the live prompt, verified masking and reveal, observed real pending and connected reads, and saw the new key without reload`)

    const expiry = await issue(agent)
    const statusUrl = base + manage + '/connect-codes/' + expiry.id
    await page.route(statusUrl, route => route.fulfill({ json: { status: 'expired' } }), { times: 1 })
    await region().getByText('Code expired. Copy a new prompt.', { exact: true }).waitFor()
    assert.ok(await copy.isEnabled(), 'Owner can issue a new code after expiry')
    await screenshot(width, 'expired', true)
    await page.unroute(statusUrl)
    await redeem(expiry, `Cleanup ${width} ${nonce}`)
    passes(`${width}px: expired-state screenshot uses one intercepted GET status read`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.deepEqual(errors, [])
} catch (error) {
  const message = redact(error.stack)
  log.push(message)
  console.error(message)
  process.exitCode = 1
} finally {
  let cleanupFailed = false
  for (const entry of issued.filter(code => !code.redeemed)) {
    try { await redeem(entry, `Cleanup ${nonce}`) }
    catch (error) { passes('Setup code cleanup failed: ' + redact(error.message)); cleanupFailed = true; process.exitCode = 1 }
  }
  for (const name of cleanupNames) {
    try { await revokeTestKey(page, name) }
    catch (error) { passes('Key cleanup failed: ' + redact(error.message)); cleanupFailed = true; process.exitCode = 1 }
  }
  if (!cleanupFailed) passes(`Cleanup verified ${issued.length} test codes consumed and ${cleanupNames.size} keys revoked`)
  await context.close()
  await browser.close()
  await writeFile(new URL('./ad30-walkthrough.log', import.meta.url), [new Date().toISOString(), ...log, ''].join('\n'))
}
