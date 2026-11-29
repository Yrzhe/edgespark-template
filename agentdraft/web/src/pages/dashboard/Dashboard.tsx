import { Archive, ChevronLeft, ChevronRight, Folder, KeyRound, LogOut, MessageSquarePlus, Plus, Settings as Gear, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, matchPath, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { client } from '../../lib/edgespark'
import { Wordmark } from '../../components/Wordmark'
import { clearOwnerToken, manage, readAllProjectDrafts, readResponse } from './api'
import type { Draft, DraftDetail, KeyRow, Project, Settings, ViewerActivity } from './api'
import { Empty, RequestState, SearchBox, Tile } from './Controls'
import { DashboardDialogs } from './DashboardDialogs'
import { DraftPage } from './DraftPage'
import { ArchivePage, KeysPage, SettingsPage } from './ManagementPages'
import type { DashboardOperations, DialogState, Toast } from './model'
import { draftPath, projectPath, submitForm } from './model'
import { ProjectPage } from './ProjectPage'
import { useOwnerResource } from './useOwnerResource'
import { useAgentConnection } from './useAgentConnection'
import './dashboard.css'

type Owner = { email: string }
type AuthState =
  | { kind: 'sign-in' | 'create' | 'non-owner' }
  | { kind: 'owner'; owner: Owner }
  | { kind: 'error'; error: Error }

function OwnerForm({ create, ready }: { create: boolean; ready: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [accountCreated, setAccountCreated] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const creating = create && !accountCreated

  async function submit() {
    if (busy) return
    if (creating && password.length < 8) {
      setError('Use at least 8 characters for the password.')
      return
    }
    if (creating && password !== confirmation) {
      setError('Passwords must match.')
      return
    }

    setBusy(true)
    setError('')
    let created = false
    const credentials = { email: email.trim(), password }
    try {
      if (creating) {
        const result = await client.auth.signUp.email({ name: 'Owner', ...credentials })
        if (result.error) throw new Error(result.error.message ?? 'Could not create the owner account.')
        created = true
      }
      const result = await client.auth.signIn.email(credentials)
      if (result.error) throw new Error(result.error.message ?? 'Sign-in failed.')
      ready()
    } catch (err) {
      if (created) {
        setAccountCreated(true)
        setPassword('')
        setConfirmation('')
      }
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return <main className="ad-auth ad">
    <form className="ad-signin" onSubmit={submitForm(() => void submit())}>
      <Wordmark />
      <h1>{creating ? 'Create the owner account' : 'Sign in'}</h1>
      {creating && <p className="ad-muted">Use the email set as OWNER_EMAIL. Sign-up closes after this.</p>}
      <label>Email<input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required /></label>
      <label>Password<input type="password" autoComplete={creating ? 'new-password' : 'current-password'} minLength={creating ? 8 : undefined} value={password} onChange={event => setPassword(event.target.value)} required /></label>
      {creating && <label>Confirm password<input type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>}
      {error && <p role="alert">{error}</p>}
      <button className="ad-button ad-primary" type="submit" disabled={busy}>{creating ? (busy ? 'Creating account…' : 'Create account') : (busy ? 'Signing in…' : 'Sign in')}</button>
    </form>
  </main>
}

function NonOwner({ signedOut }: { signedOut: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  return <main className="ad-auth ad">
    <section className="ad-signin">
      <p>This account is not the owner of this AgentDraft</p>
      {error && <p role="alert">{error}</p>}
      <button className="ad-button" type="button" disabled={busy} onClick={async () => {
        setBusy(true)
        setError('')
        try {
          const result = await client.auth.signOut()
          if (result.error) throw new Error(result.error.message ?? 'Sign out failed.')
          signedOut()
        } catch (err) {
          setError((err as Error).message)
        } finally {
          setBusy(false)
        }
      }}>Sign out</button>
    </section>
  </main>
}

export default function Dashboard() {
  const [state, setState] = useState<AuthState>()
  const [authRevision, setAuthRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }

    async function load(): Promise<AuthState> {
      const response = await client.api.fetch('/api/me', options)
      if (response.status === 403) return { kind: 'non-owner' }
      if (response.status === 401) {
        const { owner_exists } = await readResponse<{ owner_exists: boolean }>(await client.api.fetch('/api/public/setup', { ...options, cache: 'no-store' }))
        if (typeof owner_exists !== 'boolean') throw new Error('Owner setup status is unavailable.')
        return { kind: owner_exists ? 'sign-in' : 'create' }
      }
      return { kind: 'owner', owner: await readResponse<Owner>(response) }
    }

    void load()
      .then(next => { if (!controller.signal.aborted) setState(next) })
      .catch(error => { if (!controller.signal.aborted) setState({ kind: 'error', error }) })
    return () => controller.abort()
  }, [authRevision])

  function checkSession() {
    clearOwnerToken()
    setState(undefined)
    setAuthRevision(n => n + 1)
  }

  if (!state || state.kind === 'error') return <main className="ad-auth ad">
    <RequestState error={state?.kind === 'error' ? state.error : undefined} onRetry={checkSession} />
  </main>
  if (state.kind === 'owner') return <DashboardShell owner={state.owner} signedOut={checkSession} />
  if (state.kind === 'non-owner') return <NonOwner signedOut={checkSession} />
  return <OwnerForm create={state.kind === 'create'} ready={checkSession} />
}

function DashboardShell({ owner, signedOut }: { owner: Owner; signedOut: () => void }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  const connection = useAgentConnection(refresh)
  const [dialog, setDialog] = useState<DialogState>()
  const [toast, setToast] = useState<Toast>()
  const [search, setSearch] = useState('')
  const [moreProjects, setMoreProjects] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const projectsRequest = useOwnerResource<{ projects: Project[] }>(manage.projects, revision)
  const keysRequest = useOwnerResource<{ keys: KeyRow[] }>(manage.keys, revision)
  const archive = useOwnerResource<{ total: number }>(manage.archive, revision)
  const settings = useOwnerResource<Settings>(manage.settings, revision)
  const projects = projectsRequest.data?.projects
  const keys = keysRequest.data?.keys
  const inbox = projects?.find(project => project.id === 'inbox')
  const home = /^\/app\/?$/.test(location.pathname)
  const activity = useOwnerResource<ViewerActivity>(home ? manage.activity : null, revision)
  const draftMatch = matchPath('/app/d/:slug/*', location.pathname)
  const selectedDraft = useOwnerResource<DraftDetail>(draftMatch?.params.slug ? manage.draft(draftMatch.params.slug) : null, revision)
  const activeProject = draftMatch
    ? selectedDraft.data?.projectSlug
    : matchPath('/app/p/:slug', location.pathname)?.params.slug ?? (home ? inbox?.slug : undefined)
  const count = keys?.filter(key => key.revokedAt === null).length

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !dialog) {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [dialog])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(undefined), toast.undo ? 10000 : 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const ops: DashboardOperations = {
    refresh,
    show: setDialog,
    notify: setToast,
    copy: async (text, message = 'Link copied') => {
      try {
        await navigator.clipboard.writeText(text)
        setToast({ message })
      } catch {
        setToast({ message: 'Clipboard unavailable. Select and copy the value.' })
      }
    },
  }

  async function signOut() {
    try {
      const result = await client.auth.signOut()
      if (result.error) throw new Error(result.error.message ?? 'Sign out failed.')
      signedOut()
    } catch (error) { ops.notify({ message: (error as Error).message }) }
  }

  function startSearch(value: string) {
    setSearch(value)
    if (value.trim() && location.pathname !== '/app/search') navigate('/app/search')
    if (!value.trim() && location.pathname === '/app/search') navigate('/app')
  }

  const visibleProjects = (mobile: boolean) => {
    const rows = projects ?? []
    const limit = mobile ? 6 : 8
    if (moreProjects || rows.length <= limit) return rows
    const selected = rows.find(project => project.slug === activeProject)
    const visible = rows.slice(0, limit)
    return selected && !visible.includes(selected) ? [...visible.slice(0, -1), selected] : visible
  }
  const projectLinks = (mobile: boolean) => visibleProjects(mobile)
    .map(project => <Link key={project.slug} to={project.id === 'inbox' && !mobile ? '/app' : projectPath(project.slug)} aria-current={activeProject === project.slug ? 'location' : undefined} data-selected={activeProject === project.slug} onClick={() => setSearch('')}>
      <Tile project={project} /><span>{project.title}</span>
      {project.access === 'password' && <span className="ad-project-lock" aria-label="Password protected"><AccessMark /></span>}
      {project.draftCount !== undefined && <small>{project.draftCount}</small>}
    </Link>)

  const overflow = (mobile: boolean) => (projects?.length ?? 0) - (mobile ? 6 : 8)
  const projectList = (mobile: boolean) => <nav className="ad-project-links" aria-label="Project list">
    {projectLinks(mobile)}
    {overflow(mobile) > 0 && <button type="button" onClick={() => setMoreProjects(!moreProjects)}>{moreProjects ? 'Show fewer projects' : `${overflow(mobile)} more projects`}</button>}
  </nav>

  return <div className={`ad ad-layout ${home ? 'ad-mobile-home' : ''}`}>
    <aside className="ad-sidebar">
      <div className="ad-sidebar-brand"><Link to="/app" aria-label="Projects"><Wordmark /></Link><button type="button" className="ad-icon-button" aria-label="New project" onClick={() => ops.show({ kind: 'project' })}><Plus size={16} /></button></div>
      <SearchBox value={search} onChange={startSearch} inputRef={searchRef} placeholder="Search drafts" shortcut />
      <p className="ad-sidebar-label">Projects</p>
      {projectList(false)}
      {projectsRequest.error && <RequestState error={projectsRequest.error} onRetry={projectsRequest.retry} />}
      <button type="button" className="ad-sidebar-new" onClick={() => ops.show({ kind: 'project' })}><Plus size={15} />New project</button>
      <div className="ad-sidebar-bottom">
        <NavLink to="/app/archive" className="ad-sidebar-link"><Archive size={16} />Archive {archive.data && <small>{archive.data.total}</small>}</NavLink>
        <NavLink to="/app/settings" className="ad-sidebar-link"><Gear size={16} />Settings</NavLink>
        <NavLink to="/app/agents" className="ad-sidebar-link"><KeyRound size={16} />Agent keys {count !== undefined && <small>{count}</small>}</NavLink>
        <button type="button" className="ad-sidebar-link ad-user" title="Sign out" onClick={() => void signOut()}>
          <span className="ad-user-avatar">{(owner.email[0] ?? '').toUpperCase()}</span><span>{owner.email.split('@')[0]}</span><LogOut size={14} />
        </button>
      </div>
    </aside>
    <main className="ad-main">
      {home && <section className="ad-mobile-projects">
        <div className="ad-mobile-title"><h1><img src="/agentdraft.svg" alt="" width="26" height="26" />Projects</h1><button type="button" className="ad-icon-button" aria-label="New project" onClick={() => ops.show({ kind: 'project' })}><Plus size={18} /></button></div>
        <SearchBox value={search} onChange={startSearch} placeholder={projects ? `Search ${projects.reduce((total, project) => total + (project.draftCount ?? 0), 0)} drafts` : 'Search drafts'} />
        {!!activity.data?.total && <details className="ad-activity">
          <summary><span className="ad-activity-icon"><MessageSquarePlus size={19} /></span>
            <span><strong>{activity.data.total} new {activity.data.total === 1 ? 'record' : 'records'} today</strong>
              <small>{activity.data.drafts.slice(0, 2).map(row => `${row.newCount} on ${row.title}`).join(' · ')}</small>
            </span><ChevronRight size={17} />
          </summary>
          <ul>{activity.data.drafts.map(row => <li key={row.slug}><Link to={draftPath(row.slug) + '?view=data'}>
            <span>{row.title}<small>{row.project.title}</small></span><strong>{row.newCount}</strong>
          </Link></li>)}</ul>
        </details>}
        {inbox?.draftCount === 0 && <button type="button" className="ad-button ad-primary ad-connect-mobile-launch" onClick={() => ops.show({ kind: 'connect' })}><KeyRound size={17} />Connect an agent</button>}
        {projectList(true)}
        {projectsRequest.error && <RequestState error={projectsRequest.error} onRetry={projectsRequest.retry} />}
        {inbox?.draftCount !== 0 && <button type="button" className="ad-button ad-connect-mobile-launch" onClick={() => ops.show({ kind: 'connect' })}><KeyRound size={17} />Connect an agent</button>}
        <nav className="ad-mobile-tabs" aria-label="Dashboard"><Link to="/app" aria-current="page"><Folder size={22} />Projects</Link><NavLink to="/app/archive"><Archive size={22} />Archive</NavLink><NavLink to="/app/settings"><Gear size={22} />Settings</NavLink></nav>
      </section>}
      <div className={home ? 'ad-home-desktop' : undefined}>
        <Routes>
          <Route index element={inbox
            ? <ProjectPage key={inbox.slug} projectSlug={inbox.slug} home connection={connection} revision={revision} ops={ops} />
            : <RequestState error={projectsRequest.error} onRetry={projectsRequest.retry} />} />
          <Route path="p/:slug" element={<ProjectRoute projects={projects} revision={revision} ops={ops} />} />
          <Route path="d/:slug/*" element={<DraftPage projects={projects ?? []} resource={selectedDraft} revision={revision} archivedOpen={settings.data?.archived_links_open ?? false} ops={ops} />} />
          <Route path="archive" element={<ArchivePage projects={projects ?? []} ops={ops} revision={revision} />} />
          <Route path="agents" element={<KeysPage ops={ops} revision={revision} connection={connection} />} />
          <Route path="settings" element={<SettingsPage ops={ops} revision={revision} />} />
          <Route path="search" element={<DraftSearch projects={projects} revision={revision} query={search} setQuery={startSearch} />} />
          <Route path="*" element={<Empty title="Page not found"><Link className="ad-button" to="/app">Back to projects</Link></Empty>} />
        </Routes>
      </div>
    </main>
    {dialog && <DashboardDialogs key={dialog.kind} dialog={dialog} projects={projects ?? []} connection={connection} ops={ops} close={() => setDialog(undefined)} />}
    {toast && <div className="ad-toast" role="status">
      <span>{toast.message}</span>
      {toast.undo && <button type="button" disabled={undoing} onClick={async () => {
        setUndoing(true)
        try { await toast.undo?.(); setToast({ message: 'Change undone' }) }
        catch (error) { setToast({ message: (error as Error).message }) }
        finally { setUndoing(false) }
      }}>Undo</button>}
      <button type="button" className="ad-icon-button" aria-label="Dismiss notification" onClick={() => setToast(undefined)}><X size={16} /></button>
    </div>}
  </div>
}

function AccessMark() {
  return <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" aria-hidden="true"><rect x="4" y="7" width="8" height="6" rx="1.5" /><path d="M6 7V5a2 2 0 0 1 4 0v2" /></svg>
}

function ProjectRoute({ projects, revision, ops }: { projects?: Project[]; revision: number; ops: DashboardOperations }) {
  const { slug = '' } = useParams()
  return <ProjectPage key={slug} projectSlug={slug} projectHint={projects?.find(project => project.slug === slug)} revision={revision} ops={ops} />
}

function DraftSearch({ projects, revision, query, setQuery }: { projects?: Project[]; revision: number; query: string; setQuery: (q: string) => void }) {
  const [data, setData] = useState<{ drafts?: Draft[]; error?: Error }>()
  const [retry, setRetry] = useState(0)
  const searchFieldRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (window.matchMedia('(max-width: 760px)').matches) searchFieldRef.current?.focus()
  }, [])
  useEffect(() => {
    if (!projects) return
    const controller = new AbortController()
    void Promise.all(projects.map(project => readAllProjectDrafts(project.slug, controller.signal)))
      .then(rows => { if (!controller.signal.aborted) setData({ drafts: rows.flat() }) })
      .catch(error => { if (!controller.signal.aborted) setData({ error }) })
    return () => controller.abort()
  }, [projects, revision, retry])
  const results = data?.drafts?.filter(draft => draft.title.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="ad-search-page ad-page">
    <Link className="ad-back" to="/app"><ChevronLeft size={16} />Projects</Link>
    <h1>Search drafts</h1>
    <SearchBox value={query} onChange={setQuery} placeholder="Find a draft" inputRef={searchFieldRef} />
    {results ? (
      !results.length ? <Empty title="No matching drafts" /> : <ul className="ad-results">{results.map(draft => <li key={draft.slug}><Link to={draftPath(draft.slug)}>{draft.title}<small>{draft.projectTitle}</small></Link></li>)}</ul>
    ) : <RequestState error={data?.error} onRetry={() => setRetry(n => n + 1)} />}
  </section>
}
