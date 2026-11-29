import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const origin = process.env.AGENTDRAFT_ORIGIN ?? process.env.AGENTDRAFT_BASE_URL ?? 'http://localhost:7775'
const repository = 'https://github.com/Yrzhe/edgespark-template/tree/main/agentdraft'
const log = []
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: 'chrome' }
)

const check = (line) => {
  log.push(line)
  console.log(line)
}

async function documentLink(page, link, destination) {
  assert.equal(await link.getAttribute('href'), destination)
  if (destination === '/llms.txt') {
    const response = await Promise.all([page.waitForNavigation(), link.click()]).then(([res]) => res)
    assert.equal(new URL(page.url()).pathname, destination)
    const type = response.headers()['content-type']
    check(`GET /llms.txt: ${response.status()} ${type}${type?.includes('text/plain') ? '' : ' (agent docs pending)'}`)
    await page.goBack()
    return
  }
  // Capture the outgoing navigation without relying on the external service.
  await page.route(destination.split('#')[0], route => route.fulfill({ body: 'Navigation captured' }), { times: 1 })
  await Promise.all([page.waitForURL(destination), link.click()])
  check(`Outgoing link opens ${destination}`)
  await page.goBack()
}

async function repositoryTab(page, link) {
  assert.equal(await link.getAttribute('href'), repository)
  assert.equal(await link.getAttribute('target'), '_blank')
  assert.deepEqual((await link.getAttribute('rel')).split(/\s+/).sort(), ['noopener', 'noreferrer'])
  await page.context().route(repository, route => route.fulfill({ body: 'Navigation captured' }), { times: 1 })
  const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()])
  await tab.waitForURL(repository)
  assert.equal(await tab.evaluate(() => window.opener), null)
  await tab.close()
}

async function verifyHero(page, width) {
  const marquee = page.locator('.site-hero-agents')
  const track = marquee.locator('.site-agent-track')
  const list = page.getByRole('list', { name: 'Supported agents' })
  assert.equal(await list.count(), 1)
  assert.equal(await marquee.getByRole('list').count(), 1)
  assert.equal(await marquee.getByRole('button').count(), 0)
  const names = await list.getByRole('listitem').allTextContents()
  for (const name of ['Claude Code', 'Codex', 'Antigravity', 'Cursor']) assert.ok(names.includes(name))
  assert.deepEqual(names.filter(name => name.startsWith('TRAE')), ['TRAE'])
  assert.deepEqual(await marquee.locator('ul[aria-hidden=true] li').allTextContents(), names)
  assert.ok(await list.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)))

  const bounds = await marquee.boundingBox()
  assert.ok(Math.abs(bounds.x + bounds.width / 2 - width / 2) < 1, 'The marquee is centered in the viewport')
  const { rate, seam, cycleWidth } = await track.evaluate(element => {
    const [first, repeat] = element.children
    const cycleWidth = first.getBoundingClientRect().width
    const animation = element.getAnimations()[0]
    const duration = animation.effect.getTiming().duration
    const time = animation.currentTime
    animation.currentTime = duration - 1
    const before = repeat.getBoundingClientRect().left
    animation.currentTime = duration + 1
    const after = first.getBoundingClientRect().left
    animation.currentTime = time
    return { rate: cycleWidth * 1000 / duration, seam: Math.abs(before - after), cycleWidth }
  })
  assert.ok(rate >= 30 && rate <= 40, `Expected 30–40 px/s, measured ${rate}`)
  assert.ok(seam < 0.1 && cycleWidth >= bounds.width, `Expected a continuous marquee, measured seam ${seam}px`)
  assert.equal(await track.evaluate(element => getComputedStyle(element).animationIterationCount), 'infinite')
  assert.equal(await track.evaluate(element => getComputedStyle(element).animationTimingFunction), 'linear')
  assert.notEqual(await marquee.evaluate(element => getComputedStyle(element).maskImage), 'none')

  if (width === 1440) {
    const playState = () => track.evaluate(element => getComputedStyle(element).animationPlayState)
    assert.equal(await playState(), 'running')
    await marquee.hover()
    assert.equal(await playState(), 'paused')
    await page.mouse.move(0, 0)
    assert.equal(await playState(), 'running')
    check('1440px: the marquee autoplays, pauses on hover, and resumes when the pointer leaves')
  } else {
    const bounds = await page.locator('.site-hero-actions a').evaluateAll(links => links.map(link => {
      const { top, left, right, width, height } = link.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(link)
      const label = range.getBoundingClientRect()
      return { top, left, right, width, height, labelFits: label.left >= left + 8 && label.right <= right - 8 }
    }))
    const [deploy, docs] = bounds
    assert.equal(bounds.length, 2)
    assert.equal(deploy.top, docs.top)
    assert.equal(deploy.width, docs.width)
    assert.equal(deploy.left, 16)
    assert.equal(docs.right, width - 16)
    assert.ok(bounds.every(button => button.height >= 44 && button.labelFits))
    check(`${width}px: both hero links fit side by side with equal width, 16px gutters and at least 44px height`)
  }

  if (width !== 360) await page.screenshot({ path: here + `ad38-hero-${width}.png`, animations: 'disabled' })
  check(`${width}px: centered marquee, ${Math.round(rate)} px/s, ${seam.toFixed(3)}px loop seam, and no horizontal overflow`)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await track.evaluate(element => getComputedStyle(element).animationName), 'none')
  assert.equal(await marquee.locator('ul[aria-hidden=true]').isVisible(), false)
  assert.equal(await list.evaluate(element => getComputedStyle(element).flexWrap), 'wrap')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  if (width === 360) {
    const rows = await list.locator('li').evaluateAll(items => new Set(items.map(item => item.getBoundingClientRect().top)).size)
    assert.ok(rows > 1, 'Chips wrap onto multiple static rows at 360px')
  }
  check(`${width}px: reduced motion displays the static, wrapping logo list with no overflow`)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}

