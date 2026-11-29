import type { FormEvent } from 'react'
import type { Draft, Project } from './api'

export const projectPath = (slug: string) => `/app/p/${encodeURIComponent(slug)}`
export const draftPath = (slug: string) => `/app/d/${encodeURIComponent(slug)}`
export const shortDate = (time: number) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(time)

export const daysRemaining = (time: number) => Math.ceil((time - Date.now()) / 86_400_000)

export function expiryLabel(time: number | null) {
  if (time === null) return 'Never'
  const days = daysRemaining(time)
  if (time <= Date.now()) return `Expired ${shortDate(time)}`
  if (days === 1) return 'In 1 day'
  return `In ${days} days`
}

export function relativeTime(time: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`
  return shortDate(time)
}

export function bytesLabel(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export function draftHref(value: string | null | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin === window.location.origin && /^\/api\/public\/[dp]\//.test(url.pathname)) return url.href
  } catch {
    return undefined
  }
}

export function maskedDraftUrl(value: string | undefined) {
  if (!value) return undefined
  const url = new URL(value)
  const [, , , section, slug] = url.pathname.split('/')
  const compact = slug && slug.length > 17 ? slug.slice(0, 10) + '…' + slug.slice(-5) : slug
  return `…/${section}/${compact}/${url.searchParams.has('k') ? '?k=…' : ''}`
}

export type DialogState =
  | { kind: 'project'; moving?: Draft }
  | { kind: 'icon'; project: Project }
  | { kind: 'access'; entry: Project | Draft }
  | { kind: 'expiry'; draft: Draft }
  | { kind: 'move'; draft: Draft; selected?: Project }
  | { kind: 'delete'; draft: Draft }
  | { kind: 'delete-project'; project: Project }
  | { kind: 'key' }
  | { kind: 'connect' }
  | { kind: 'created-key'; plaintext: string; name: string }
  | { kind: 'password-shown'; title: string; password: string; url: string; after?: DialogState }

export type Toast = { message: string; undo?: () => Promise<void> }

export interface DashboardOperations {
  refresh: () => void
  show: (dialog: DialogState) => void
  notify: (toast: Toast) => void
  copy: (text: string, message?: string) => Promise<void>
}

export function submitForm(action: () => void) {
  return (event: FormEvent) => { event.preventDefault(); action() }
}
