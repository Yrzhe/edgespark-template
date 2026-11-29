import { Archive, Check, Copy, CornerDownRight, Link as LinkIcon, LockKeyhole, Plus, Shuffle, Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { manage, RequestError, writeOwner } from './api'
import type { Access, Draft, IconMode, IconResults, KeyRow, Project } from './api'
import { CopyField, FormActions, Modal, SearchBox, Tile } from './Controls'
import { draftHref, projectPath, submitForm } from './model'
import type { DashboardOperations, DialogState } from './model'
import { archiveDraft, extendDraft } from './operations'
import ProjectGlyph from './ProjectGlyph'
import { ConnectAgentCard } from './ConnectAgentCard'
import type { AgentConnection } from './useAgentConnection'
import { useOwnerResource } from './useOwnerResource'

type DialogProps = { ops: DashboardOperations; close: () => void }

function useDialogAction() {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch (caught) { setError((caught as Error).message) }
    finally { pending.current = false; setBusy(false) }
  }
  return { busy, error, run }
}

function randomPassword() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('')
}

function IconChoice({ name, project, action }: { name: string; project: Project; action: (name: string) => void }) {
  return <button type="button" title={name} aria-label={name} aria-pressed={project.icon === name} onClick={() => action(name)}><ProjectGlyph name={name} /></button>
}

const tints = [
  ['Mint', '#A1FFCB'], ['Peach', '#F6D9C2'], ['Blue', '#D9E0F7'], ['Gold', '#F1E4BC'],
  ['Rose', '#F0CFCF'], ['Sky', '#D3E6EE'], ['Lilac', '#E3DDF2'], ['Charcoal', '#2B2F2C'],
]

function IconDialog({ project, close, ops }: DialogProps & { project: Project }) {
  const [query, setQuery] = useState('')
  const [saved, setSaved] = useState(project)
  const request = useOwnerResource<IconResults>('/icons?' + new URLSearchParams({ q: query, title: project.title }))
  const { busy, error, run } = useDialogAction()
  const result = request.data
  const change = (body: object) => void run(async () => {
    const updated = await writeOwner<Project>(manage.project(project.slug), 'PATCH', body)
    setSaved(updated)
    ops.refresh()
    ops.notify({ message: 'Project icon updated' })
  })

  return <Modal title="Project icon" sheet placement="icon" close={close}>
    <SearchBox value={query} onChange={setQuery} placeholder="Search icons" />
    {request.loading && <p role="status">Loading icons…</p>}
    {request.error && <p className="ad-muted" role="status">Icon search is unavailable.</p>}
    {result && <fieldset disabled={busy} className="ad-icon-options">
      {!query && !!result.suggestions?.length && <>
        <legend>Suggested for “{project.title}”</legend>
        <div className="ad-icon-grid">{result.suggestions.map(name => <IconChoice key={name} name={name} project={saved} action={icon => change({ icon, icon_mode: 'manual' })} />)}</div>
      </>}
      <div className="ad-icon-grid">{result.icons.map(name => <IconChoice key={name} name={name} project={saved} action={icon => change({ icon, icon_mode: 'manual' })} />)}</div>
      {!result.icons.length && <p>No icons found.</p>}
    </fieldset>}
    <fieldset disabled={!result || busy} className="ad-tints">
      <legend>Tint</legend>
      {tints.map(([label, tint]) => <button type="button" key={tint} aria-label={label} aria-pressed={saved.tint.toUpperCase() === tint} onClick={() => change({ tint, icon_mode: 'manual' })}><span style={{ backgroundColor: tint }} /></button>)}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="ad-form-actions ad-icon-footer">
      <button type="button" className="ad-button" disabled={!result || busy} onClick={() => change({ icon_mode: 'match' })}><Sparkles size={15} />Auto-match</button>
      <button type="button" className="ad-button" disabled={!result || busy} onClick={() => change({ icon_mode: 'random' })}><Shuffle size={15} />Shuffle</button>
    </div>
  </Modal>
}

