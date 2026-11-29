// Checks the AgentDraft brand assets on a deployment: icon, touch icon, share image and their meta tags.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { writeFile } from 'node:fs/promises'
const output = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const origin = process.env.AGENTDRAFT_ORIGIN ?? 'http://localhost:7775'
const log = []
const record = message => { log.push(message); console.log(message) }
const fail = message => { record('FAIL ' + message); process.exitCode = 1 }
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 200 } })
  await page.goto(origin + '/', { waitUntil: 'networkidle' })
  const meta = await page.evaluate(() => Object.fromEntries([
    ['og:image', document.querySelector('meta[property="og:image"]')?.content],
    ['twitter:card', document.querySelector('meta[name="twitter:card"]')?.content],
    ['icon', document.querySelector('link[rel="icon"]')?.getAttribute('href')],
    ['apple-touch-icon', document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')],
  ]))
  record('meta ' + JSON.stringify(meta))
  if (meta['twitter:card'] !== 'summary_large_image') fail('twitter:card is not summary_large_image')
  for (const [name, path, type] of [['og:image', meta['og:image'], 'image/png'], ['icon', meta.icon, 'image/svg+xml'], ['apple-touch-icon', meta['apple-touch-icon'], 'image/png']]) {
    const response = await page.request.get(new URL(path, origin).href)
    const contentType = response.headers()['content-type'] ?? ''
    record(`${name} ${path}: ${response.status()} ${contentType}`)
    if (response.status() !== 200 || !contentType.startsWith(type)) fail(`${name} did not serve ${type}`)
  }
  const mark = await page.evaluate(() => { const img = document.querySelector('.wordmark img'); return img ? { complete: img.complete, width: img.naturalWidth } : null })
  record('wordmark mark ' + JSON.stringify(mark))
  if (!mark?.complete || !mark.width) fail('wordmark mark did not load')
  await page.screenshot({ path: output + 'ad40-brand-header.png', clip: { x: 0, y: 0, width: 420, height: 72 } })
  const og = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  await og.goto(new URL(meta['og:image'], origin).href)
  await og.screenshot({ path: output + 'ad40-og.png' })
} finally {
  await browser.close()
  await writeFile(output + 'ad40-brand.log', [new Date().toISOString(), 'origin ' + origin, ...log, ''].join('\n'))
}
