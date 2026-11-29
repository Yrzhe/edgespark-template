import { useId, useLayoutEffect, useRef, useState } from 'react'
import {
  Archive, ArrowDownToLine, ChartNoAxesColumn, Clapperboard, EyeOff, FileText,
  GitBranch, GitFork, Link, ListChecks, LockKeyhole, Menu, MessageSquarePlus,
  Pause, Play, Plus, SquareCode, Timer, Vote, X,
} from 'lucide-react'
import { Wordmark } from '../../components/Wordmark'
import { agentHarnesses, agentLogoPath } from '../../lib/agent-harnesses'
import { agentDraftLinks, deployCommand } from '../../lib/agentdraft-links'
import {
  ChoicesIllustration, DashboardIllustration, DesignIllustration, DesktopHeroArt,
  LockIllustration, MobileHeroArt, MobileLockIllustration, QuizIllustration,
  ReportIllustration, VideoIllustration,
} from './Illustrations'
import { docsExamples, draftExamples } from './examples'
import './website.css'

const navLinks = [
  ['How it works', '#how-it-works'], ['Live drafts', '#live-drafts'],
  ['Agent docs', agentDraftLinks.docs], ['Self-host', '#self-host'],
]

const steps = [
  {
    title: 'Deploy your own',
    description: 'One command creates an EdgeSpark project from the template. You sign in once with the owner account.',
    mobile: 'One command creates an EdgeSpark project from the template.',
    example: 'edgespark init my-agentdraft \\\n  --agent claude \\\n  --template github:Yrzhe/edgespark-template/agentdraft',
  },
  {
    title: 'Give your agent a key',
    description: "Make one key per agent in the dashboard. Paste the line it shows into the agent’s instructions; it reads the rest from llms.txt.",
    mobile: 'It reads the rest from llms.txt.',
    example: 'AGENTDRAFT_KEY=<your-key>\nDocs: /llms.txt',
  },
  {
    title: 'Ask for a link',
    description: 'When it makes something to look at, the agent publishes a draft and sends you the URL. Next time it updates the same one.',
    mobile: 'It publishes a draft and sends you the URL. Next time it updates the same one.',
    example: '› publish the Q3 report\n  …/d/7Kq2xR9vLmN4…  v1 ready',
  },
]

const useCases = [
  { title: 'Reports you read on the phone', agent: 'Claude Code', prompt: 'Summarise the A/B test and send me the link', Icon: FileText, Illustration: ReportIllustration },
  { title: 'Designs you review and comment on', mobile: 'Designs you comment on', agent: 'Codex', prompt: 'Put three homepage directions in one draft for review', Icon: MessageSquarePlus, Illustration: DesignIllustration },
  { title: 'Videos you mark up to the second', agent: 'Antigravity', prompt: 'Post the checkout recording so I can leave notes', Icon: Clapperboard, Illustration: VideoIllustration },
  { title: 'Dashboards that update on the same link', mobile: 'Dashboards on the same link', agent: 'Cursor', prompt: 'Refresh the funnel draft every Monday', Icon: ChartNoAxesColumn, Illustration: DashboardIllustration },
  { title: 'Quizzes and surveys that collect answers', agent: 'Codex', prompt: 'Turn the pricing doc into a five-question quiz for the team', Icon: ListChecks, Illustration: QuizIllustration },
  { title: 'Choices you settle with one tap', agent: 'Claude Code', prompt: 'Give me three logo options and ask the team to vote', Icon: Vote, Illustration: ChoicesIllustration },
]

const features = [
  { title: 'Passwords where you want them', description: 'A draft follows its project’s lock unless you give it its own.', Icon: LockKeyhole },
  { title: 'One-tap unlock link', description: 'Send the link, not the password. Reset it and every old one stops working.', Icon: Link },
  { title: 'Unlisted, unindexed', description: 'No directory, no search engines, no referrer sent when a viewer clicks out.', Icon: EyeOff },
  { title: 'Expiry closes, never deletes', description: 'An expired link closes; nothing is deleted. Extend it and the same link opens again.', Icon: Timer },
  { title: 'Same link, every version', description: 'Each publish is a new version at the same URL. Roll back in one click.', Icon: GitBranch },
  { title: 'Archive when you’re done', description: 'Out of your lists, link still working unless you close it.', Icon: Archive },
]

