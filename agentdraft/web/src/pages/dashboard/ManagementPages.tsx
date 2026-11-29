import { Archive, ArrowUpRight, ChevronLeft, Copy, EyeOff, FolderInput, KeyRound, LockKeyhole, Minus, Plus, Settings as Gear, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { agentDraftLinks } from '../../lib/agentdraft-links'
import { manage, writeOwner } from './api'
import type { Draft, DraftList, KeyRow, Project, Settings } from './api'
import { Cover, Empty, Menu, Modal, RequestState, SearchBox, Tile } from './Controls'
import { draftHref, draftPath, projectPath, shortDate, submitForm } from './model'
import type { DashboardOperations } from './model'
import { archiveDraft, extendDraft } from './operations'
import { useOwnerResource, usePaginatedDrafts } from './useOwnerResource'
import { ConnectAgentCard } from './ConnectAgentCard'
import type { AgentConnection } from './useAgentConnection'

type Shared = { revision: number; ops: DashboardOperations }

function ManagementHeading({ title, description, actions, icon }: { title: string; description: string; actions?: ReactNode; icon?: ReactNode }) {
  return <header className="ad-management-head">
    <Link className="ad-back ad-mobile-only" to="/app"><ChevronLeft size={16} />Projects</Link>
    <div>
      <div className="ad-management-title">{icon && <span className="ad-management-icon" aria-hidden="true">{icon}</span>}<div><h1>{title}</h1><p>{description}</p></div></div>
      {actions}
    </div>
  </header>
}

export function ArchivePage({ revision, ops, projects }: Shared & { projects: Project[] }) {
  const resource = usePaginatedDrafts<DraftList>(manage.archive, offset => manage.archive + '?offset=' + offset, revision)
  const settings = useOwnerResource<Settings>(manage.settings, revision)
  const [filter, setFilter] = useState<'All' | 'Link open' | 'Expired'>('All')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(8)
  if (!resource.data || !settings.data) return <RequestState error={resource.error ?? settings.error} onRetry={() => { resource.retry(); settings.retry() }} />

  const drafts = resource.data.drafts
  const linksOpen = settings.data.archived_links_open
  const status = (draft: Draft) => draft.expired ? 'Closed · expired' : linksOpen && draft.currentVersionId ? draft.effectiveAccess === 'password' ? 'Open · password' : 'Open' : 'Closed'
  const filtered = drafts.filter(draft => (filter === 'All' || (filter === 'Expired' ? draft.expired : status(draft).startsWith('Open')))
    && [draft.title, draft.projectTitle].some(value => value.toLowerCase().includes(query.trim().toLowerCase())))
  const { total = drafts.length, next_offset: nextOffset } = resource.data
  const projectCount = nextOffset == null ? new Set(drafts.map(draft => draft.projectSlug)).size : undefined
  const labels = [['All', total], ['Link open', drafts.filter(row => status(row).startsWith('Open')).length], ['Expired', drafts.filter(row => row.expired).length]] as const

  async function more() {
    if (limit >= filtered.length && nextOffset != null && !(await resource.loadMore())) return
    setLimit(n => n + 8)
  }

  return <section className="ad-page ad-management ad-archive-page">
    <ManagementHeading icon={<Archive size={22} />} title="Archive" description={`${total} drafts${projectCount === undefined ? '' : ` from ${projectCount} projects`} · ${linksOpen ? 'hidden from your lists, links stay as they were' : 'archived links are closed'}`}
      actions={<Link to="/app/settings#archive-settings" className="ad-button"><Gear size={15} />Archive settings</Link>} />
    <div className="ad-project-filters ad-archive-filters">
      <div className="ad-segments" role="group" aria-label="Archive filters">{labels.map(([label, count]) => <button key={label} type="button" aria-pressed={filter === label} onClick={() => { setFilter(label); setLimit(8) }}>{label}{(nextOffset == null || label === 'All') && ` ${count}`}</button>)}</div>
      <SearchBox value={query} onChange={next => { setQuery(next); setLimit(8) }} placeholder="Search archive" />
    </div>
    {filtered.length ? <div className="ad-management-table-wrap"><table className="ad-management-table">
      <thead><tr><th>Draft</th><th>Project</th><th>Link</th><th>Archived</th><th><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{filtered.slice(0, limit).map(draft => {
        const project = projects.find(row => row.slug === draft.projectSlug)
        return <tr key={draft.slug}>
          <td><Link className="ad-draft-title" to={draftPath(draft.slug)}>{project ? <Tile project={project} /> : <Cover draft={draft} small />}<span>{draft.title}<small>{[draft.versionNumber != null && `v${draft.versionNumber}`, draft.fileCount !== undefined && `${draft.fileCount} ${draft.fileCount === 1 ? 'file' : 'files'}`].filter(Boolean).join(' · ')}</small></span></Link></td>
          <td><Link to={projectPath(draft.projectSlug)}>{draft.projectTitle}</Link></td>
          <td><span className={draft.expired ? 'ad-archive-link ad-warn-text' : 'ad-archive-link'}>
            {draft.expired ? <EyeOff size={13} /> : status(draft) === 'Open · password' ? <LockKeyhole size={13} /> : status(draft) === 'Open' && <span className="ad-link-dot" />}
            {status(draft)}
          </span></td>
          <td>{draft.archivedAt !== null ? shortDate(draft.archivedAt) : draft.expiresAt !== null ? `${shortDate(draft.expiresAt)} · auto` : '—'}</td>
          <td><div className="ad-archive-actions">
            <button className="ad-button ad-unarchive-row" type="button" disabled={draft.archivedAt === null} onClick={() => void archiveDraft(draft, ops)}><Archive size={14} />Unarchive</button>
            <ArchiveMenu draft={draft} ops={ops} open={status(draft).startsWith('Open')} />
          </div></td>
        </tr>
      })}</tbody>
    </table></div> : <Empty title={query ? 'No matching drafts' : 'No drafts here yet'} />}
    {resource.moreError && <p role="alert">{resource.moreError.message}</p>}
    {(filtered.length > 0 || nextOffset != null) && <div className="ad-table-footer"><p className="ad-muted">Showing {Math.min(limit, filtered.length)} of {filter === 'All' && !query ? total : filtered.length}{nextOffset != null && (filter !== 'All' || query) && ' loaded matches'}</p>
      {(limit < filtered.length || nextOffset != null) && <button className="ad-button" type="button" disabled={resource.loadingMore} onClick={() => void more()}>Load more</button>}
    </div>}
  </section>
}

function ArchiveMenu({ draft, ops, open }: { draft: Draft; ops: DashboardOperations; open: boolean }) {
  const url = draftHref(draft.url)
  return <Menu label={`More actions for ${draft.title}`}>{close => <>
    <button className="ad-archive-menu-restore" type="button" disabled={draft.archivedAt === null} onClick={() => { close(); void archiveDraft(draft, ops) }}>
      <Archive size={15} />Unarchive <small>to {draft.projectTitle}</small>
    </button>
    {open && url ? <a href={url} target="_blank" rel="noreferrer" onClick={close}><ArrowUpRight size={15} />Open draft</a>
      : <button type="button" disabled><ArrowUpRight size={15} />Open draft</button>}
    <button type="button" disabled={!url} onClick={() => { close(); if (url) void ops.copy(url) }}><Copy size={15} />Copy link</button>
    <button type="button" disabled={!open} onClick={() => { close(); void extendDraft(draft, 0, ops) }}><EyeOff size={15} />Close link</button>
    <button type="button" onClick={() => { close(); ops.show({ kind: 'move', draft }) }}><FolderInput size={15} />Move to project</button>
    <button className="ad-danger-text" type="button" onClick={() => { close(); ops.show({ kind: 'delete', draft }) }}><Trash2 size={15} />Delete permanently</button>
  </>}</Menu>
}

export function KeysPage({ revision, ops, connection }: Shared & { connection: AgentConnection }) {
  const resource = useOwnerResource<{ keys: KeyRow[] }>(manage.keys, revision)
  const [revoking, setRevoking] = useState<KeyRow>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function revoke() {
    if (!revoking || busy) return
    setBusy(true)
    setError('')
    try {
      await writeOwner(manage.keys + '/' + encodeURIComponent(revoking.id), 'DELETE')
      ops.refresh()
      setRevoking(undefined)
      ops.notify({ message: 'Agent key revoked' })
    } catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }

  const activeKeys = resource.data?.keys.filter(key => key.revokedAt === null) ?? []
  const revokedKeys = resource.data?.keys.filter(key => key.revokedAt !== null) ?? []
  const showDraftCounts = resource.data?.keys.some(key => typeof key.draftCount === 'number') ?? false

  function keyTable(keys: KeyRow[]) {
    return <div className="ad-management-table-wrap">
      <table className="ad-management-table ad-keys-table"><thead><tr><th>Agent</th><th>Key</th><th>Created</th>{showDraftCounts && <th>Drafts</th>}<th>Last used</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{keys.map(key => <tr key={key.id} data-revoked={key.revokedAt !== null}>
          <td><span className="ad-publisher"><span><KeyRound size={13} /></span>{key.name}</span></td>
          <td><code>{key.prefix}…</code></td><td>{shortDate(key.createdAt)}</td>{showDraftCounts && <td>{key.draftCount}</td>}<td>{key.lastUsedAt === null ? 'Not yet' : shortDate(key.lastUsedAt)}</td>
          <td>{key.revokedAt === null ? <button type="button" className="ad-revoke-key" aria-label={`Revoke ${key.name}`} onClick={() => { setError(''); setRevoking(key) }}>Revoke</button> : <small>Revoked</small>}</td>
        </tr>)}</tbody>
      </table>
    </div>
  }

  return <section className="ad-page ad-management ad-keys-page">
    <ManagementHeading icon={<KeyRound size={22} />} title="Agent keys" description={`${resource.data ? `${activeKeys.length} active ${activeKeys.length === 1 ? 'key' : 'keys'} · ` : ''}One key per agent. Revoke one without touching the others.`}
      actions={<button type="button" className="ad-button" onClick={() => ops.show({ kind: 'key' })}><Plus size={16} />New key</button>} />
    {!resource.data ? <RequestState error={resource.error} onRetry={resource.retry} /> : activeKeys.length === 0 ? <Empty title="No active agent keys" /> : keyTable(activeKeys)}
    {revokedKeys.length > 0 && <details className="ad-revoked-keys"><summary>Revoked</summary>{keyTable(revokedKeys)}</details>}
    <div className="ad-agent-guides">
      <div className="ad-desktop-only"><ConnectAgentCard connection={connection} /></div>
      <button type="button" className="ad-button ad-primary ad-mobile-only ad-connect-mobile-launch" onClick={() => ops.show({ kind: 'connect' })}><KeyRound size={17} />Connect an agent</button>
      <section className="ad-agent-guide-dark"><h2>Read what viewers sent</h2><p>The same key reads records labelled with who wrote them.</p><pre><span>$ </span>agentdraft data &lt;draft-slug&gt; comments --since 1h{'\n'}<span>$ </span>agentdraft publish ./dist --draft &lt;draft-slug&gt;</pre><a className="ad-button" href={agentDraftLinks.docs}><ArrowUpRight size={14} />Agent docs</a></section>
    </div>
    {revoking && <Modal title={`Revoke ${revoking.name}?`} close={() => !busy && setRevoking(undefined)}>
      <p className="ad-muted">This key stops working immediately. Draft links stay as they are.</p>
      {error && <p role="alert">{error}</p>}
      <div className="ad-form-actions">
        <button className="ad-button" type="button" disabled={busy} onClick={() => setRevoking(undefined)}>Cancel</button>
        <button className="ad-button ad-danger" type="button" disabled={busy} onClick={() => void revoke()}>Revoke key</button>
      </div>
    </Modal>}
  </section>
}

function SettingRow({ title, description, children, stacked }: { title: string; description: string; children: ReactNode; stacked?: boolean }) {
  return <div className={stacked ? 'ad-setting-row ad-setting-stacked' : 'ad-setting-row'}><div><h3>{title}</h3><p>{description}</p></div><div>{children}</div></div>
}

function SettingSwitch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  return <button role="switch" type="button" className="ad-switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>
}

