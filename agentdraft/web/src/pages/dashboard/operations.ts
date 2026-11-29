import { manage, writeOwner } from './api'
import type { Draft } from './api'
import type { DashboardOperations } from './model'

export async function archiveDraft(draft: Draft, ops: DashboardOperations) {
  const leavingArchive = draft.archivedAt !== null
  try {
    await writeOwner(manage.draft(draft.slug), 'PATCH', { archived: !leavingArchive })
    ops.refresh()
    ops.notify({
      message: leavingArchive ? `${draft.title} is back in ${draft.projectTitle}` : 'Draft archived',
      undo: async () => {
        await writeOwner(manage.draft(draft.slug), 'PATCH', { archived: leavingArchive })
        ops.refresh()
      },
    })
  } catch (error) { ops.notify({ message: (error as Error).message }) }
}

export async function extendDraft(draft: Draft, days: number | null, ops: DashboardOperations) {
  try {
    await writeOwner(manage.draft(draft.slug), 'PATCH', { expires_in_days: days })
    ops.refresh()
    ops.notify({
      message: days === null ? 'Expiry removed' : days === 0 ? 'Link closed' : `Extended ${days} days · same link works again`,
      undo: async () => {
        await writeOwner(manage.draft(draft.slug), 'PATCH', draft.expiresAt === null
          ? { expires_in_days: null }
          : { expires_at: new Date(draft.expiresAt).toISOString() })
        ops.refresh()
      },
    })
  } catch (error) { ops.notify({ message: (error as Error).message }) }
}
