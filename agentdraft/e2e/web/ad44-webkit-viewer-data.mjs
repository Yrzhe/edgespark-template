import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// Usage: node e2e/web/ad44-webkit-viewer-data.mjs [draft-slug]
// Publishes e2e/web/ad44-fixture with the installed AgentDraft CLI (to its configured site),
// republishing at [draft-slug] when given, then submits and reads viewer data from an
// iPhone WebKit session and from Chrome. AGENTDRAFT_CLI overrides the CLI path.
const output = fileURLToPath(new URL('.', import.meta.url))
const fixture = fileURLToPath(new URL('./ad44-fixture', import.meta.url))
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { webkit, chromium, devices } = require('playwright-core')
const cli = process.env.AGENTDRAFT_CLI ?? process.env.HOME + '/.claude/skills/agentdraft/agentdraft.mjs'
const log = []
const record = message => { log.push(message); console.log(message) }

function publish(slug) {
  const args = ['publish', fixture, ...(slug ? ['--draft', slug] : ['--title', 'ad44 viewer data check'])]
  const printed = execFileSync(cli, args, { encoding: 'utf8' })
  const url = printed.match(/https?:\/\/\S+\/api\/public\/d\/([A-Za-z0-9]+)\//)
  assert.ok(url, 'publish prints the draft URL')
  return { url: url[0], slug: url[1] }
}

async function submit(launcher, contextOptions, label, draft) {
  const browser = await launcher.launch(launcher === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await (await browser.newContext(contextOptions)).newPage()
    const blocked = []
    page.on('requestfailed', request => {
      if (request.url().includes('/_data/')) blocked.push(request.method() + ' ' + request.failure()?.errorText)
    })
    const posted = page.waitForResponse(response =>
      response.url().includes('/_data/answers') && response.request().method() === 'POST')
    await page.goto(draft.url, { waitUntil: 'load' })
    await page.getByRole('heading', { name: 'Viewer data check' }).waitFor()
    const answer = 'ad44 ' + label + ' ' + Date.now()
    await page.getByRole('textbox', { name: 'Answer' }).fill(answer)
    await page.getByRole('button', { name: 'Send' }).click()
    const response = await posted.catch(() => null)
    await page.getByRole('status').filter({ hasText: /Saved|Failed/ }).waitFor()
    await page.screenshot({ path: output + 'ad44-' + label + '.png' })
    assert.deepEqual(blocked, [], label + ': no viewer-data request is blocked')
    assert.equal(response?.status(), 201, label + ': the POST returns 201')
    assert.equal(await page.getByRole('status').textContent(), 'Saved.', label + ': the page reports the save')
    await page.getByRole('list', { name: 'Answers' }).getByText(answer).waitFor()
    record(label + ': saved (201) and listed back on the page')
    const data = execFileSync(cli, ['data', draft.slug, 'answers', '--json'], { encoding: 'utf8' })
    assert.ok(data.includes(answer), label + ': agent reads the answer')
    record(label + ': agentdraft data returns the answer')
  } finally {
    await browser.close()
  }
}

try {
  const draft = publish(process.argv[2])
  record('Published fixture at ' + draft.url)
  await submit(webkit, { ...devices['iPhone 15 Pro'] }, 'webkit-iphone', draft)
  await submit(chromium, { viewport: { width: 1280, height: 900 } }, 'chrome', draft)
} catch (error) {
  record(error.stack)
  process.exitCode = 1
} finally {
  await writeFile(output + 'ad44-webkit-viewer-data.log', [new Date().toISOString(), ...log, ''].join('\n'))
}
