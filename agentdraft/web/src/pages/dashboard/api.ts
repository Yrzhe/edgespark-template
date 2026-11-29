import { client } from '../../lib/edgespark'

export type Access = 'inherit' | 'link' | 'password'
export type IconMode = 'match' | 'random' | 'manual'

export interface Project {
  id: string
  slug: string
  title: string
  access: Exclude<Access, 'inherit'>
  icon: string
  tint: string
  iconMode?: IconMode
  url: string
  unlock_url?: string | null
  draftCount?: number
}

export interface Draft {
  slug: string
  title: string
  projectSlug: string
  projectTitle: string
  access: Access
  effectiveAccess: Exclude<Access, 'inherit'>
  currentVersionId: string | null
  publishedBy: string
  status: 'active' | 'expired' | 'archived' | 'publishing'
  expired: boolean
  archived: boolean
  archivedAt: number | null
  expiresAt: number | null
  updatedAt: number
  cover: string | null
  url: string
  unlock_url?: string | null
  versionNumber: number | null
  fileCount?: number
  totalBytes?: number
}

export interface DraftList {
  drafts: Draft[]
  next_offset?: number | null
  total?: number
}

export type ProjectDrafts = DraftList & { project: Project }

export interface Version {
  id: string
  status: 'building' | 'ready'
  note: string | null
  createdAt: number
  committedAt: number | null
  publishedBy: string
  fileCount: number
  totalBytes: number
}

export interface CollectionSummary {
  name: string
  count: number
  newCount: number
  declared: boolean
  viewers: ('add' | 'read')[]
  files?: { types: string[]; max_mb: number } | null
  one_per_viewer?: boolean
}

export interface DataSummary {
  collections: CollectionSummary[]
  count: number
  newCount: number
  new_since: number | null
  collecting: boolean
}

export interface DraftRecord {
  id: string
  collection: string
  version_id: string | null
  page: string | null
  data: unknown
  author_kind: 'owner' | 'agent' | 'viewer'
  author_name: string | null
  created_at: number
  file_url: string | null
  file_type?: string | null
}

export interface RecordsPage {
  records: DraftRecord[]
  next_offset: number | null
}

export interface ViewerActivity {
  total: number
  since: number
  drafts: { slug: string; title: string; project: { slug: string; title: string }; newCount: number; lastAt: number }[]
}

export interface DraftDetail extends Draft {
  versions: Version[]
  data: DataSummary
  collecting: boolean
}

export interface KeyRow {
  id: string
  name: string
  prefix: string
  createdAt: number
  lastUsedAt: number | null
  revokedAt: number | null
  draftCount?: number
}

export interface Settings {
  default_expiry_days: number | null
  expired_action: 'keep' | 'archive'
  archived_links_open: boolean
  republish_unarchives: boolean
  project_icon_mode: 'match' | 'random'
  max_upload_mb: number
  max_records_per_draft: number
}

export interface IconResults {
  icons: string[]
  suggestions?: string[]
}

export const manage = {
  projects: '/projects',
  project: (slug: string) => `/projects/${encodeURIComponent(slug)}`,
  projectDrafts: (slug: string, archived = false, offset = 0) =>
    `/projects/${encodeURIComponent(slug)}/drafts?${new URLSearchParams({ archived: String(archived), offset: String(offset) })}`,
  draft: (slug: string) => `/drafts/${encodeURIComponent(slug)}`,
  keys: '/keys',
  settings: '/settings',
  archive: '/archive',
  activity: '/activity',
  connectCodes: '/connect-codes',
  connectCode: (id: string) => `/connect-codes/${encodeURIComponent(id)}`,
  collection: (slug: string, name: string) => `/drafts/${encodeURIComponent(slug)}/data/${encodeURIComponent(name)}`,
}

export class RequestError extends Error {
  constructor(readonly status: number, message: string, readonly draftCount?: number) {
    super(message)
  }
}

export async function readResponse<T>(res: Response): Promise<T> {
  if (res.ok && res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) {
    const message = data?.error?.message ?? data?.message
    const count = typeof data?.draftCount === 'number' ? data.draftCount : undefined
    throw new RequestError(res.ok ? 502 : res.status, typeof message === 'string' ? message : `Request failed (${res.status}).`, count)
  }
  return data as T
}

let token: { value: string; expires: number } | undefined
let minting: Promise<string> | undefined
let sessionGeneration = 0

export function clearOwnerToken() {
  token = undefined
  minting = undefined
  sessionGeneration += 1
}

function ownerToken(): Promise<string> {
  if (token && token.expires > Date.now()) return Promise.resolve(token.value)
  if (minting) return minting
  const generation = sessionGeneration
  const request = client.api.fetch('/api/me/token')
    .then(readResponse<{ token: string; expiresInSec: number }>)
    .then((result) => {
      if (generation !== sessionGeneration) throw new RequestError(401, 'Your session changed. Sign in again.')
      if (!result.token) throw new RequestError(502, 'The management token was missing.')
      token = { value: result.token, expires: Date.now() + (result.expiresInSec - 15) * 1000 }
      return result.token
    })
    .finally(() => {
      if (minting === request) minting = undefined
    })
  minting = request
  return request
}

export function readOwner<T>(path: string, signal?: AbortSignal) {
  return client.api.fetch('/api/public/manage' + path, { signal }).then(readResponse<T>)
}

export async function readAllProjectDrafts(slug: string, signal: AbortSignal) {
  const drafts: Draft[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const page: ProjectDrafts = await readOwner(manage.projectDrafts(slug, false, offset), signal)
    drafts.push(...page.drafts)
    offset = page.next_offset ?? null
  }
  return drafts
}

export async function writeOwner<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: object) {
  const send = (value: string) => client.api.fetch('/api/public/manage' + path, {
    method,
    headers: {
      Authorization: `Bearer ${value}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

  const generation = sessionGeneration
  const bearer = await ownerToken()
  let response = await send(bearer)
  if (response.status === 401 && generation === sessionGeneration) {
    if (token?.value === bearer) token = undefined
    response = await send(await ownerToken())
  }
  return readResponse<T>(response)
}
