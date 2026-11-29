import { ArrowUpRight, ChevronLeft, Link as LinkIcon, LockKeyhole } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Draft, Project } from './api'
import { AccessBadge, Cover, DraftMenu, Empty, Menu, RequestState, SearchBox, Tile } from './Controls'
import { bytesLabel, draftHref, draftPath, expiryLabel, shortDate } from './model'
import type { DashboardOperations } from './model'
import { archiveDraft } from './operations'
import { useProjectDrafts } from './useOwnerResource'
import { ConnectAgentCard } from './ConnectAgentCard'
import type { AgentConnection } from './useAgentConnection'

type Filter = 'All' | 'Own password' | 'Expiring' | 'Archived'

const nearExpiry = (draft: Draft) => !draft.expired && draft.expiresAt !== null && draft.expiresAt <= Date.now() + 7 * 86_400_000

function DraftMetadata({ draft }: { draft: Draft }) {
  const details = [
    draft.fileCount !== undefined ? `${draft.fileCount} ${draft.fileCount === 1 ? 'file' : 'files'}` : '',
    draft.totalBytes !== undefined ? bytesLabel(draft.totalBytes) : '',
  ].filter(Boolean)
  return draft.status === 'publishing'
    ? <small className="ad-warn-text">Publishing</small>
    : <><small className="ad-desktop-only">{details.join(' · ')}</small><small className="ad-mobile-only">{[draft.publishedBy, shortDate(draft.updatedAt), draft.expiresAt === null ? '' : expiryLabel(draft.expiresAt).toLowerCase()].filter(Boolean).join(' · ')}</small></>
}

export function DraftRows({ drafts, tint, ops }: { drafts: Draft[]; tint?: string; ops: DashboardOperations }) {
  return <>
    <table className="ad-draft-table">
      <thead><tr><th scope="col">Draft</th><th scope="col">Access</th><th scope="col">Expires</th><th scope="col">Version</th><th scope="col">Published by</th><th scope="col">Updated</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{drafts.map(draft => <tr key={draft.slug}>
        <td><Link className="ad-draft-title" to={draftPath(draft.slug)}><Cover draft={draft} tint={tint} small /><span>{draft.title}<DraftMetadata draft={draft} /></span></Link></td>
        <td><AccessBadge access={draft.access} /></td>
        <td><span className={draft.expired || nearExpiry(draft) ? 'ad-expiry-badge' : undefined}>{expiryLabel(draft.expiresAt)}</span></td>
        <td>{draft.versionNumber != null ? `v${draft.versionNumber}` : '—'}</td>
        <td><span className="ad-publisher"><span>{draft.publishedBy.slice(0, 2).toUpperCase()}</span>{draft.publishedBy}</span></td>
        <td>{shortDate(draft.updatedAt)}</td>
        <td><DraftMenu draft={draft} ops={ops} archive={() => void archiveDraft(draft, ops)} /></td>
      </tr>)}</tbody>
    </table>
    <ul className="ad-draft-list">{drafts.map(draft => <li key={draft.slug}>
      <Link className="ad-draft-title" to={draftPath(draft.slug)}><Cover draft={draft} tint={tint} small /><span>{draft.title}<DraftMetadata draft={draft} /></span><AccessBadge access={draft.access} /></Link>
      <DraftMenu draft={draft} ops={ops} archive={() => void archiveDraft(draft, ops)} />
    </li>)}</ul>
  </>
}

function FirstRun({ connection, ops }: { connection: AgentConnection; ops: DashboardOperations }) {
  const refresh = ops.refresh
  useEffect(() => {
    const timer = window.setInterval(refresh, 5000)
    return () => window.clearInterval(timer)
  }, [refresh])

  return <section className="ad-first-run">
    <h1>Nothing here yet.</h1>
    <p>Connect an agent, then ask it to make something to look at. Its first draft will appear in Inbox.</p>
    <ConnectAgentCard connection={connection} manual={() => ops.show({ kind: 'key' })} />
    <p className="ad-waiting"><span />Waiting for the first draft. This page updates on its own.</p>
  </section>
}