function CreateProject({ close, ops, moving }: DialogProps & { moving?: Draft }) {
  const [title, setTitle] = useState('')
  const [access, setAccess] = useState<'link' | 'password'>('link')
  const [customPassword, setCustomPassword] = useState('')
  const [choosingIcon, setChoosingIcon] = useState(false)
  const [iconQuery, setIconQuery] = useState('')
  const [icon, setIcon] = useState<string>()
  const [iconMode, setIconMode] = useState<IconMode>()
  const [tint, setTint] = useState<string>()
  const icons = useOwnerResource<IconResults>(choosingIcon ? '/icons?' + new URLSearchParams({ q: iconQuery, title: title.trim() }) : null)
  const { busy, error, run } = useDialogAction()
  const navigate = useNavigate()

  function create() {
    void run(async () => {
      const password = access === 'password' ? customPassword || randomPassword() : undefined
      const project = await writeOwner<Project>(manage.projects, 'POST', { title: title.trim(), access, password, icon, tint, icon_mode: iconMode })
      ops.refresh()
      const after: DialogState | undefined = moving && { kind: 'move', draft: moving, selected: project }
      if (!moving) navigate(projectPath(project.slug))
      if (password) ops.show({ kind: 'password-shown', title: project.title, password, url: project.url, after })
      else if (after) ops.show(after)
      else { close(); ops.notify({ message: 'Project created' }) }
    })
  }

  return <Modal title="New project" close={close}>
    <form className="ad-dialog-form" onSubmit={submitForm(create)}>
      <label className="ad-field">Name<input required maxLength={160} value={title} placeholder="Project name" onChange={event => setTitle(event.target.value)} /></label>
      <div className="ad-project-match">{icon ? <Tile project={{ icon, tint: tint ?? '#D3E6EE' }} /> : <Sparkles size={17} />}<span>{icon ?? 'Icon chosen from the project name'}</span><button type="button" className="ad-button" disabled={!title.trim()} aria-expanded={choosingIcon} onClick={() => setChoosingIcon(!choosingIcon)}>{choosingIcon ? 'Done' : 'Change'}</button></div>
      {choosingIcon && <div className="ad-create-icon">
        <SearchBox value={iconQuery} onChange={setIconQuery} placeholder="Search icons" />
        {icons.loading && <p role="status">Loading icons…</p>}
        {icons.error && <p role="status">Icon search is unavailable.</p>}
        {icons.data && <>
          <div className="ad-icon-grid">{Array.from(new Set([...(!iconQuery ? icons.data.suggestions ?? [] : []), ...icons.data.icons])).map(name => (
            <button type="button" key={name} title={name} aria-label={name} aria-pressed={name === icon} onClick={() => { setIcon(name); setIconMode('manual') }}><ProjectGlyph name={name} /></button>
          ))}</div>
          <fieldset className="ad-tints"><legend>Tint</legend>
            {tints.map(([label, value]) => <button key={label} type="button" aria-label={label} aria-pressed={value === tint} onClick={() => setTint(value)}><span style={{ backgroundColor: value }} /></button>)}
          </fieldset>
          <div className="ad-form-actions ad-icon-footer">
            <button className="ad-button" type="button" aria-pressed={iconMode === 'match'} onClick={() => { setIcon(undefined); setIconMode('match') }}><Sparkles size={15} />Auto-match</button>
            <button className="ad-button" type="button" aria-pressed={iconMode === 'random'} onClick={() => { setIcon(undefined); setIconMode('random') }}><Shuffle size={15} />Shuffle</button>
          </div>
        </>}
      </div>}
      <fieldset className="ad-dialog-choice">
        <legend>Who can open its drafts</legend>
        <div className="ad-segments">
          <button type="button" aria-pressed={access === 'link'} onClick={() => setAccess('link')}>Anyone with the link</button>
          <button type="button" aria-pressed={access === 'password'} onClick={() => setAccess('password')}>Password</button>
        </div>
      </fieldset>
      {access === 'password' && <PasswordField value={customPassword} onChange={setCustomPassword} />}
      {error && <p role="alert">{error}</p>}
      <FormActions close={close} label="Create project" disabled={busy || !title.trim() || (access === 'password' && shortPassword(customPassword))} />
    </form>
  </Modal>
}

const shortPassword = (value: string) => value.length > 0 && Array.from(value).length < 8

