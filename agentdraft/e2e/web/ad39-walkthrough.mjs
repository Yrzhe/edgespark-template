import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const output = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const origin = process.env.AGENTDRAFT_ORIGIN ?? 'http://localhost:7775'
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: 'chrome' })
const log = []
const record = message => { log.push(message); console.log(message) }

try {
  for (const width of [1440, 390, 430, 360]) {
    const phone = width <= 640
    const context = await browser.newContext({
      viewport: { width, height: phone ? 900 : 1160 }, isMobile: phone, hasTouch: phone,
      reducedMotion: 'reduce',
    })
    const page = await context.newPage()
    await page.goto(origin, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    const privacy = page.getByRole('region', { name: 'Private until you send it.' })
    const row = privacy.getByRole('list', { name: 'Privacy features' })
    const cards = row.getByRole('listitem')
    assert.equal(await cards.count(), 6)
    assert.equal(await cards.getByRole('heading').count(), 6)
    assert.equal(await row.locator('.privacy-demo[aria-hidden=true]').count(), 6)
    assert.equal(await row.getByRole('button').count(), 0)
    assert.equal(await privacy.evaluate(() => document.documentElement.scrollWidth), width)

    const art = await privacy.locator('.privacy-lock-art').evaluate(element => {
      const art = element.getBoundingClientRect()
      const column = element.closest('.site-privacy').getBoundingClientRect().width
      const painting = getComputedStyle(element, '::before')
      const haze = getComputedStyle(element, '::after')
      return {
        width: art.width, height: art.height, column, cover: painting.backgroundSize,
        paintedWidth: parseFloat(painting.width) + parseFloat(painting.left),
        paintedHeight: parseFloat(painting.height) + parseFloat(painting.top),
        hazeWidth: parseFloat(haze.width), hazeHeight: parseFloat(haze.height),
      }
    })
    assert.equal(art.width, phone ? art.column : 608)
    assert.equal(art.height, phone ? 224 : 300)
    assert.equal(art.cover, 'cover')
    assert.ok(art.paintedWidth >= art.width && art.paintedHeight >= art.height)
    assert.deepEqual([art.hazeWidth, art.hazeHeight], [art.width, art.height])

    const layout = await row.evaluate(element => {
      const rules = getComputedStyle(element)
      const cards = [...element.children].map(card => card.getBoundingClientRect())
      const demos = [...element.querySelectorAll('.privacy-demo')]
      const clippedLabels = [...element.querySelectorAll('.privacy-demo-row')].filter(row => {
        const outer = row.getBoundingClientRect()
        return [...row.children].some(child => child.getBoundingClientRect().right > outer.right + 0.5)
      })
      return {
        firstWidth: cards[0].width, firstHeight: cards[0].height, secondLeft: cards[1].left,
        rowRight: element.getBoundingClientRect().right, tileRows: new Set(cards.map(card => card.top)).size,
        demoHeights: [...new Set(demos.map(demo => demo.getBoundingClientRect().height))],
        clippedLabels: clippedLabels.length, gap: rules.columnGap, snap: rules.scrollSnapType, scrollbar: rules.scrollbarWidth,
      }
    })
    assert.equal(layout.firstWidth, phone ? 304 : 360)
    assert.ok(layout.firstHeight >= (phone ? 247 : 261))
    assert.equal(layout.tileRows, phone ? 1 : 2)
    assert.equal(layout.gap, phone ? '12px' : '20px')
    assert.deepEqual(layout.demoHeights, [phone ? 136 : 150])
    assert.equal(layout.clippedLabels, 0)

    if (phone) {
      assert.equal(layout.rowRight, width)
      assert.ok(layout.secondLeft < width, 'The next tile peeks in')
      assert.equal(layout.snap, 'x mandatory')
      assert.equal(layout.scrollbar, 'none')
      assert.equal(await row.locator('.privacy-unlock-suffix').isVisible(), false)
      assert.equal(await row.locator('.privacy-demo-branch small').isVisible(), false)
      await row.focus()
      assert.ok(await row.evaluate(element => element.matches(':focus-visible') && getComputedStyle(element).outlineStyle === 'solid'))
      await row.press('ArrowRight')
      await page.waitForFunction(() => document.querySelector('.privacy-tiles').scrollLeft === 316)
      await row.evaluate(element => { element.blur(); element.scrollLeft = 0 })
      record(`${width}px: keyboard scroll snaps to the second tile and the row has a visible focus ring`)
      if (width === 390) {
        await row.scrollIntoViewIfNeeded()
        const box = await row.boundingBox()
        const cdp = await context.newCDPSession(page)
        await cdp.send('Input.synthesizeScrollGesture', {
          x: width - 38, y: Math.round(box.y + 75), xDistance: -280, yDistance: 0,
          speed: 700, gestureSourceType: 'touch',
        })
        await page.waitForFunction(() => document.querySelector('.privacy-tiles').scrollLeft === 316)
        await row.evaluate(element => { element.scrollLeft = 0 })
        record('390px: Chromium touch swipe snaps to the second tile')
      }
    }

    const height = await privacy.evaluate(element => {
      const rect = element.getBoundingClientRect()
      const row = element.querySelector('.privacy-tiles')
      const frame = row.getBoundingClientRect()
      const visibleTiles = [...row.children].map(tile => tile.getBoundingClientRect())
        .filter(tile => tile.left < frame.right && tile.right > frame.left)
      window.scrollTo(0, window.scrollY + rect.top)
      return window.innerWidth <= 640
        ? Math.ceil(Math.max(...visibleTiles.map(tile => tile.bottom)) - rect.top + 56)
        : Math.ceil(rect.height + 120)
    })
    const path = output + `ad39-private-${width}.png`
    await page.screenshot({ path, clip: { x: 0, y: 0, width, height }, animations: 'disabled' })
    record(`${width}px: ${art.width}×${art.height} art in a ${art.column}px column, ${width}px document scroll width, ${layout.firstWidth}px tiles`)

    if (width === 1440 || width === 390) {
      const comp = fileURLToPath(new URL(`../../../../docs/design/agentdraft/comps/website-private-${phone ? 'mobile' : 'desktop'}.png`, import.meta.url))
      const profile = process.env.SRGB_PROFILE ?? '/System/Library/ColorSync/Profiles/sRGB Profile.icc'
      execFileSync('magick', ['(', comp, '-profile', profile, '-resize', `${width}x`, ')', path,
        '-background', '#fbfaf4', '-gravity', 'north', '+append', output + `ad39-private-${width}-comparison.png`])
    }
    await context.close()
  }
} catch (error) {
  record(error.stack)
  process.exitCode = 1
} finally {
  await browser.close()
  await writeFile(output + 'ad39-walkthrough.log', [new Date().toISOString(), ...log, ''].join('\n'))
}
