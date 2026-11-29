import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// Usage: node e2e/web/ad42-prod-publish.mjs <draft-url> <draft-slug>  (AGENTDRAFT_CLI overrides the CLI path)
const [url, slug] = process.argv.slice(2)
const output = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const browser = await chromium.launch({ channel: 'chrome' })
const log = []
const record = message => { log.push(message); console.log(message) }
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(url, { waitUntil: 'networkidle' })
  const frame = page.frames().find(f => f !== page.mainFrame()) ?? page.mainFrame()
  await frame.getByRole('heading', { name: 'The connection works.' }).waitFor()
  record('Draft page renders on prod')
  const note = 'ad42 viewer note ' + Date.now()
  await frame.getByRole('textbox', { name: 'Note' }).fill(note)
  await frame.getByRole('button', { name: 'Send' }).click()
  await frame.getByText('Saved. Your agent can read it now.').waitFor()
  await frame.getByRole('list', { name: 'Notes' }).getByText(note).waitFor()
  record('Viewer note saved and listed back on the page')
  await page.screenshot({ path: output + 'ad42-prod-draft.png' })
  const cli = process.env.AGENTDRAFT_CLI ?? process.env.HOME + '/.claude/skills/agentdraft/agentdraft.mjs'
  const data = execFileSync(cli, ['data', slug, 'notes', '--json'], { encoding: 'utf8' })
  assert.ok(data.includes(note), 'agent can read the viewer note')
  record('agentdraft data returns the viewer note')
} catch (error) {
  record(error.stack)
  process.exitCode = 1
} finally {
  await browser.close()
  await writeFile(output + 'ad42-prod-publish.log', [new Date().toISOString(), ...log, ''].join('\n'))
}