function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <label className="ad-field">
    Password <small>At least 8 characters. Leave blank to generate one.</small>
    <input type="password" autoComplete="new-password" value={value} minLength={8} onChange={event => onChange(event.target.value)} />
  </label>
}

function AccessDialog({ entry, close, ops }: DialogProps & { entry: Project | Draft }) {
  const isDraft = 'projectSlug' in entry
  const detail = useOwnerResource<Draft>(isDraft ? manage.draft(entry.slug) : null)
  const [rotated, setRotated] = useState<Project | Draft>()
  const [customPassword, setCustomPassword] = useState('')
  const [resetting, setResetting] = useState(false)
  const current = rotated ?? detail.data ?? entry
  const unlockUrl = draftHref(current.unlock_url)
  const [selected, setSelected] = useState<Access>(entry.access)
  const { busy, error, run } = useDialogAction()
  const path = isDraft ? manage.draft(entry.slug) : manage.project(entry.slug)

  const options = [
    ...(isDraft ? [{ id: 'inherit' as const, label: 'Project', description: `Follows ${entry.projectTitle}`, Icon: CornerDownRight }] : []),
    { id: 'link' as const, label: 'Anyone with link', description: 'No password', Icon: LinkIcon },
    { id: 'password' as const, label: isDraft ? 'Own password' : 'Password', description: isDraft ? 'Opens this draft only' : 'Applies to drafts that inherit project access', Icon: LockKeyhole },
  ]

  function save(reset: boolean) {
    void run(async () => {
      const password = selected === 'password' && (reset || current.access !== 'password') ? customPassword || randomPassword() : undefined
      const updated = await writeOwner<Project | Draft>(path, 'PATCH', { access: selected, password })
      ops.refresh()
      if (password) ops.show({ kind: 'password-shown', title: entry.title, password, url: updated.url })
      else { close(); ops.notify({ message: 'Access updated' }) }
    })
  }

  function resetLink() {
    void run(async () => {
      const next = await writeOwner<Project | Draft>(path, 'PATCH', { rotate_link: true })
      setRotated(next)
      ops.refresh()
      ops.notify({ message: 'Unlock link reset' })
    })
  }

  const changing = selected !== current.access || resetting

  return <Modal title="Access" close={close} sheet placement="access">
    <p className="ad-muted">{entry.title}</p>
    <form className="ad-dialog-form" onSubmit={submitForm(() => { if (!shortPassword(customPassword) || selected !== 'password') save(resetting) })}>
      <fieldset className="ad-access-options" aria-label="Who can open the link">
        {options.map(({ id, label, description, Icon }) => <label key={id}>
          <Icon size={17} /><span><strong>{label}</strong><small>{description}</small></span>
          <input type="radio" name="access" checked={selected === id} onChange={() => { setSelected(id); setResetting(false) }} />
        </label>)}
      </fieldset>
      {!changing && ('effectiveAccess' in current ? current.effectiveAccess : current.access) === 'password' && <>
        <div><span className="ad-field-label">Unlock link</span><CopyField value={unlockUrl} label="Copy unlock URL" onCopy={value => void ops.copy(value, 'Unlock link copied')} />
          <p className="ad-help">Unlock links do not expire. Reset link revokes every copy.</p>
          {isDraft && current.access === 'inherit' && <p className="ad-help">Project unlocks keep working after a draft link reset. Change the project password to revoke them.</p>}
        </div>
        <div className="ad-form-actions">
          <button type="button" className="ad-button" disabled={busy || !unlockUrl} onClick={resetLink}>Reset link</button>
          <button type="button" className="ad-button" disabled={busy || current.access !== 'password'} onClick={() => setResetting(true)}>Reset password</button>
          <button type="button" className="ad-button ad-mint" disabled={!unlockUrl} onClick={() => unlockUrl && void ops.copy(unlockUrl, 'Unlock link copied')}>Copy unlock link</button>
        </div>
      </>}
      {changing && selected === 'password' && <PasswordField value={customPassword} onChange={setCustomPassword} />}
      {changing && <FormActions close={close} label={selected === 'password' ? 'Set password' : 'Save access'} disabled={busy || (selected === 'password' && shortPassword(customPassword))} />}
      {error && <p role="alert">{error}</p>}
      {detail.error && <p role="alert">{detail.error.message}</p>}
    </form>
  </Modal>
}

