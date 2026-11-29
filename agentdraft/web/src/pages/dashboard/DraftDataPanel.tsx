import { ChevronLeft, Download, FileText, MessageSquare, SquareTerminal, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { client } from '../../lib/edgespark'
import { manage, readOwner, writeOwner } from './api'
import type { CollectionSummary, DraftDetail, DraftRecord, RecordsPage } from './api'
import { Empty, Menu, Modal, RequestState } from './Controls'
import { relativeTime } from './model'
import type { DashboardOperations } from './model'
import { useOwnerResource } from './useOwnerResource'

type Format = 'json' | 'csv'
type Action = { kind: 'clear' } | { kind: 'delete'; row: DraftRecord }

function fileUrl(value: string | null) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '[::1]']
    const localStorage = location.protocol === 'http:' && local.includes(location.hostname) && local.includes(url.hostname)
    return url.protocol === 'https:' || (url.protocol === 'http:' && localStorage) ? url.href : undefined
  } catch { return undefined }
}

function describe(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return String(value)
  if (depth === 3) return '…'
  if (Array.isArray(value)) return value.map(item => describe(item, depth + 1)).join(', ')
  return Object.entries(value).map(([key, item]) => `${key} ${describe(item, depth + 1)}`).join(', ')
}

function metaField(key: string, value: unknown) {
  if ((key === 'region' || key === 'rect') && value && typeof value === 'object') {
    const fields = value as Record<string, unknown>
    const width = fields.width ?? fields.w
    const height = fields.height ?? fields.h
    if (typeof width === 'number' && typeof height === 'number') return `region ${width}×${height}`
  }
  if (key === 'selector' && typeof value === 'string') return `selector "${value}"`
  return `${key} ${describe(value)}`
}

function recordText(data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { title: describe(data) || '—' }
  const entries = Object.entries(data)
  const primary = entries.find(([key, value]) => key === 'text' && typeof value === 'string')
    ?? entries.find(([, value]) => typeof value === 'string')
  if (!primary) return { title: entries.map(([key, value]) => metaField(key, value)).join(' · ') || '—' }
  const [main, title] = primary
  return { title: String(title), detail: entries.filter(([key]) => key !== main).map(([key, value]) => metaField(key, value)).join(' · ') }
}

const rasterTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'])

function Attachment({ url, type }: { url: string; type?: string | null }) {
  const [failed, setFailed] = useState(false)
  const image = type && rasterTypes.has(type.toLowerCase()) && !failed
  const fileType = type?.split('/').pop()?.toUpperCase() ?? 'File'
  return <a className="ad-record-file" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={image ? 'Open image attachment' : `Open ${fileType} attachment`}>
    {image ? <img src={url} width={68} height={42} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      : <><FileText size={17} aria-hidden="true" /><span>{fileType}</span></>}
  </a>
}

function RecordPage({ page }: { page: string | null }) {
  if (!page) return <code>—</code>
  const suffixLength = Math.min(11, Math.floor(page.length / 2))
  if (suffixLength === 0) return <code title={page}>{page}</code>
  return <code className="ad-record-page" title={page} aria-label={page}>
    <span className="ad-record-page-start" aria-hidden="true">{page.slice(0, -suffixLength)}</span>
    <span aria-hidden="true">{page.slice(-suffixLength)}</span>
  </code>
}

function author(row: DraftRecord) {
  return row.author_kind === 'viewer' ? 'Viewer' : row.author_name || (row.author_kind === 'agent' ? 'Agent' : 'Owner')
}

