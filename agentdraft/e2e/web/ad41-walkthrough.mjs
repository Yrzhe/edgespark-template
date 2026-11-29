import assert from 'node:assert/strict'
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
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

async function verifyLoop(page, context, row) {
  const offset = () => row.evaluate(element => element.scrollLeft)
  const position = left => row.evaluate((element, left) => { element.scrollLeft = left }, left)
  const initial = await offset()
  await wait(350)
  assert.equal(await offset(), initial, 'The row is stationary before it enters the viewport')
  await row.scrollIntoViewIfNeeded()
  await page.waitForFunction(start => document.querySelector('.privacy-tiles').scrollLeft > start, initial)
  const start = await offset()
  const startTime = performance.now()
  await wait(2000)
  const rate = (await offset() - start) / ((performance.now() - startTime) / 1000)
  assert.ok(rate >= 30 && rate <= 42, `Expected about 36 px/s, measured ${rate.toFixed(1)} px/s`)
  record(`390px: autoplay advanced at ${rate.toFixed(1)} px/s over two seconds`)

  const { cycle, left, right } = await row.evaluate(element => {
    const cycle = element.querySelector('[data-repeat]').getBoundingClientRect().left - element.firstElementChild.getBoundingClientRect().left
    const left = Math.floor((element.scrollWidth - element.clientWidth - cycle) / 2)
    return { cycle, left, right: left + cycle }
  })
  await position(right - 12)
  const seam = await row.evaluate((element, cycle) => new Promise((resolve, reject) => {
    let previous = element.scrollLeft
    const started = performance.now()
    function sample() {
      const current = element.scrollLeft
      if (previous - current > cycle / 2) resolve(current + cycle - previous)
      else if (performance.now() - started > 1500) reject(new Error('Autoplay did not wrap'))
      else {
        previous = current
        requestAnimationFrame(sample)
      }
    }
    requestAnimationFrame(sample)
  }), cycle)
  assert.ok(seam >= 0 && seam <= 2, `Unexpected visible displacement at the seam: ${seam}px`)
  record(`390px: autoplay recycled the ${cycle}px tile set with ${seam}px of forward travel across the seam`)

  const { y } = await row.boundingBox()
  const cdp = await context.newCDPSession(page)
  const touchY = Math.round(y + 65)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: touchY }] })
  const held = await offset()
  await wait(2150)
  assert.equal(await offset(), held, 'Autoplay stays stopped while a finger is held down')
  const releaseTime = performance.now()
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await wait(1600)
  assert.equal(await offset(), held, 'Autoplay waits after release')
  await page.waitForFunction(held => document.querySelector('.privacy-tiles').scrollLeft > held, held, { timeout: 1600 })
  const resumed = Math.round(performance.now() - releaseTime)
  assert.ok(resumed >= 1800 && resumed <= 2800, `Unexpected resume delay: ${resumed}ms`)
  record(`390px: a held touch froze autoplay for 2.15s and playback resumed ${resumed}ms after release`)

  await page.mouse.move(100, touchY)
  await page.mouse.down()
  const pressed = await offset()
  await wait(350)
  assert.equal(await offset(), pressed, 'Holding a mouse pointer stops autoplay too')
  await page.mouse.up()
  record('390px: a held mouse pointer also froze autoplay')

  await position(left + 55)
  await cdp.send('Input.synthesizeScrollGesture', {
    x: 80, y: touchY, xDistance: 210, yDistance: 0, speed: 420, gestureSourceType: 'touch',
  })
  assert.ok(await offset() > left + cycle / 2, 'A backward swipe wraps onto the repeated tiles')
  await position(right - 55)
  await cdp.send('Input.synthesizeScrollGesture', {
    x: 310, y: touchY, xDistance: -210, yDistance: 0, speed: 420, gestureSourceType: 'touch',
  })
  assert.ok(await offset() < left + cycle / 2, 'A forward swipe wraps onto the original tiles')
  record('390px: native touch swipes wrapped in both directions')

  await page.evaluate(() => window.scrollTo(0, 0))
  await wait(2250)
  const offscreen = await offset()
  await wait(350)
  assert.equal(await offset(), offscreen, 'Autoplay remains stopped after leaving the viewport')
  await row.scrollIntoViewIfNeeded()
  await page.waitForFunction(start => document.querySelector('.privacy-tiles').scrollLeft > start, offscreen)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const hidden = await offset()
  await wait(350)
  assert.equal(await offset(), hidden, 'Autoplay stops on the hidden-tab signal')
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(start => document.querySelector('.privacy-tiles').scrollLeft > start, hidden)
  record('390px: autoplay suspends off-screen and on the simulated hidden-tab signal, then resumes when visible')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() => document.querySelector('.privacy-tiles').childElementCount === 6)
  assert.equal(await row.evaluate(element => getComputedStyle(element).scrollSnapType), 'x mandatory')
  const reduced = await offset()
  await wait(500)
  assert.equal(await offset(), reduced)
  assert.equal(await row.locator('[data-repeat]').count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  record('390px: reduced motion has six tiles, native swipe snapping, and no autoplay')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await row.locator('[data-repeat]').first().waitFor({ state: 'attached' })
}