function Header() {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLButtonElement>(null)
  return (
    <header className="site-header" id="top" onKeyDown={(event) => {
      if (event.key === 'Escape' && open) {
        setOpen(false)
        menu.current?.focus()
      }
    }}>
      <a className="site-home" href="#top" aria-label="AgentDraft home"><Wordmark /></a>
      <button ref={menu} className="site-menu-toggle" type="button" aria-expanded={open} aria-controls="site-navigation" aria-label={open ? 'Close navigation' : 'Open navigation'} onClick={() => setOpen(!open)}>
        {open ? <X size={18} /> : <Menu size={18} />}
      </button>
      <nav id="site-navigation" aria-label="Main navigation" data-open={open}>
        {navLinks.map(([name, href]) => <a key={name} href={href} onClick={() => setOpen(false)}>{name}</a>)}
      </nav>
      <a className="site-pill site-header-deploy" href={agentDraftLinks.repository} target="_blank" rel="noopener noreferrer"><GitFork size={16} />Deploy your own</a>
    </header>
  )
}

function DeployIcon() {
  return <span className="deploy-icon" aria-hidden="true"><ArrowDownToLine size={20} /></span>
}

function AgentMarquee() {
  const marquee = useRef<HTMLDivElement>(null)
  const firstList = useRef<HTMLUListElement>(null)
  const [paused, setPaused] = useState(false)

  useLayoutEffect(() => {
    const container = marquee.current
    const list = firstList.current
    if (!container || !list) return

    const update = (width: number) => {
      container.style.setProperty('--agent-list-width', `${width}px`)
      container.style.setProperty('--agent-list-duration', `${width / 36}s`)
    }

    update(list.offsetWidth)
    const observer = new ResizeObserver(([entry]) => update(entry.borderBoxSize[0].inlineSize))
    observer.observe(list, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])

  const chips = agentHarnesses.filter(agent => agent.asset !== null).map(({ id, label, asset }) => (
    <li className="site-hero-agent" key={id}>
      <img src={agentLogoPath(asset)} width="18" height="18" alt="" />{label}
    </li>
  ))

  return (
    <div className="site-hero-agents" data-paused={paused} ref={marquee}>
      <div className="site-agent-window">
        <div className="site-agent-track">
          <ul className="site-agent-list" aria-label="Supported agents" role="list" ref={firstList}>{chips}</ul>
          <ul className="site-agent-list" aria-hidden="true">{chips}</ul>
        </div>
      </div>
      <button className="site-agent-pause" type="button" aria-label="Pause logo scrolling" aria-pressed={paused} onClick={() => setPaused(!paused)}>
        {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
      </button>
    </div>
  )
}

function Hero() {
  const stage = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const node = stage.current
    if (!node) return
    const update = () => node.style.setProperty('--stage-scale', String(node.clientWidth / 1376))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <>
      <section className="site-hero">
        <p className="site-hero-eyebrow"><LockKeyhole size={14} aria-hidden="true" />Private pages for your agents’ work</p>
        <h1>Your agents made something.<br className="desktop-only" /> Open it anywhere.</h1>
        <div className="site-hero-lead">
          <AgentMarquee />
          <p className="site-hero-copy">Publish in one call. <strong>Share the link.</strong> Agents get the comments.</p>
        </div>
        <div className="site-hero-actions">
          <a className="site-pill site-pill-large" href={agentDraftLinks.repository} target="_blank" rel="noopener noreferrer"><DeployIcon />Deploy your own</a>
          <a className="site-pill site-pill-outline" href={agentDraftLinks.docs}>
            <span className="desktop-only">Read the agent docs</span><span className="mobile-only">Agent docs</span>
          </a>
        </div>
      </section>
      <div className="site-stage desktop-only" ref={stage} role="img" aria-label="Illustration of a design review, an agent terminal, and a report on a phone">
        <DesktopHeroArt />
      </div>
      <div className="mobile-stage mobile-only" role="img" aria-label="Illustration of a phone showing a completed quiz"><MobileHeroArt /></div>
    </>
  )
}

function HowItWorks() {
  return (
    <section className="site-inner site-steps" id="how-it-works">
      <div className="steps-heading">
        <h2>Three steps, then it's just links.</h2>
        <p className="desktop-only">You set it up once. After that, every agent you work with has somewhere to put what it made.</p>
      </div>
      <ol>
        {steps.map((step, index) => (
          <li key={step.title}>
            <span className="step-number" aria-hidden="true">{index + 1}</span>
            <div>
              <h3>{step.title}</h3>
              <p className="desktop-only">{step.description}</p>
              <p className="mobile-only">{step.mobile}</p>
              <pre className="desktop-only">{step.example}</pre>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function UseCases() {
  return (
    <section className="site-inner site-use-cases">
      <h2>Anything an agent can make, on one link</h2>
      <ul>
        {useCases.map(({ title, mobile, agent, prompt, Icon, Illustration }, index) => (
          <li key={title} className={index === 1 ? 'featured' : undefined}>
            <h3 className="desktop-only">{title}</h3>
            <div className="case-drawing desktop-only" aria-hidden="true"><Illustration /></div>
            <p className="case-prompt desktop-only"><strong>{agent}</strong>{prompt}</p>
            <span className="case-icon mobile-only" aria-hidden="true"><Icon size={19} /></span>
            <div className="mobile-only">
              <h3>{mobile ?? title}</h3><p>{agent}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function LiveDrafts() {
  const [selected, setSelected] = useState(0)
  return (
    <section className="site-inner site-live" id="live-drafts">
      <div className="live-copy">
        <span className="live-label"><SquareCode size={14} className="desktop-only" />Live drafts</span>
        <h2>Every link is a small service.</h2>
        <div className="live-steps desktop-only">
          {draftExamples.map((example, i) => (
            <div key={example.title}>
              <h3><button type="button" aria-expanded={selected === i} aria-controls={`example-${i}`} onClick={() => setSelected(i)}>
                {example.title}{selected !== i && <Plus size={16} />}
              </button></h3>
              <p id={`example-${i}`} hidden={selected !== i}>{example.description}</p>
            </div>
          ))}
        </div>
        <p className="mobile-only">The agent writes the comments, notes or quiz into the page and declares what to collect. Viewers answer on the page, the agent reads it back.</p>
      </div>
      <div className="live-code desktop-only">
        <div><code>draft</code><span>homepage-directions/ · collects comments</span></div>
        <pre>{draftExamples[selected].code}</pre>
      </div>
      <pre className="live-mobile-code mobile-only">{draftExamples[2].code.split('\n\n')[0]}</pre>
    </section>
  )
}

function Privacy() {
  return (
    <section className="site-inner site-privacy">
      <div className="site-two-column-copy">
        <h2>Private until you send it.</h2>
        <p>A draft is a long unguessable link. Lock <span className="desktop-only">a whole</span><span className="mobile-only">a</span> project or one draft, and share the unlock link instead of the password.</p>
        <div className="desktop-only lock-art" role="img" aria-label="Illustration of a password-protected draft and its unlock link"><LockIllustration /></div>
        <div className="mobile-only lock-art" role="img" aria-label="Illustration of a password-protected draft and its unlock link"><MobileLockIllustration /></div>
      </div>
      <ul>
        {features.map(({ title, description, Icon }, index) => (
          <li key={title}>
            <span className={index === 1 ? 'feature-icon feature-mint desktop-only' : 'feature-icon desktop-only'} aria-hidden="true"><Icon size={18} /></span>
            <div><h3>{title}</h3><p className="desktop-only">{description}</p></div>
          </li>
        ))}
      </ul>
    </section>
  )
}

type DocsTab = keyof typeof docsExamples
const docsTabs = Object.keys(docsExamples) as DocsTab[]

function AgentDocs() {
  const [selected, setSelected] = useState<DocsTab>('HTTP')
  const tabsId = useId()
  return (
    <section className="site-inner site-docs desktop-only" id="agent-docs">
      <div className="site-two-column-copy">
        <h2>Made for agents to read.</h2>
        <p>Your agent doesn't need a plugin. It needs a key, a URL, and a page of instructions it can read itself.</p>
        <ul>
          <li><a href={agentDraftLinks.docs}><code>/llms.txt</code></a><span>the whole API on one page</span></li>
          <li><code>agentdraft-skill.md</code><span>drop-in skill with recipes</span></li>
          <li><code>agentdraft</code><span>zero-dependency CLI</span></li>
          <li><code>/api/public/manage</code><span>plain HTTP, Bearer key</span></li>
        </ul>
      </div>
      <div className="docs-code">
        <div role="tablist" aria-label="Agent examples">
          {docsTabs.map((tab, index) => (
            <button id={`${tabsId}-${index}`} key={tab} type="button" role="tab" aria-selected={tab === selected} aria-controls={`${tabsId}-panel`} tabIndex={tab === selected ? 0 : -1}
              onClick={() => setSelected(tab)} onKeyDown={(event) => {
                const next = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 }[event.key]
                if (next === undefined) return
                event.preventDefault()
                setSelected(docsTabs[next])
                document.getElementById(`${tabsId}-${next}`)?.focus()
              }}>{tab}</button>
          ))}
        </div>
        <pre role="tabpanel" tabIndex={0} id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${docsTabs.indexOf(selected)}`}>{docsExamples[selected]}</pre>
      </div>
    </section>
  )
}

function SelfHost() {
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState(false)
  return (
    <section className="site-inner site-self-host" id="self-host">
      <h2>One deploy, and it's yours.</h2>
      <p>Runs on your own EdgeSpark project, free tier included. Single owner, no viewer accounts<span className="desktop-only">, no one else's server holding your drafts</span>.</p>
      <button type="button" className="site-pill site-pill-large" onClick={async () => {
        setExpanded(true)
        try {
          await navigator.clipboard.writeText(deployCommand)
          setCopied(true)
        } catch {
          setCopied(false)
        }
      }}><DeployIcon />Deploy your own</button>
      {expanded && <div className="deploy-command">
        <p role="status">{copied ? 'Deploy command copied.' : 'Copy this command to deploy AgentDraft.'}</p>
        <pre tabIndex={0}>{deployCommand}</pre>
      </div>}
    </section>
  )
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="desktop-only"><Wordmark /><p>An EdgeSpark template · MIT licence</p></div>
      <nav aria-label="Footer navigation">
        <a href={agentDraftLinks.repository}>GitHub</a>
        <a href={agentDraftLinks.docs}>Agent docs</a>
        <a href={agentDraftLinks.docs}><code>llms.txt</code></a>
        <a href={`${agentDraftLinks.repository}#readme`}>Self-host guide</a>
        <a className="desktop-only" href={agentDraftLinks.painting}>Painting: Théodore Rousseau, The Met (CC0)</a>
      </nav>
      <p className="mobile-only">An EdgeSpark template · MIT licence. <a href={agentDraftLinks.painting}>Painting: Théodore Rousseau, The Met (CC0).</a></p>
    </footer>
  )
}

export default function Website() {
  return (
    <div className="site">
      <Header />
      <main>
        <Hero />
        <HowItWorks />
        <UseCases />
        <LiveDrafts />
        <Privacy />
        <AgentDocs />
        <SelfHost />
      </main>
      <Footer />
    </div>
  )
}