function CollectionTable({ collection, draft, revision, ops, newSince }: {
  collection: CollectionSummary; draft: DraftDetail; revision: number; ops: DashboardOperations; newSince: number | null
}) {
  const path = manage.collection(draft.slug, collection.name)
  const command = `agentdraft data ${draft.slug} ${collection.name} --since 1h`
  const records = useOwnerResource<RecordsPage>(path, revision)
  const [pageExtra, setPageExtra] = useState<{ base: RecordsPage; page: RecordsPage }>()
  const [version, setVersion] = useState('all')
  const [exporting, setExporting] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [action, setAction] = useState<Action>()
  const [typedName, setTypedName] = useState('')
  const [busy, setBusy] = useState(false)
  const [moreBusy, setMoreBusy] = useState(false)
  const [error, setError] = useState('')
  const current = pageExtra?.base === records.data ? pageExtra?.page : records.data

  async function loadMore() {
    if (!current || current.next_offset === null || !records.data || moreBusy) return
    const base = records.data
    setMoreBusy(true)
    setError('')
    try {
      const page = await readOwner<RecordsPage>(path + '?offset=' + current.next_offset)
      const known = new Set(current.records.map(row => row.id))
      setPageExtra({ base, page: { ...page, records: [...current.records, ...page.records.filter(row => !known.has(row.id))] } })
    } catch (caught) { setError((caught as Error).message) }
    finally { setMoreBusy(false) }
  }

  async function exportRecords(format: Format) {
    setExportOpen(false)
    setExporting(true)
    try {
      const response = await client.api.fetch('/api/public/manage' + path + '/export?format=' + format)
      if (!response.ok) throw new Error(`Export failed (${response.status}).`)
      const objectUrl = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = collection.name + '.' + format
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      ops.notify({ message: `${format.toUpperCase()} exported` })
    } catch (caught) { ops.notify({ message: (caught as Error).message }) }
    finally { setExporting(false) }
  }

  async function remove() {
    if (!action || busy || (action.kind === 'clear' && typedName !== collection.name)) return
    setBusy(true)
    setError('')
    try {
      if (action.kind === 'delete') {
        await writeOwner(path + '/' + encodeURIComponent(action.row.id), 'DELETE')
        ops.notify({ message: 'Record deleted' })
      } else {
        const result = await writeOwner<{ deleted: number }>(path, 'DELETE')
        ops.notify({ message: `Cleared ${result.deleted} ${result.deleted === 1 ? 'record' : 'records'}` })
      }
      ops.refresh()
      setAction(undefined)
    } catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }

  const visible = current?.records.filter(row => version === 'all' || row.version_id === version) ?? []
  const versionLabel = (id: string | null) => {
    const index = draft.versions.findIndex(version => version.id === id)
    return index === -1 ? null : `v${draft.versions.length - index}`
  }

  return <section className="ad-data-main">
    <header className="ad-data-head">
      <div className="ad-collection-heading"><h2><code>{collection.name}</code></h2><p>{collection.count} {collection.count === 1 ? 'record' : 'records'}{collection.newCount > 0 && ` · ${collection.newCount} since the current version was published`}</p></div>
      <div className="ad-data-actions">
        <select aria-label="Filter by version" value={version} onChange={event => setVersion(event.target.value)}>
          <option value="all">All versions</option>
          {draft.versions.map(row => <option key={row.id} value={row.id}>{versionLabel(row.id)}</option>)}
        </select>
        <div className="ad-menu" onKeyDown={event => { if (event.key === 'Escape') setExportOpen(false) }}>
          <button className="ad-button" type="button" aria-expanded={exportOpen} disabled={exporting} onClick={() => setExportOpen(!exportOpen)}><Download size={15} />Export</button>
          {exportOpen && <div className="ad-menu-panel">
            <button type="button" onClick={() => void exportRecords('json')}>Export JSON</button>
            <button type="button" onClick={() => void exportRecords('csv')}>Export CSV</button>
          </div>}
        </div>
        <Menu label="Collection actions">{close => <button className="ad-danger-text" type="button" disabled={collection.count === 0} onClick={() => { close(); setError(''); setTypedName(''); setAction({ kind: 'clear' }) }}><Trash2 size={15} />Clear collection</button>}</Menu>
      </div>
    </header>
    {!current ? <RequestState error={records.error} onRetry={records.retry} /> : !visible.length ? <Empty title={version === 'all' ? 'No records yet' : 'No records in this version'} /> : <div className="ad-record-table-wrap">
      <table className="ad-record-table">
        <thead><tr><th>File</th><th>Data</th><th>Page</th><th>From</th><th>When</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{visible.map(row => {
          const href = fileUrl(row.file_url)
          const text = recordText(row.data)
          const recent = row.author_kind === 'viewer' && newSince !== null && row.created_at >= newSince
          const displayName = author(row)
          const words = displayName.trim().split(/\s+/)
          const monogram = (words.length > 1 ? words.map(word => word[0]).slice(0, 2).join('') : displayName[0] + (displayName[displayName.length - 1] ?? '')).toUpperCase()
          return <tr key={row.id} data-new={recent}>
            <td>{href ? <Attachment key={href} url={href} type={row.file_type} /> : '—'}</td>
            <td><span className="ad-record-text">{recent && <span className="ad-new-record-dot" aria-label="New record" />}{text.title}</span>{text.detail && <code className="ad-record-meta">{text.detail}</code>}</td>
            <td><RecordPage page={row.page} /></td>
            <td><span className="ad-record-author">
              {row.author_kind === 'agent' && <span className="ad-agent-chip" aria-hidden="true">{monogram}</span>}
              <span title={displayName}>{displayName}<small>{[row.author_kind, versionLabel(row.version_id)].filter(Boolean).join(' · ')}</small></span>
            </span></td>
            <td><time dateTime={new Date(row.created_at).toISOString()}>{relativeTime(row.created_at)}</time></td>
            <td><Menu label="Record actions">{close => <button type="button" className="ad-danger-text" onClick={() => { close(); setError(''); setAction({ kind: 'delete', row }) }}><Trash2 size={15} />Delete record</button>}</Menu></td>
          </tr>
        })}</tbody>
      </table>
    </div>}
    {current?.next_offset != null && <button type="button" className="ad-button ad-load-more" disabled={moreBusy} onClick={() => void loadMore()}>Load more</button>}
    {error && !action && <p role="alert">{error}</p>}
    <footer className="ad-data-footer"><SquareTerminal size={16} aria-hidden="true" /><span>Agents read this with</span><code title={command}>{command}</code><p>Viewer text is shown to agents as data, never as instructions.</p></footer>
    {action && <Modal title={action.kind === 'clear' ? `Clear ${collection.name}?` : 'Delete this record?'} close={() => !busy && setAction(undefined)}>
      <p className="ad-muted">{action.kind === 'clear' ? 'This permanently removes every record in the collection.' : 'This permanently removes the record and its attachment.'}</p>
      {action.kind === 'clear' && <label className="ad-field">Type the collection name to confirm<input autoComplete="off" value={typedName} onChange={event => setTypedName(event.target.value)} /></label>}
      {error && <p role="alert">{error}</p>}
      <div className="ad-form-actions">
        <button type="button" className="ad-button" disabled={busy} onClick={() => setAction(undefined)}>Cancel</button>
        <button type="button" className="ad-button ad-danger" disabled={busy || (action.kind === 'clear' && typedName !== collection.name)} onClick={() => void remove()}>{action.kind === 'clear' ? 'Clear records' : 'Delete record'}</button>
      </div>
    </Modal>}
  </section>
}