try {
  for (const width of [1440, 1024, 430, 390, 360]) {
    const phone = width <= 640
    const context = await browser.newContext({
      viewport: { width, height: phone ? 900 : 1180 }, isMobile: phone, hasTouch: phone,
      reducedMotion: 'no-preference',
    })
    const page = await context.newPage()
    await page.goto(origin, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    const privacy = page.getByRole('region', { name: 'Private until you send it.' })
    const row = privacy.getByRole('list', { name: 'Privacy features' })
    if (phone) await row.locator('[data-repeat]').first().waitFor({ state: 'attached' })
    assert.equal(await row.locator('.privacy-tile').count(), phone ? 12 : 6)
    assert.equal(await row.locator('[data-repeat][aria-hidden=true][inert]').count(), phone ? 6 : 0)
    assert.equal(await row.getByRole('listitem').count(), 6)
    assert.equal(await row.getByRole('button').count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)

    const layout = await row.evaluate(element => {
      const geometry = Array.from(element.children, card => {
        const outer = card.getBoundingClientRect()
        const copy = card.querySelector('.privacy-tile-copy').getBoundingClientRect()
        return { height: outer.height, divider: copy.top - outer.top, copyBottom: copy.bottom - outer.bottom }
      })
      return {
        heights: [...new Set(geometry.map(tile => tile.height))],
        dividers: [...new Set(geometry.map(tile => tile.divider))],
        copyBottoms: [...new Set(geometry.map(tile => tile.copyBottom))],
        snap: getComputedStyle(element).scrollSnapType,
      }
    })
    assert.equal(layout.heights.length, 1, 'Every tile has the same height')
    assert.deepEqual(layout.dividers, [phone ? 136 : 150], 'Dividers align relative to the top of each tile')
    assert.deepEqual(layout.copyBottoms, [0], 'The copy block fills every tile')
    assert.equal(layout.snap, 'none')
    record(`${width}px: ${layout.heights[0]}px tiles and ${layout.dividers[0]}px divider offsets, document scroll width ${width}px`)

    if (width === 390) await verifyLoop(page, context, row)
    if (width === 1440 || width === 390) {
      const height = await privacy.evaluate(element => {
        const bounds = element.getBoundingClientRect()
        window.scrollTo(0, window.scrollY + bounds.top)
        return Math.ceil(bounds.height + (window.innerWidth <= 640 ? 56 : 120))
      })
      await page.screenshot({ path: output + `ad41-private-${width}.png`, clip: { x: 0, y: 0, width, height } })
    }
    await context.close()
  }
} catch (error) {
  record(error.stack)
  process.exitCode = 1
} finally {
  await browser.close()
  await writeFile(output + 'ad41-walkthrough.log', [new Date().toISOString(), ...log, ''].join('\n'))
}
