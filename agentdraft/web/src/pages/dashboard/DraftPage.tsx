import { Archive, ArrowUpRight, ChevronDown, ChevronLeft, Clock, FolderInput, Link as LinkIcon, LockKeyhole, Timer, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { manage, writeOwner } from './api'
import type { DraftDetail, Project } from './api'
import { AccessBadge, CopyField, Cover, DraftMenu, Empty, RequestState, Tile } from './Controls'
import { bytesLabel, daysRemaining, draftHref, expiryLabel, maskedDraftUrl, projectPath, shortDate } from './model'
import type { DashboardOperations } from './model'
import { archiveDraft, extendDraft } from './operations'
import { DraftDataPanel, DraftDataSummary } from './DraftDataPanel'

type DraftResource = { data?: DraftDetail; error?: Error; retry: () => void }

export function DraftPage({ projects, resource, revision, archivedOpen, ops }: { projects: Project[]; resource: DraftResource; revision: number; archivedOpen: boolean; ops: DashboardOperations }) {
  if (!resource.data) return <RequestState error={resource.error} onRetry={resource.retry} />
  const project = projects.find(row => row.slug === resource.data?.projectSlug)
  return <DraftOverview key={resource.data.slug} draft={resource.data} project={project} revision={revision} archivedOpen={archivedOpen} ops={ops} />
}

function DraftOverview({ draft, project, revision, archivedOpen, ops }: { draft: DraftDetail; project?: Project; revision: number; archivedOpen: boolean; ops: DashboardOperations }) {
  const [params, setParams] = useSearchParams()
  const view = params.get('view')
  const tab = view === 'data' || view === 'versions' ? view : 'overview'
  const setTab = (next: 'overview' | 'data' | 'versions') => setParams(next === 'overview' ? {} : { view: next }, { preventScrollReset: true })
  const [preview, setPreview] = useState<'phone' | 'desktop'>('phone')
  const [rollingBack, setRollingBack] = useState(false)
  const url = draftHref(draft.url)
  const unlockUrl = draftHref(draft.unlock_url)
  const openUrl = draft.expired || !draft.currentVersionId || (draft.archived && !archivedOpen) ? undefined : url
  const version = draft.versions.find(row => row.id === draft.currentVersionId)
  const versionLabel = (index: number) => `v${draft.versions.length - index}`
  const metadata = [
    draft.versionNumber != null ? `v${draft.versionNumber}` : version ? versionLabel(draft.versions.indexOf(version)) : 'Publishing',
    draft.publishedBy && `published by ${draft.publishedBy}`,
    shortDate(draft.updatedAt),
    version && `${version.fileCount} ${version.fileCount === 1 ? 'file' : 'files'}`,
    version && bytesLabel(version.totalBytes),
    draft.expiresAt !== null && expiryLabel(draft.expiresAt).toLowerCase(),
  ].filter(Boolean)

  const duration = draft.expiresAt === null ? null : Math.max(1, daysRemaining(draft.expiresAt))
  const durationOptions = Array.from(new Set([7, 30, 60, ...(duration === null ? [] : [duration])])).sort((a, b) => a - b)
  const projectAccess = project?.access ?? (draft.access === 'inherit' ? draft.effectiveAccess : undefined)
  const accessHelper = [
    projectAccess === 'password' ? `${draft.projectTitle} has a password.` : projectAccess === 'link' ? `${draft.projectTitle} is open to anyone with its link.` : '',
    draft.access === 'inherit'
      ? projectAccess === 'password' ? 'The project unlock link opens this draft too.' : 'This draft follows project access.'
      : draft.access === 'password' ? 'This draft uses its own password.' : 'Anyone with this draft link can open it.',
    draft.access !== 'inherit' && projectAccess === 'password' ? 'The project unlock link applies to drafts that inherit access.' : '',
  ].filter(Boolean).join(' ')

  async function rollback(versionId: string) {
    setRollingBack(true)
    try {
      await writeOwner(manage.draft(draft.slug) + '/rollback', 'POST', { version_id: versionId })
      ops.refresh()
      ops.notify({ message: 'Version restored' })
    } catch (error) { ops.notify({ message: (error as Error).message }) }
    finally { setRollingBack(false) }
  }

  function openAction() {
    return openUrl
      ? <a className="ad-button ad-open" href={openUrl} target="_blank" rel="noreferrer"><ArrowUpRight size={16} />Open</a>
      : <button type="button" className="ad-button ad-open" disabled><ArrowUpRight size={16} />Open</button>
  }

  return <article className="ad-draft-page">
    <header className="ad-page ad-draft-head">
      <div className="ad-page-top">
        <div className="ad-breadcrumb">
          <Link to="/app" className="ad-desktop-only">Projects</Link><span className="ad-desktop-only">›</span>
          <Link to={projectPath(draft.projectSlug)}><ChevronLeft size={16} className="ad-mobile-only" />{project && <span className="ad-mobile-only"><Tile project={project} /></span>}{draft.projectTitle}</Link>
          <span className="ad-desktop-only">›</span><span className="ad-desktop-only">{draft.title}</span>
        </div>
        <div className="ad-top-actions ad-desktop-only">
          {openAction()}
          <button type="button" className="ad-button" disabled={!url} onClick={() => url && void ops.copy(url)}><LinkIcon size={15} />Copy link</button>
          {draft.expired
            ? <button type="button" className="ad-button ad-primary" onClick={() => ops.show({ kind: 'expiry', draft })}>Extend and reopen</button>
            : unlockUrl && <button type="button" className="ad-button ad-primary" onClick={() => void ops.copy(unlockUrl, 'Unlock link copied')}><LockKeyhole size={15} />Copy unlock link</button>}
        </div>
        <div className="ad-mobile-only"><DraftMenu draft={draft} ops={ops} archivedOpen={archivedOpen} archive={() => void archiveDraft(draft, ops)} /></div>
      </div>
      <div className="ad-draft-heading">
        <div className="ad-desktop-only"><Cover draft={draft} tint={project?.tint} small /></div>
        <div><h1>{draft.title}</h1><p>{metadata.join(' · ')}</p></div>
      </div>
      <div className="ad-draft-tabs ad-desktop-only" aria-label="Draft views">
        <button type="button" aria-pressed={tab === 'overview'} onClick={() => setTab('overview')}>Overview</button>
        <button type="button" aria-pressed={tab === 'data'} onClick={() => setTab('data')}>Data {draft.data?.newCount ? <small>{draft.data.newCount} new</small> : null}</button>
        <button type="button" aria-pressed={tab === 'versions'} onClick={() => setTab('versions')}>Versions <small>{draft.versions.length}</small></button>
      </div>
    </header>
    {draft.expired && <section className="ad-expired-banner">
      <Timer size={20} /><div><strong>Link closed{draft.expiresAt !== null && ` · expired ${shortDate(draft.expiresAt)}`}</strong><p>Viewers see the same page as a link that never existed. Files, records, and versions are kept.</p></div>
      <div className="ad-segments">
        <button type="button" onClick={() => void extendDraft(draft, 7, ops)}>7 days</button>
        <button type="button" onClick={() => void extendDraft(draft, 30, ops)}>30 days</button>
        <button type="button" onClick={() => void extendDraft(draft, null, ops)}>Never</button>
      </div>
    </section>}
    {tab === 'data' ? <DraftDataPanel draft={draft} revision={revision} ops={ops} back={() => setTab('overview')} />
      : tab === 'versions' ? <section className="ad-versions ad-page">
      <h2>Versions</h2>
      {draft.versions.length ? <ol>{draft.versions.map((row, index) => <li key={row.id}>
        <div><strong>{versionLabel(index)}</strong><p>{[row.publishedBy, shortDate(row.committedAt ?? row.createdAt), `${row.fileCount} files`, bytesLabel(row.totalBytes), row.note].filter(Boolean).join(' · ')}</p></div>
        {row.id === draft.currentVersionId ? <span>Current</span> : <button type="button" className="ad-button" disabled={rollingBack || row.status !== 'ready'} onClick={() => void rollback(row.id)}>Roll back to {versionLabel(index)}</button>}
      </li>)}</ol> : <Empty title="No versions yet" />}
    </section> : <div className="ad-draft-grid">
      <section className="ad-preview">
        <div className="ad-segments ad-desktop-only">
          <button type="button" aria-pressed={preview === 'phone'} onClick={() => setPreview('phone')}>Phone</button>
          <button type="button" aria-pressed={preview === 'desktop'} onClick={() => setPreview('desktop')}>Desktop</button>
        </div>
        <div className={`ad-preview-frame ${preview} ${draft.expired ? 'ad-preview-expired' : ''}`}>
          {openUrl && draft.effectiveAccess === 'link'
            ? <iframe key={draft.currentVersionId} src={openUrl} title={`Preview of ${draft.title}`} sandbox="" referrerPolicy="no-referrer" tabIndex={-1} />
            : <Cover draft={draft} tint={project?.tint} />}
        </div>
      </section>
      <div className="ad-mobile-only ad-mobile-draft-actions">
        {openAction()}<button className="ad-button" type="button" disabled={!url} onClick={() => {
          if (unlockUrl ?? url) void ops.copy((unlockUrl ?? url)!, 'Share link copied')
        }}><LinkIcon size={17} />Share</button>
      </div>
      <aside className="ad-inspector">
        <section className="ad-desktop-only">
          <h3>Links</h3>
          <CopyField value={url} displayValue={maskedDraftUrl(url)} label="Copy draft link" onCopy={value => void ops.copy(value)} />
          {unlockUrl && <><CopyField value={unlockUrl} displayValue={`Unlock · ${maskedDraftUrl(unlockUrl)}`} label="Copy draft unlock link" onCopy={value => void ops.copy(value, 'Unlock link copied')} />
            <p className="ad-help">Unlock links do not expire. Reset link revokes every copy.</p></>}
        </section>
        <section className="ad-inspector-access">
          <div className="ad-desktop-only"><h3>Access</h3><div className="ad-segments ad-access-segments">
            <button type="button" aria-pressed={draft.access === 'inherit'} onClick={() => ops.show({ kind: 'access', entry: draft })}>Project</button>
            <button type="button" aria-pressed={draft.access === 'link'} onClick={() => ops.show({ kind: 'access', entry: draft })}>Anyone with link</button>
            <button type="button" aria-pressed={draft.access === 'password'} onClick={() => ops.show({ kind: 'access', entry: draft })}>Own password</button>
          </div><p>{accessHelper}</p></div>
          <button type="button" className="ad-mobile-only ad-inspector-row" onClick={() => ops.show({ kind: 'access', entry: draft })}><LockKeyhole size={17} />Access <AccessBadge access={draft.access} /></button>
        </section>
        <section className="ad-inspector-expiry">
          <div className="ad-desktop-only ad-inspector-split">
            <div><h3>{draft.expiresAt === null ? 'Never expires' : `${draft.expired ? 'Expired' : 'Expires'} ${shortDate(draft.expiresAt)}`}</h3><p>Files and data are kept.</p></div>
            {draft.expired
              ? <button className="ad-button" type="button" onClick={() => ops.show({ kind: 'expiry', draft })}>Extend</button>
              : <span className="ad-expiry-select">
                <select aria-label="Expiry duration" value={duration ?? 'never'} onChange={event => void extendDraft(draft, event.target.value === 'never' ? null : Number(event.target.value), ops)}>
                  {durationOptions.map(days => <option key={days} value={days}>{days} {days === 1 ? 'day' : 'days'}</option>)}
                  <option value="never">Never</option>
                </select>
                <ChevronDown size={13} aria-hidden="true" />
              </span>}
          </div>
          <button type="button" className="ad-mobile-only ad-inspector-row" onClick={() => ops.show({ kind: 'expiry', draft })}><Clock size={17} />Expires <span>{draft.expiresAt === null ? 'Never' : shortDate(draft.expiresAt)}</span></button>
        </section>
        <DraftDataSummary draft={draft} revision={revision} open={() => setTab('data')} />
        <div className="ad-inspector-actions ad-desktop-only">
          <button type="button" onClick={() => ops.show({ kind: 'move', draft })}><FolderInput size={17} />Move to project</button>
          <button type="button" aria-label={draft.archivedAt !== null ? 'Unarchive' : 'Archive'} aria-describedby={draft.archivedAt === null ? 'archive-link-behavior' : undefined} onClick={() => void archiveDraft(draft, ops)}><Archive size={17} />{draft.archivedAt !== null ? 'Unarchive' : 'Archive'}{draft.archivedAt === null && <small id="archive-link-behavior">{archivedOpen ? 'link keeps working' : 'closes the link'}</small>}</button>
          <button type="button" className="ad-danger-text" onClick={() => ops.show({ kind: 'delete', draft })}><Trash2 size={17} />Delete draft</button>
        </div>
      </aside>
    </div>}
  </article>
}
