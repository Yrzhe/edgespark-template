import { Archive, ArrowUpRight, Copy, CornerDownRight, Ellipsis, FileText, Folder, Inbox, Link as LinkIcon, LockKeyhole, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Access, Draft, Project } from './api'
import { draftHref, draftPath } from './model'
import type { DashboardOperations } from './model'

import ProjectGlyph from './ProjectGlyph'

function tileInk(tint: string | undefined) {
  if (!tint || !/^#[a-f0-9]{6}$/i.test(tint)) return undefined
  const channels = tint.slice(1).match(/../g)?.map(hex => {
    const level = Number.parseInt(hex, 16) / 255
    return level <= .04045 ? level / 12.92 : ((level + .055) / 1.055) ** 2.4
  })
  if (!channels) return undefined
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2] > .18 ? '#0f1611' : '#ffffff'
}

export function Tile({ project, size }: { project: Pick<Project, 'icon' | 'tint'>; size?: 'large' }) {
  return (
    <span className={`ad-tile ${size ?? ''}`} style={{ backgroundColor: project.tint, color: tileInk(project.tint) }} aria-hidden="true">
      {project.icon === 'inbox' ? <Inbox /> : <ProjectGlyph name={project.icon} />}
    </span>
  )
}

export function SearchBox({ value, onChange, placeholder, inputRef, shortcut }: {
  value: string; onChange: (value: string) => void; placeholder: string; inputRef?: React.Ref<HTMLInputElement>; shortcut?: boolean
}) {
  return (
    <label className="ad-search"><Search size={15} aria-hidden="true" />
      <input type="search" ref={inputRef} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {shortcut && <kbd aria-hidden="true">⌘K</kbd>}
    </label>
  )
}

export function AccessBadge({ access }: { access: Access }) {
  const Icon = access === 'inherit' ? CornerDownRight : access === 'password' ? LockKeyhole : LinkIcon
  return <span className="ad-access-badge"><Icon size={13} aria-hidden="true" /><span>{access === 'inherit' ? 'Project' : access === 'password' ? 'Own password' : 'Anyone with link'}</span></span>
}

export function CopyField({ value, label, onCopy, displayValue }: { value?: string; label: string; displayValue?: string; onCopy: (value: string) => void }) {
  return <div className="ad-copy-field">
    <code title={displayValue ?? value}>{displayValue ?? value ?? 'Unavailable'}</code>
    <button type="button" className="ad-icon-button" aria-label={label} title={label} disabled={!value} onClick={() => value && onCopy(value)}><Copy size={15} /></button>
  </div>
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="ad-empty"><FileText size={23} aria-hidden="true" /><h2>{title}</h2>{children}</div>
}

export function RequestState({ error, onRetry }: { error?: Error; onRetry?: () => void }) {
  return error
    ? <div className="ad-request" role="alert"><p>{error.message}</p>{onRetry && <button type="button" className="ad-button" onClick={onRetry}>Retry</button>}</div>
    : <div className="ad-request" role="status">Loading…</div>
}

export function Modal({ title, children, close, sheet, placement }: {
  title: string; children: ReactNode; close: () => void; sheet?: boolean; placement?: 'icon' | 'access'
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className={`ad-dialog ${sheet ? 'ad-sheet-dialog' : ''}`} data-placement={placement} aria-label={title} onCancel={(event) => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div className="ad-dialog-content">
      <div className="ad-dialog-header"><h2>{title}</h2><button type="button" className="ad-icon-button" aria-label="Close dialog" onClick={close}><X size={18} /></button></div>
      {children}
    </div>
  </dialog>
}

export function Menu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return <div className="ad-menu" ref={root} onKeyDown={event => { if (event.key === 'Escape' && open) close() }}>
    <button type="button" ref={trigger} className="ad-icon-button" aria-label={label} onClick={() => setOpen(!open)} aria-expanded={open}><Ellipsis size={18} /></button>
    {open && <div className="ad-menu-panel">{children(close)}</div>}
  </div>
}

export function Cover({ draft, tint, small = false }: { draft: Draft; tint?: string; small?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = draftHref(draft.cover)
  return <div aria-hidden="true" className={`ad-cover ${small ? 'ad-cover-tiny' : ''}`} style={{ backgroundColor: tint, color: tileInk(tint) }}>
    {src && failed !== src ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} /> : <span>{Array.from(draft.title)[0]?.toUpperCase()}</span>}
  </div>
}

export function DraftMenu({ draft, ops, archive, archivedOpen = true }: { draft: Draft; ops: DashboardOperations; archive: () => void; archivedOpen?: boolean }) {
  const url = draftHref(draft.url)
  return <Menu label={`More actions for ${draft.title}`}>{close => <>
    <Link to={draftPath(draft.slug)} onClick={close}><FileText size={15} />Overview</Link>
    {url && !draft.expired && (!draft.archived || archivedOpen) && draft.status !== 'publishing'
      ? <a href={url} target="_blank" rel="noreferrer" onClick={close}><ArrowUpRight size={15} />Open</a>
      : <button type="button" disabled><ArrowUpRight size={15} />Open</button>}
    <button type="button" disabled={!url} onClick={() => { close(); if (url) void ops.copy(url) }}><Copy size={15} />Copy link</button>
    <button type="button" onClick={() => { close(); ops.show({ kind: 'access', entry: draft }) }}><LockKeyhole size={15} />Access</button>
    <button type="button" onClick={() => { close(); ops.show({ kind: 'move', draft }) }}><Folder size={15} />Move to project</button>
    <button type="button" disabled={draft.expired && draft.archived && draft.archivedAt === null} onClick={() => { close(); archive() }}><Archive size={15} />{draft.archivedAt !== null ? 'Unarchive' : 'Archive'}</button>
    <button type="button" className="ad-danger-text" onClick={() => { close(); ops.show({ kind: 'delete', draft }) }}>Delete draft</button>
  </>}</Menu>
}

export function FormActions({ close, label, disabled, danger = false }: { close: () => void; label: string; disabled?: boolean; danger?: boolean }) {
  return <div className="ad-form-actions"><button type="button" className="ad-button" onClick={close}>Cancel</button><button className={`ad-button ${danger ? 'ad-danger' : 'ad-primary'}`} type="submit" disabled={disabled}>{label}</button></div>
}