try {
  for (const width of [1440, 390, 360]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 1440 ? 900 : width === 390 ? 844 : 800 },
      reducedMotion: 'no-preference',
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(origin, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.title(), 'AgentDraft')
    assert.equal(await page.locator('a[href^="/app"], a:has-text("Sign in")').count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await verifyHero(page, width)
    if (width === 360) {
      assert.deepEqual(errors, [])
      await context.close()
      continue
    }
    const screenshot = here + `w1-${width}.png`
    await page.screenshot({ path: screenshot, fullPage: true })
    const ref = fileURLToPath(new URL(
      `../../../../docs/design/agentdraft/comps/website-${width === 390 ? 'mobile' : 'desktop'}.png`,
      import.meta.url,
    ))
    // Mobile Paper artboard begins with a 62 px iOS system bar outside the web viewport.
    const profile = process.env.SRGB_PROFILE ?? '/System/Library/ColorSync/Profiles/sRGB Profile.icc'
    const mobileCrop = width === 390 ? ['-resize', '390x', '-chop', '0x62'] : []
    const reference = ['(', ref, '-profile', profile, ...mobileCrop, ')']
    execFileSync('magick', [...reference, screenshot, '-background', '#fbfaf4', '-gravity', 'north', '+append', here + `w1-${width}-comparison.png`])
    check(`${width}px: branding, no dashboard link, no horizontal overflow, screenshots saved`)

    const siteHeader = page.getByRole('banner')
    const main = page.getByRole('main')
    async function jump(link, fragment) {
      await link.click()
      await page.waitForURL(new RegExp(fragment + '$'))
      assert.ok(await page.locator(fragment).isVisible())
      check(`${width}px: ${fragment} reached`)
    }

    if (width === 390) {
      const menu = siteHeader.getByRole('button', { name: 'Open navigation' })
      await menu.click()
      assert.equal(await siteHeader.getByRole('button', { name: 'Close navigation' }).getAttribute('aria-expanded'), 'true')
      await page.keyboard.press('Escape')
      assert.equal(await menu.getAttribute('aria-expanded'), 'false')
      assert.ok(await menu.evaluate(node => node === document.activeElement))
      await menu.click()
      await siteHeader.getByRole('button', { name: 'Close navigation' }).click()
      assert.equal(await menu.getAttribute('aria-expanded'), 'false')
      for (const [name, fragment] of [['How it works', '#how-it-works'], ['Live drafts', '#live-drafts'], ['Self-host', '#self-host']]) {
        await menu.click()
        await jump(siteHeader.getByRole('link', { name, exact: true }), fragment)
        assert.equal(await menu.getAttribute('aria-expanded'), 'false')
      }
      await menu.click()
      check('390px: menu opens, closes, restores focus on Escape, and closes on navigation')
    } else {
      await jump(siteHeader.getByRole('link', { name: 'How it works' }), '#how-it-works')
      await jump(siteHeader.getByRole('link', { name: 'Live drafts' }), '#live-drafts')
      await jump(siteHeader.getByRole('link', { name: 'Self-host' }), '#self-host')
      await repositoryTab(page, siteHeader.getByRole('link', { name: 'Deploy your own' }))
      check('1440px: header Deploy your own opens the repository in a new tab')
      const live = page.locator('#live-drafts')
      for (const title of ['Viewers answer on the page', 'The agent reads it back and acts', 'The agent builds the interaction']) {
        const button = live.getByRole('button', { name: title })
        await button.click()
        assert.equal(await button.getAttribute('aria-expanded'), 'true')
        assert.equal(await live.locator('button[aria-expanded=true]').count(), 1)
      }
      const tabs = page.getByRole('tablist', { name: 'Agent examples' })
      for (const [label, code] of [['CLI', 'agentdraft publish'], ['llms.txt', 'GET /llms.txt'], ['HTTP', 'curl -X POST']]) {
        await tabs.getByRole('tab', { name: label }).click()
        assert.ok((await page.getByRole('tabpanel').innerText()).includes(code))
      }
      await tabs.getByRole('tab', { name: 'HTTP' }).press('ArrowRight')
      assert.equal(await tabs.getByRole('tab', { name: 'CLI' }).getAttribute('aria-selected'), 'true')
      check('1440px: all three Live drafts examples and all three docs tabs respond, including tab keyboard navigation')
    }
    await documentLink(page, siteHeader.getByRole('link', { name: 'Agent docs' }), '/llms.txt')
    await jump(siteHeader.getByRole('link', { name: 'AgentDraft home' }), '#top')
    await repositoryTab(page, main.getByRole('link', { name: 'Deploy your own' }))
    check(`${width}px: hero Deploy your own opens the repository in a new tab`)
    const button = main.getByRole('button', { name: 'Deploy your own' })
    await button.click()
    await page.getByRole('status').getByText('Deploy command copied.').waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'edgespark init my-agentdraft --agent claude --template github:Yrzhe/edgespark-template/agentdraft')
    check(`${width}px: self-host CTA copies the canonical install command`)
    await documentLink(page, main.getByRole('link', { name: width === 1440 ? 'Read the agent docs' : 'Agent docs', exact: true }), '/llms.txt')
    if (width === 1440) await documentLink(page, page.locator('#agent-docs').getByRole('link', { name: '/llms.txt' }), '/llms.txt')
    const footer = page.getByRole('contentinfo')
    await documentLink(page, footer.getByRole('link', { name: 'GitHub' }), repository)
    await documentLink(page, footer.getByRole('link', { name: 'Self-host guide' }), repository + '#readme')
    await documentLink(page, footer.getByRole('link', { name: 'Agent docs' }), '/llms.txt')
    await documentLink(page, footer.getByRole('link', { name: 'llms.txt', exact: true }), '/llms.txt')
    await documentLink(page, footer.getByRole('link', { name: /Painting:/ }), 'https://www.metmuseum.org/art/collection/search/437515')
    assert.deepEqual(errors, [])
    await context.close()
  }
} catch (error) {
  check(error.stack)
  process.exitCode = 1
} finally {
  await browser.close()
  await writeFile(here + 'w1-walkthrough.log', [new Date().toISOString(), ...log, ''].join('\n'))
}