function MoveDialog({ draft, projects, selectedProject, close, ops }: DialogProps & { draft: Draft; projects: Project[]; selectedProject?: Project }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(selectedProject)
  const { busy, error, run } = useDialogAction()

  function move() {
    if (!selected) return
    void run(async () => {
      await writeOwner(manage.draft(draft.slug), 'PATCH', { project: selected.slug })
      ops.refresh()
      close()
      ops.notify({ message: `Moved to ${selected.title}` })
    })
  }

  return <Modal title="Move draft" close={close}>
    <p className="ad-muted">Links stay the same. They take the new project’s password.</p>
    <form className="ad-dialog-form" onSubmit={submitForm(move)}>
      <SearchBox value={query} onChange={setQuery} placeholder="Find a project" />
      <div className="ad-move-options">
        {(selectedProject && !projects.some(project => project.slug === selectedProject.slug) ? [...projects, selectedProject] : projects).filter(project => project.title.toLowerCase().includes(query.trim().toLowerCase())).map(project => <button key={project.slug}
          type="button" disabled={project.slug === draft.projectSlug} aria-pressed={selected?.slug === project.slug} onClick={() => setSelected(project)}>
          <Tile project={project} /><span>{project.title}</span>{project.slug === draft.projectSlug && <small>current</small>}{selected?.slug === project.slug && <Check size={15} />}
        </button>)}
        <button type="button" onClick={() => ops.show({ kind: 'project', moving: draft })}><Plus size={16} />New project</button>
      </div>
      {error && <p role="alert">{error}</p>}
      <FormActions close={close} label={selected ? `Move to ${selected.title}` : 'Move draft'} disabled={!selected || busy} />
    </form>
  </Modal>
}

function DeleteDialog({ draft, close, ops }: DialogProps & { draft: Draft }) {
  const [confirmation, setConfirmation] = useState('')
  const navigate = useNavigate()
  const { busy, error, run } = useDialogAction()

  function remove() {
    if (confirmation !== draft.title) return
    void run(async () => {
      await writeOwner(manage.draft(draft.slug), 'DELETE')
      ops.refresh()
      close()
      navigate(projectPath(draft.projectSlug))
      ops.notify({ message: 'Draft deleted' })
    })
  }

  return <Modal title={`Delete “${draft.title}”?`} close={close}>
    <p className="ad-muted">The draft, all versions, files, and viewer records are deleted. Its link closes.</p>
    {draft.archivedAt === null && <div className="ad-archive-instead"><span>Only want it out of the way? Archive keeps everything.</span><button type="button" className="ad-button" onClick={() => { close(); void archiveDraft(draft, ops) }}><Archive size={15} />Archive</button></div>}
    <form className="ad-dialog-form" onSubmit={submitForm(remove)}>
      <label className="ad-field">Type the draft name to confirm<input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" /></label>
      {error && <p role="alert">{error}</p>}
      <FormActions close={close} label="Delete forever" danger disabled={confirmation !== draft.title || busy} />
    </form>
  </Modal>
}

function DeleteProject({ project, close, ops }: DialogProps & { project: Project }) {
  const navigate = useNavigate()
  const { busy, error, run } = useDialogAction()

  function remove() {
    void run(async () => {
      try {
        await writeOwner(manage.project(project.slug), 'DELETE')
      } catch (error) {
        if (error instanceof RequestError && error.status === 409 && error.draftCount !== undefined) {
          const count = error.draftCount
          throw new Error(`Move or delete ${count} ${count === 1 ? 'draft' : 'drafts'} before deleting this project.`)
        }
        throw error
      }
      ops.refresh()
      close()
      navigate('/app')
      ops.notify({ message: 'Project deleted' })
    })
  }

  return <Modal title={`Delete “${project.title}”?`} close={close}>
    <p className="ad-muted">Deleting the project closes its project link. Move or delete its drafts first.</p>
    {error && <p role="alert">{error}</p>}
    <form onSubmit={submitForm(remove)}>
      <FormActions close={close} label="Delete project" danger disabled={busy} />
    </form>
  </Modal>
}