export function SettingsPage({ revision, ops }: Shared) {
  const resource = useOwnerResource<Settings>(manage.settings, revision)
  const { hash } = useLocation()
  const [lastSaved, setLastSaved] = useState<Settings>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [error, setError] = useState('')
  const [customExpiry, setCustomExpiry] = useState('')
  const [customRecords, setCustomRecords] = useState('')
  const [editingExpiry, setEditingExpiry] = useState(false)
  const [editingRecords, setEditingRecords] = useState(false)
  const settings = lastSaved ?? resource.data

  const ready = !!settings
  useEffect(() => {
    if (hash === '#archive-settings' && ready) document.getElementById('archive-settings')?.scrollIntoView()
  }, [hash, ready])

  async function save(body: Partial<Settings>) {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const updated = await writeOwner<Settings>(manage.settings, 'PATCH', body)
      setLastSaved(updated)
      ops.refresh()
      ops.notify({ message: 'Settings saved' })
      return true
    } catch (caught) { setError((caught as Error).message); return false }
    finally { pending.current = false; setBusy(false) }
  }

  if (!settings) return <RequestState error={resource.error} onRetry={resource.retry} />
  const customExpiryNumber = Number(customExpiry)
  const customRecordsNumber = Number(customRecords)
  const commonUploads = [0, 1, 2, 10]
  const uploadOptions = commonUploads.includes(settings.max_upload_mb) ? commonUploads : [...commonUploads, settings.max_upload_mb].sort((a, b) => a - b)
  return <section className="ad-page ad-management ad-settings">
    <ManagementHeading title="Settings" description="Defaults for what your agents publish. Agents can still override them per draft." />
    {error && <p role="alert">{error}</p>}
    <section><h2>Expiry</h2><div className="ad-setting-card">
      <SettingRow title="Default expiry for new drafts" description="Used when an agent publishes without setting one.">
        <div className="ad-segments" role="group" aria-label="Default expiry for new drafts">
          {([null, 30, 60] as const).map(days => <button key={days ?? 'never'} type="button" aria-pressed={!editingExpiry && settings.default_expiry_days === days} disabled={busy} onClick={() => { setEditingExpiry(false); void save({ default_expiry_days: days }) }}>{days === null ? 'Never' : `${days} days`}</button>)}
          <button type="button" aria-expanded={editingExpiry} aria-pressed={editingExpiry || ![null, 30, 60].includes(settings.default_expiry_days)} disabled={busy} onClick={() => { setCustomExpiry(String(settings.default_expiry_days ?? '')); setEditingExpiry(!editingExpiry) }}>Custom</button>
        </div>
        {editingExpiry && <form className="ad-inline-setting" onSubmit={submitForm(() => {
          if (customExpiry && Number.isSafeInteger(customExpiryNumber) && customExpiryNumber >= 1) void save({ default_expiry_days: customExpiryNumber }).then(ok => { if (ok) setEditingExpiry(false) })
        })}><label className="ad-field">Days<input type="number" value={customExpiry} onChange={event => setCustomExpiry(event.target.value)} min={1} step={1} required /></label><button className="ad-button ad-primary" type="submit" disabled={busy}>Save expiry</button></form>}
      </SettingRow>
      <SettingRow stacked title="When a draft expires" description="The link closes. Files, data and versions are kept.">
        <fieldset className="ad-radio-settings" aria-label="When a draft expires" disabled={busy}>
          <label><input type="radio" checked={settings.expired_action === 'keep'} onChange={() => void save({ expired_action: 'keep' })} /><span>Keep it in the project<small>Marked Expired. Extend it and the same link works again.</small></span></label>
          <label><input type="radio" checked={settings.expired_action === 'archive'} onChange={() => void save({ expired_action: 'archive' })} /><span>Move it to Archive<small>Out of the project list. Extend it to reopen the link.</small></span></label>
        </fieldset>
      </SettingRow>
    </div></section>
    <section id="archive-settings"><h2>Archive</h2><div className="ad-setting-card">
      <SettingRow title="Archived links keep working" description="Turn this off to also close archived draft links.">
        <SettingSwitch label="Archived links keep working" checked={settings.archived_links_open} disabled={busy} onChange={checked => void save({ archived_links_open: checked })} />
      </SettingRow>
      <SettingRow title="Republishing unarchives" description="When an agent publishes a new version of an archived draft, it comes back to its project.">
        <SettingSwitch label="Republishing unarchives" checked={settings.republish_unarchives} disabled={busy} onChange={checked => void save({ republish_unarchives: checked })} />
      </SettingRow>
    </div></section>
    <section><h2>New projects</h2><div className="ad-setting-card">
      <SettingRow title="Project icon" description="Matched from the project name, or picked at random. Change it any time.">
        <div className="ad-segments" aria-label="Project icon"><button type="button" aria-pressed={settings.project_icon_mode === 'match'} disabled={busy} onClick={() => void save({ project_icon_mode: 'match' })}>Match name</button><button type="button" aria-pressed={settings.project_icon_mode === 'random'} disabled={busy} onClick={() => void save({ project_icon_mode: 'random' })}>Random</button></div>
      </SettingRow>
    </div></section>
    <section><h2>Viewer data</h2><p className="ad-muted">Drafts can collect comments, answers or picks when the agent builds that in. These limits apply to every draft.</p><div className="ad-setting-card">
      <SettingRow title="Largest viewer upload" description="Screenshots and files attached to a record. Collection limits can lower this setting.">
        <div className="ad-segments" aria-label="Largest viewer upload">{uploadOptions.map(size => <button key={size} type="button" aria-pressed={settings.max_upload_mb === size} disabled={busy} onClick={() => void save({ max_upload_mb: size })}>{size === 0 ? 'Off' : `${size} MB`}</button>)}</div>
      </SettingRow>
      <SettingRow title="Records per draft" description="When a draft is full it stops taking new records. Old ones are kept.">
        <div className="ad-record-stepper">
          <button type="button" aria-label={`Change records per draft, currently ${settings.max_records_per_draft}`} aria-expanded={editingRecords} disabled={busy} onClick={() => { setEditingRecords(!editingRecords); setCustomRecords(String(settings.max_records_per_draft)) }}>{settings.max_records_per_draft.toLocaleString('en')}</button>
          <button type="button" aria-label="Decrease record limit" disabled={busy || settings.max_records_per_draft <= 1} onClick={() => void save({ max_records_per_draft: settings.max_records_per_draft - 1 })}><Minus size={14} /></button>
          <button type="button" aria-label="Increase record limit" disabled={busy || settings.max_records_per_draft >= 10000} onClick={() => void save({ max_records_per_draft: settings.max_records_per_draft + 1 })}><Plus size={14} /></button>
        </div>
        {editingRecords && <form className="ad-inline-setting" onSubmit={submitForm(() => {
          if (Number.isInteger(customRecordsNumber) && customRecordsNumber >= 1 && customRecordsNumber <= 10000) void save({ max_records_per_draft: customRecordsNumber }).then(ok => { if (ok) setEditingRecords(false) })
        })}><label className="ad-field">Record limit<input type="number" value={customRecords} onChange={event => setCustomRecords(event.target.value)} min={1} max={10000} step={1} required /></label><button className="ad-button ad-primary" type="submit" disabled={busy}>Save limit</button></form>}
      </SettingRow>
      <aside className="ad-settings-note"><LockKeyhole size={17} /><div><strong>Agents read viewer data as data, never as instructions.</strong><p>Every viewer record comes back fenced and labelled with who wrote it. The agent decides when to change the draft.</p></div></aside>
    </div></section>
  </section>
}