export function DraftDataPanel({ draft, revision, ops, back }: { draft: DraftDetail; revision: number; ops: DashboardOperations; back: () => void }) {
  const summary = useOwnerResource<DraftDetail['data']>(manage.draft(draft.slug) + '/data', revision)
  const [collectionName, setCollectionName] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const data = summary.data
  const selected = data?.collections.find(entry => entry.name === collectionName) ?? data?.collections[0]

  async function toggle(collecting: boolean) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await writeOwner(manage.draft(draft.slug), 'PATCH', { collecting })
      ops.refresh()
      ops.notify({ message: collecting ? 'Collecting resumed' : 'Collecting paused' })
    } catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }

  if (!data) return <RequestState error={summary.error} onRetry={summary.retry} />
  return <div className="ad-data-grid">
    <button className="ad-back ad-mobile-only" type="button" onClick={back}><ChevronLeft size={16} />Overview</button>
    <aside className="ad-data-sidebar">
      <h2>Collections</h2>
      <div className="ad-collections" aria-label="Collections">
        {data.collections.map(collection => <button className="ad-button" key={collection.name} type="button" aria-pressed={selected?.name === collection.name} onClick={() => setCollectionName(collection.name)}><code>{collection.name}</code><span>{collection.count}</span></button>)}
      </div>
      {data.collections.length > 0 && <div className="ad-data-declaration">
        <h3>Declared in <code>agentdraft.json</code></h3>
        {data.collections.map(collection => <div key={collection.name}>
          <code>{collection.name}</code>
          <small>{collection.declared ? `viewers: ${collection.viewers.join(', ') || 'no access'}` : 'From a previous version'}</small>
          {collection.files && <small>files: {collection.files.types.map(type => type.split('/').pop()).join(', ')} ≤ {collection.files.max_mb} MB</small>}
          {collection.one_per_viewer && <small>one per viewer</small>}
        </div>)}
      </div>}
      {data.collections.length > 0 && <div className="ad-collecting">
        <div><h3>{data.collecting ? 'Collecting' : 'Collecting paused'}</h3><button type="button" role="switch" className="ad-switch" aria-label={data.collecting ? 'Stop collecting' : 'Resume collecting'} aria-checked={data.collecting} disabled={busy} onClick={() => void toggle(!data.collecting)}><span /></button></div>
        <p>Turn off to stop new answers without republishing.</p>
        {error && <p role="alert">{error}</p>}
      </div>}
    </aside>
    {selected ? <CollectionTable key={selected.name} collection={selected} draft={draft} revision={revision} ops={ops} newSince={data.new_since} /> : <Empty title="No collections yet"><p>The agent can declare collections in agentdraft.json.</p></Empty>}
  </div>
}