function CreateKey({ close, ops }: DialogProps) {
  const [name, setName] = useState('')
  const { busy, error, run } = useDialogAction()

  return <Modal title="New agent key" close={close}>
    <form className="ad-dialog-form" onSubmit={submitForm(() => {
      void run(async () => {
        const { key, plaintext } = await writeOwner<{ key: KeyRow; plaintext: string }>(manage.keys, 'POST', { name: name.trim() })
        ops.refresh()
        ops.show({ kind: 'created-key', plaintext, name: key.name })
      })
    })}>
      <label className="ad-field">Key name<input value={name} onChange={event => setName(event.target.value)} required maxLength={80} placeholder="Claude Code" /></label>
      {error && <p role="alert">{error}</p>}
      <FormActions close={close} label="Create key" disabled={busy || !name.trim()} />
    </form>
  </Modal>
}

export function DashboardDialogs({ dialog, projects, close, ops, connection }: DialogProps & { dialog: DialogState; projects: Project[]; connection: AgentConnection }) {
  switch (dialog.kind) {
    case 'project': return <CreateProject close={() => dialog.moving ? ops.show({ kind: 'move', draft: dialog.moving }) : close()} ops={ops} moving={dialog.moving} />
    case 'icon': return <IconDialog project={dialog.project} close={close} ops={ops} />
    case 'access': return <AccessDialog entry={dialog.entry} close={close} ops={ops} />
    case 'move': return <MoveDialog draft={dialog.draft} projects={projects} selectedProject={dialog.selected} close={close} ops={ops} />
    case 'delete-project': return <DeleteProject project={dialog.project} close={close} ops={ops} />
    case 'delete': return <DeleteDialog draft={dialog.draft} close={close} ops={ops} />
    case 'connect': return <Modal title="Connect an agent" close={close} sheet>
      <ConnectAgentCard connection={connection} manual={() => ops.show({ kind: 'key' })} sheet />
    </Modal>
    case 'key': return <CreateKey close={close} ops={ops} />
    case 'expiry': return <Modal title={dialog.draft.expired ? 'Extend and reopen' : 'Change expiry'} close={close} sheet>
      <p className="ad-muted">Choose when this link closes. Files and records are kept.</p>
      <div className="ad-expiry-options">{([7, 30, 60, null] as const).map(days => <button key={days ?? 'never'} type="button" className="ad-button" onClick={() => { close(); void extendDraft(dialog.draft, days, ops) }}>{days === null ? 'Never' : `${days} days`}</button>)}</div>
    </Modal>
    case 'created-key': return <Modal title={`Key for ${dialog.name}`} close={close}>
      <p className="ad-muted">Copy it now. AgentDraft keeps only a hash, so this is the only time the full key is shown.</p>
      <CopyField value={dialog.plaintext} label="Copy agent key" onCopy={value => void ops.copy(value, 'Agent key copied')} />
      <span className="ad-field-label">Put it where the agent reads its environment</span>
      <CopyField value={`export AGENTDRAFT_KEY=${dialog.plaintext}`} label="Copy export command" onCopy={value => void ops.copy(value, 'Export command copied')} />
      <div className="ad-form-actions"><button type="button" className="ad-button ad-primary" onClick={close}>I’ve saved it</button></div>
    </Modal>
    case 'password-shown': return <Modal title={`${dialog.title} is now password protected`} close={close}>
      <CopyField value={dialog.password} label="Copy password" onCopy={value => void ops.copy(value, 'Password copied')} />
      <p className="ad-muted">Shown once. Set a new one if you lose it.</p>
      <div className="ad-form-actions">
        <button type="button" className="ad-button" onClick={() => void ops.copy(`${dialog.url}\nPassword: ${dialog.password}`, 'Link and password copied')}><Copy size={15} />Copy link and password</button>
        <button type="button" className="ad-button ad-primary" onClick={() => dialog.after ? ops.show(dialog.after) : close()}>Done</button>
      </div>
    </Modal>
  }
}
