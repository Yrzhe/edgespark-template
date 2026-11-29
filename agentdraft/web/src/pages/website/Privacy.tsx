import { Archive, ArrowUpRight, Check, CornerDownRight, EyeOff, Folder, Link, Lock, RotateCcw, Search, Timer, Undo2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import './privacy.css'

function LockArt() {
  return (
    <div className="privacy-lock-art" role="img" aria-label="Illustration of a password-protected draft and its unlock link">
      <div className="privacy-lock-card">
        <div className="privacy-lock-draft">
          <span className="privacy-lock-icon"><Lock size={15} /></span>
          <div><strong>Q3 onboarding report</strong><code>/d/7Kq2xR9vLmN4…</code></div>
        </div>
        <div className="privacy-lock-password"><span>••••••••</span><span>Open</span></div>
      </div>
      <div className="privacy-lock-link"><span><Link size={12} /></span>Or send the unlock link</div>
    </div>
  )
}

const tiles = [
  {
    id: 'passwords', title: 'Passwords where you want them',
    description: "A draft follows its project's lock unless you give it its own.",
    demo: <>
      <div className="privacy-demo-row">
        <span className="privacy-folder"><Folder size={13} /></span>
        <strong>Growth experiments</strong>
        <span className="privacy-password-badge"><Lock size={11} />Password</span>
      </div>
      <div className="privacy-demo-branch">
        <CornerDownRight size={13} /><span>Q3 onboarding report</span><small>follows project</small>
      </div>
    </>,
  },
  {
    id: 'unlock', title: 'One-tap unlock link',
    description: 'Send the link, not the password. Reset it and every old one stops working.',
    demo: <>
      <div className="privacy-unlock-pill">
        <Link size={15} />
        <code>…/d/7Kq2x#unlock<span className="privacy-unlock-suffix">=Gm4…</span></code>
        <span className="privacy-copied"><Check size={11} />Copied</span>
      </div>
      <div className="privacy-demo-note privacy-reset-note"><RotateCcw size={13} />Reset link · old ones stop working</div>
    </>,
  },
  {
    id: 'unlisted', title: 'Unlisted, unindexed',
    description: 'No directory, no search engines, no referrer sent when a viewer clicks out.',
    demo: <>
      <div className="privacy-header-chip"><EyeOff size={13} /><code>X-Robots-Tag: noindex</code></div>
      <div className="privacy-header-chip"><ArrowUpRight size={13} /><code>Referrer-Policy: no-referrer</code></div>
      <div className="privacy-header-chip"><Search size={13} /><code>No public directory</code></div>
    </>,
  },
  {
    id: 'expiry', title: 'Expiry closes, never deletes',
    description: 'An expired link closes; nothing is deleted. Extend it and the same link opens again.',
    demo: <>
      <div className="privacy-demo-row privacy-expired">
        <Timer size={15} /><strong>Expired Nov 28</strong><span className="privacy-extend-badge">Extend 30 days</span>
      </div>
      <div className="privacy-demo-note privacy-kept-note"><span />Files, versions and comments kept</div>
    </>,
  },
  {
    id: 'versions', title: 'Same link, every version',
    description: 'Each publish is a new version at the same URL. Roll back in one click.',
    demo: <>
      <code className="privacy-version-url">/d/7Kq2xR9vLmN4</code>
      <div className="privacy-versions"><span>v1</span><span>v2</span><span>v3 live</span></div>
      <div className="privacy-demo-note"><Undo2 size={13} />Roll back to v2</div>
    </>,
  },
  {
    id: 'archive', title: "Archive when you're done",
    description: 'Out of your lists, link still working unless you close it.',
    demo: <>
      <div className="privacy-demo-row"><Archive size={13} /><strong>Logo options</strong><small>Archived</small></div>
      <div className="privacy-demo-note privacy-kept-note"><span />Link still opens for viewers</div>
    </>,
  },
]

const loopMedia = '(max-width: 640px) and (prefers-reduced-motion: no-preference)'

function usePrivacyTileLoop() {
  const row = useRef<HTMLUListElement>(null)
  const [looping, setLooping] = useState(false)

  useEffect(() => {
    const media = window.matchMedia(loopMedia)
    const update = () => setLooping(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  useLayoutEffect(() => {
    const element = row.current
    const first = element?.firstElementChild
    const repeat = element?.querySelector('[data-repeat]')
    if (!looping || !element || !first || !repeat) return

    const touches = new Set<number>()
    const pointers = new Set<number>()
    let visible = false
    let cycleWidth = 0
    let loopStart = 0
    let frame = 0
    let resumeTimer = 0
    let resumeAt = 0
    let previousTime = 0
    let position = 0
    let writtenOffset = 0

    function wrap(offset: number) {
      if (!cycleWidth) return offset
      if (offset < loopStart) return offset + cycleWidth
      if (offset >= loopStart + cycleWidth) return offset - cycleWidth
      return offset
    }

    const animate = (time: number) => {
      const offset = element.scrollLeft
      if (offset !== writtenOffset) position = offset
      // Keep fractional travel between frames even when the browser rounds scrollLeft.
      const elapsed = previousTime ? Math.min(time - previousTime, 50) : 0
      position = wrap(position + elapsed * 36 / 1000)
      element.scrollLeft = position
      writtenOffset = element.scrollLeft
      previousTime = time
      frame = window.requestAnimationFrame(animate)
    }

    const updatePlayback = () => {
      window.clearTimeout(resumeTimer)
      const canPlay = visible && !document.hidden && cycleWidth > 0 && !touches.size && !pointers.size
      const delay = resumeAt - performance.now()
      if (!canPlay || delay > 0) {
        window.cancelAnimationFrame(frame)
        frame = 0
        if (canPlay) resumeTimer = window.setTimeout(updatePlayback, delay)
      } else if (!frame) {
        position = writtenOffset = element.scrollLeft
        previousTime = 0
        frame = window.requestAnimationFrame(animate)
      }
    }

    const measure = () => {
      cycleWidth = repeat.getBoundingClientRect().left - first.getBoundingClientRect().left
      // Keep room on both sides of the loop so a native swipe can cross either seam.
      loopStart = Math.max(0, Math.floor((element.scrollWidth - element.clientWidth - cycleWidth) / 2))
      element.scrollLeft = wrap(element.scrollLeft)
      updatePlayback()
    }

    const resumeAfterInput = () => {
      resumeAt = performance.now() + 2000
      updatePlayback()
    }

    const listeners = new AbortController()
    const options = { passive: true, signal: listeners.signal }
    element.addEventListener('touchstart', event => {
      // Native touch scrolling can cancel pointer events while the finger is still down.
      for (const touch of event.changedTouches) touches.add(touch.identifier)
      updatePlayback()
    }, options)
    const releaseTouch = (event: TouchEvent) => {
      for (const touch of event.changedTouches) touches.delete(touch.identifier)
      resumeAfterInput()
    }
    element.addEventListener('touchend', releaseTouch, options)
    element.addEventListener('touchcancel', releaseTouch, options)
    element.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch') return
      pointers.add(event.pointerId)
      updatePlayback()
    }, options)
    const releasePointer = (event: PointerEvent) => {
      if (pointers.delete(event.pointerId)) resumeAfterInput()
    }
    window.addEventListener('pointerup', releasePointer, options)
    window.addEventListener('pointercancel', releasePointer, options)
    element.addEventListener('wheel', resumeAfterInput, options)
    element.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') resumeAfterInput()
    }, options)
    element.addEventListener('scroll', () => {
      if (frame) return
      const offset = element.scrollLeft
      const wrapped = wrap(offset)
      if (offset !== wrapped) element.scrollLeft = wrapped
    }, options)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        touches.clear()
        pointers.clear()
      }
      updatePlayback()
    }, options)

    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      updatePlayback()
    })
    const resize = new ResizeObserver(measure)
    measure()
    intersection.observe(element)
    resize.observe(element)

    return () => {
      listeners.abort()
      intersection.disconnect()
      resize.disconnect()
      window.cancelAnimationFrame(frame)
      window.clearTimeout(resumeTimer)
      element.scrollLeft = 0
    }
  }, [looping])

  return { row, looping }
}

function renderTiles(repeat = false) {
  return tiles.map(({ id, title, description, demo }) => (
    <li className="privacy-tile" key={`${id}-${repeat}`} data-tile={id} data-repeat={repeat || undefined} aria-hidden={repeat || undefined} inert={repeat || undefined}>
      <div className="privacy-demo" aria-hidden="true">{demo}</div>
      <div className="privacy-tile-copy"><h3>{title}</h3><p>{description}</p></div>
    </li>
  ))
}

export function Privacy() {
  const { row, looping } = usePrivacyTileLoop()

  return (
    <section className="site-inner site-privacy" aria-labelledby="privacy-title">
      <div className="privacy-intro">
        <div className="privacy-copy">
          <h2 id="privacy-title">Private until you send it.</h2>
          <p>A draft is a long unguessable link. Lock a <span className="privacy-whole-project">whole </span>project or one draft, and share the unlock link instead of the password.</p>
        </div>
        <LockArt />
      </div>
      <ul className="privacy-tiles" role="list" aria-label="Privacy features" tabIndex={0} ref={row} data-looping={looping || undefined}>
        {renderTiles()}
        {looping && renderTiles(true)}
      </ul>
    </section>
  )
}