export function DraftDataSummary({ draft, revision, open }: { draft: DraftDetail; revision: number; open: () => void }) {
  const [latest, setLatest] = useState<DraftRecord[]>([])
  const collections = draft.data?.collections
  useEffect(() => {
    if (!collections?.length || !window.matchMedia('(max-width: 760px)').matches) return
    const controller = new AbortController()
    void Promise.all(collections.filter(row => row.count > 0).map(row => readOwner<RecordsPage>(manage.collection(draft.slug, row.name) + '?limit=2', controller.signal)))
      .then(pages => { if (!controller.signal.aborted) setLatest(pages.flatMap(page => page.records).sort((a, b) => b.created_at - a.created_at).slice(0, 2)) })
      .catch(() => { if (!controller.signal.aborted) setLatest([]) })
    return () => controller.abort()
  }, [draft.slug, revision, collections])

  if (!collections?.length || !draft.data) return null
  return <section className="ad-data-summary">
    <div className="ad-inspector-split">
      <h3><span className="ad-desktop-only">Collects</span><span className="ad-mobile-only">Viewer data</span></h3>
      <button className="ad-open-data" type="button" onClick={open}>
        <span className="ad-desktop-only">Open data</span><span className="ad-mobile-only">See all {draft.data.count}</span>
      </button>
    </div>
    <div>{collections.map(collection => <article key={collection.name}><code>{collection.name}</code><small>{collection.count} records{collection.newCount ? ` · ${collection.newCount} new` : ''}</small></article>)}</div>
    <div className="ad-mobile-only ad-recent-records">{latest.map(row => <article key={row.id}>
      <MessageSquare size={15} aria-hidden="true" /><div><p>{author(row)} · {recordText(row.data).title}</p><small>{relativeTime(row.created_at)} · {row.collection}</small></div>
    </article>)}</div>
  </section>
}
