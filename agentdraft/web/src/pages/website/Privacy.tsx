import { Archive, ArrowUpRight, Check, CornerDownRight, EyeOff, Folder, Link, Lock, RotateCcw, Search, Timer, Undo2 } from 'lucide-react'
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

export function Privacy() {
  return (
    <section className="site-inner site-privacy" aria-labelledby="privacy-title">
      <div className="privacy-intro">
        <div className="privacy-copy">
          <h2 id="privacy-title">Private until you send it.</h2>
          <p>A draft is a long unguessable link. Lock a <span className="privacy-whole-project">whole </span>project or one draft, and share the unlock link instead of the password.</p>
        </div>
        <LockArt />
      </div>
      <ul className="privacy-tiles" role="list" aria-label="Privacy features" tabIndex={0}>
        {tiles.map(({ id, title, description, demo }) => (
          <li className="privacy-tile" key={id} data-tile={id}>
            <div className="privacy-demo" aria-hidden="true">{demo}</div>
            <div className="privacy-tile-copy"><h3>{title}</h3><p>{description}</p></div>
          </li>
        ))}
      </ul>
    </section>
  )
}
