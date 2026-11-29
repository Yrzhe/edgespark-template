import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { base } from '../s1.mjs'
import { readFixture } from './walkthrough-fixtures.mjs'

assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Use local dev for the intercepted states')
const credentials = await readFixture()
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const browser = await require('playwright-core').chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const log = []
const passed = value => { log.push(value); console.log(value) }
const setupUrl = base + '/api/public/setup'
const sessionUrl = base + '/api/me'
const errors = []
page.on('pageerror', error => errors.push(error.message))

async function capture(name, label) {
  await page.evaluate(() => document.fonts.ready)
  if (label) await page.evaluate(label => {
    const marker = document.createElement('span')
    marker.dataset.setupEvidence = 'true'
    marker.textContent = label
    marker.style.cssText = 'position:fixed;bottom:20px;right:20px;padding:8px 12px;border-radius:8px;background:#1e2620;color:white'
    document.body.append(marker)
  }, label)
  try {
    await page.screenshot({ path: fileURLToPath(new URL(`./ad33-${name}.png`, import.meta.url)), animations: 'disabled' })
  } finally {
    if (label) await page.evaluate(() => document.querySelector('[data-setup-evidence]')?.remove())
  }
}

try {
  const [live] = await Promise.all([page.waitForResponse(setupUrl), page.goto(base + '/app')])
  assert.equal(live.status(), 200)
  assert.equal((await live.json()).owner_exists, true)
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Create account' }).count(), 0)
  await capture('sign-in')
  passed('Live setup read returned owner_exists=true and D10 showed sign-in only.')

  await page.route(setupUrl, route => route.fulfill({ json: { owner_exists: false } }))
  await page.goto(base + '/app')
  await page.getByRole('heading', { name: 'Create the owner account', exact: true }).waitFor()
  await page.getByText('Use the email set as OWNER_EMAIL. Sign-up closes after this.', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Password', { exact: true }).getAttribute('minlength'), '8')
  await page.getByLabel('Confirm password', { exact: true }).waitFor()
  await capture('create-owner', 'Visual state only · owner_exists=false intercepted')

  let signUpCalls = 0
  const countSignUp = request => { if (request.url().includes('/sign-up/email')) signUpCalls += 1 }
  page.on('request', countSignUp)
  await page.getByLabel('Email', { exact: true }).fill('validation@example.test')
  await page.getByLabel('Password', { exact: true }).fill('validation-password')
  await page.getByLabel('Confirm password', { exact: true }).fill('different-password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('alert').getByText('Passwords must match.', { exact: true }).waitFor()
  assert.equal(signUpCalls, 0)
  page.off('request', countSignUp)
  await page.unroute(setupUrl)
  passed('Intercepted owner_exists=false showed the labelled create form. A mismatched confirmation did not call sign-up.')

  await page.goto(base + '/app')
  await page.getByLabel('Email', { exact: true }).fill(credentials.email)
  await page.getByLabel('Password', { exact: true }).fill(credentials.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.locator('.ad-sidebar .ad-user').waitFor()
  passed('Existing owner signed in through the EdgeSpark SDK.')

  await page.route(sessionUrl, route => route.fulfill({ status: 403, json: { error: { code: 'owner_required', message: 'Owner access required.' } } }))
  await page.goto(base + '/app')
  await page.getByText('This account is not the owner of this AgentDraft', { exact: true }).waitFor()
  assert.equal(await page.locator('.ad-sidebar').count(), 0)
  await capture('non-owner', 'Visual state only · /api/me 403 intercepted')
  await page.unroute(sessionUrl)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  assert.equal(await page.evaluate(async () => (await fetch('/api/me')).status), 401)
  passed('Intercepted /api/me 403 showed the non-owner state. Sign out cleared the real browser session.')
  assert.deepEqual(errors, [])
} catch (error) {
  const message = Object.values(credentials).reduce((text, secret) => typeof secret === 'string' && secret ? text.replaceAll(secret, '[redacted]') : text, String(error.stack))
  passed(message)
  process.exitCode = 1
} finally {
  await browser.close()
  await writeFile(new URL('./ad33-walkthrough.log', import.meta.url), [new Date().toISOString(), ...log, ''].join('\n'))
}