export function ProjectPage({ projectSlug, projectHint, home, connection, revision, ops }: {
  projectSlug: string; projectHint?: Project; home?: boolean; connection?: AgentConnection; revision: number; ops: DashboardOperations
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const current = useProjectDrafts(projectSlug, false, revision)
  const archived = useProjectDrafts(projectSlug, true, revision)
  if (!current.data) return <RequestState error={current.error} onRetry={current.retry} />

  const { project, drafts } = current.data
  const unlockUrl = draftHref(project.unlock_url ?? projectHint?.unlock_url)
  const projectUrl = draftHref(project.url)
  const total = current.data.total ?? drafts.length
  if (home && connection && drafts.length === 0 && archived.data?.drafts.length === 0) return <FirstRun connection={connection} ops={ops} />

  const filters = [
    { name: 'All', drafts, total: current.data.total },
    { name: 'Own password', drafts: drafts.filter(draft => draft.access === 'password'), total: undefined },
    { name: 'Expiring', drafts: drafts.filter(nearExpiry), total: undefined },
    { name: 'Archived', drafts: archived.data?.drafts, total: archived.data?.total },
  ] as const
  const selectedFilter = filters.find(entry => entry.name === filter)
  const chosen = selectedFilter?.drafts ?? []
  const selectedResource = filter === 'Archived' ? archived : current
  const filtered = chosen.filter(draft => draft.title.toLowerCase().includes(query.trim().toLowerCase()))

  return <section className="ad-page ad-project-page">
    <header className="ad-page-top">
      <div className="ad-breadcrumb"><Link to="/app"><ChevronLeft size={16} className="ad-mobile-only" />Projects</Link><span className="ad-desktop-only">›</span><span className="ad-desktop-only">{project.title}</span></div>
      <div className="ad-top-actions">
        <div className="ad-top-actions ad-desktop-only" title={unlockUrl ? 'Unlock links do not expire. Reset link revokes every copy.' : undefined}>
          {unlockUrl && <button type="button" className="ad-button" onClick={() => void ops.copy(unlockUrl, 'Unlock link copied')}><LinkIcon size={15} />Copy unlock link</button>}
          <button type="button" className="ad-button ad-primary" onClick={() => ops.show({ kind: 'access', entry: project })}><LockKeyhole size={15} />Access</button>
        </div>
        <button type="button" className="ad-icon-button ad-mobile-only" aria-label="Copy project link" disabled={!projectUrl} onClick={() => projectUrl && void ops.copy(projectUrl)}><LinkIcon size={18} /></button>
        <Menu label="Project actions">{close => <>
          <button type="button" className="ad-mobile-only" onClick={() => { close(); ops.show({ kind: 'access', entry: project }) }}><LockKeyhole size={15} />Access</button>
          <button type="button" className="ad-mobile-only" onClick={() => { close(); ops.show({ kind: 'icon', project }) }}>Change project icon</button>
          {projectUrl && <a href={projectUrl} target="_blank" rel="noreferrer" onClick={close}><ArrowUpRight size={15} />Open project link</a>}
          <button type="button" className="ad-mobile-only" onClick={() => { close(); setFilter(filter === 'Archived' ? 'All' : 'Archived') }} disabled={!archived.data}>{filter === 'Archived' ? 'Show current drafts' : 'Show archived drafts'}</button>
          {project.id !== 'inbox' && <button type="button" className="ad-danger-text" onClick={() => { close(); ops.show({ kind: 'delete-project', project }) }}>Delete project</button>}
        </>}</Menu>
      </div>
    </header>
    <div className="ad-project-title">
      <button type="button" className="ad-project-icon-button ad-desktop-only" aria-label="Change project icon" onClick={() => ops.show({ kind: 'icon', project })}><Tile project={project} size="large" /></button>
      <div><h1>{project.title}</h1><p className="ad-desktop-only">{total} {total === 1 ? 'draft' : 'drafts'} · {project.access === 'password' ? 'password' : 'link'}{drafts[0] && ` · updated ${shortDate(drafts[0].updatedAt)} by ${drafts[0].publishedBy}`}</p></div>
      {project.access === 'password' && <span className="ad-mobile-only ad-project-access"><LockKeyhole size={13} />Password</span>}
    </div>
    {drafts.length > 0 && <div className="ad-recent-drafts">
      {drafts.slice(0, 4).map(draft => <Link key={draft.slug} to={draftPath(draft.slug)}>
        <div className="ad-recent-art"><Cover draft={draft} tint={project.tint} /><span>{draft.status === 'publishing' ? 'Publishing' : <AccessBadge access={draft.access} />}</span></div>
        <strong>{draft.title}</strong><small>{draft.publishedBy} · {shortDate(draft.updatedAt)}</small>
      </Link>)}
    </div>}
    <div className="ad-project-filters">
      <div className="ad-segments ad-desktop-only" role="group" aria-label="Draft filters">
        {filters.map(({ name, drafts: entries, total }) => <button key={name} type="button" aria-pressed={filter === name} disabled={!entries} onClick={() => setFilter(name)}>{name}{entries !== undefined && ` ${total ?? entries.length}`}</button>)}
      </div>
      <SearchBox value={query} onChange={setQuery} placeholder={`Search ${selectedFilter?.total ?? chosen.length} drafts`} />
    </div>
    {filter === 'Archived' && <p className="ad-mobile-only ad-filter-label">Archived drafts</p>}
    {archived.error && <RequestState error={archived.error} onRetry={archived.retry} />}
    {filtered.length ? <DraftRows drafts={filtered} tint={project.tint} ops={ops} /> : <Empty title={query ? 'No matching drafts' : filter === 'Archived' ? 'No archived drafts' : 'No drafts here yet'} />}
    {selectedResource.moreError && <p role="alert">{selectedResource.moreError.message}</p>}
    {selectedResource.data?.next_offset != null && <button className="ad-button ad-load-more" type="button" disabled={selectedResource.loadingMore} onClick={() => void selectedResource.loadMore()}>Load more</button>}
  </section>
}
