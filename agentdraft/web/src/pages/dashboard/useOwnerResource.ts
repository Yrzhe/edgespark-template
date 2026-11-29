import { useEffect, useState } from 'react'
import { manage, readOwner } from './api'
import type { DraftList, ProjectDrafts } from "./api"

type Resource<T> = { data?: T; error?: Error }

export function useOwnerResource<T>(path: string | null, revision = 0) {
  const [state, setState] = useState<{ path: string; value: Resource<T> }>()
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!path) return
    const controller = new AbortController()

    async function load(resource: string) {
      try {
        const data = await readOwner<T>(resource, controller.signal)
        if (!controller.signal.aborted) setState({ path: resource, value: { data } })
      } catch (error) {
        if (!controller.signal.aborted) setState({ path: resource, value: { error: error as Error } })
      }
    }

    void load(path)
    return () => controller.abort()
  }, [path, revision, retry])

  const current = state?.path === path ? state?.value : undefined
  return { ...current, loading: !!path && !current, retry: () => setRetry(n => n + 1) }
}

export function usePaginatedDrafts<T extends DraftList>(firstPath: string, nextPath: (offset: number) => string, revision: number) {
  const first = useOwnerResource<T>(firstPath, revision)
  const [extra, setExtra] = useState<{ base: T; page: T }>()
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<Error>()
  const base = first.data
  const data = extra?.base === base ? extra?.page : base

  async function loadMore() {
    if (!base || data?.next_offset == null || loadingMore) return false
    setLoadingMore(true)
    setMoreError(undefined)
    try {
      const next = await readOwner<T>(nextPath(data.next_offset))
      const known = new Set(data.drafts.map(draft => draft.slug))
      setExtra({ base, page: { ...next, drafts: [...data.drafts, ...next.drafts.filter(draft => !known.has(draft.slug))] } })
      return true
    } catch (error) { setMoreError(error as Error); return false }
    finally { setLoadingMore(false) }
  }

  return { ...first, data, loadMore, loadingMore, moreError }
}

export function useProjectDrafts(slug: string, archived: boolean, revision: number) {
  return usePaginatedDrafts<ProjectDrafts>(manage.projectDrafts(slug, archived), offset => manage.projectDrafts(slug, archived, offset), revision)
}
