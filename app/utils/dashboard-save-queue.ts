import { DASHBOARD_CHANGED_CODE } from '../../shared/dashboard-revision'

/** The charts of a dashboard as the server had them at `updatedAt`. */
export interface DashboardRevision {
  updatedAt: string
  layout: any[]
}

/** The unsaved parts of a dashboard. The server keeps what a save leaves out. */
export interface DashboardDraft {
  id: string
  name?: string
  layout?: any[]
  /** What `layout` was made from. */
  base?: DashboardRevision
  scope?: any
  dateRange?: any
}

interface DashboardSaveQueueOptions {
  save: (dashboard: DashboardDraft) => Promise<{ updatedAt?: string } | undefined>
  refresh: () => Promise<unknown>
  /** The dashboard as of the last refresh. */
  getStored: (id: string) => DashboardRevision | undefined
  onError: (error: unknown) => void
  /** Another window changed the charts. `refused` when an edit made here was dropped for that. */
  onChangedElsewhere: (id: string, refused: boolean) => void
}

const isRefused = (error: any) => error?.data?.data?.code === DASHBOARD_CHANGED_CODE

/** JSON with sorted keys and without undefined values, since the database orders keys its own way. */
function canonicalJson(value: unknown) {
  return JSON.stringify(value, (_key, part) =>
    part && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)))
      : part
  )
}

/**
 * Holds the latest unsaved edit of each dashboard until the server has it, so a refresh or a
 * tab switch can't replace it with older data.
 */
export function createDashboardSaveQueue({
  save,
  refresh,
  getStored,
  onError,
  onChangedElsewhere
}: DashboardSaveQueueOptions) {
  const drafts = new Map<string, DashboardDraft>()
  /** Charts that were sent without an answer, so the server can have them or not. */
  const uncertainLayouts = new Map<string, any[]>()
  const delivered = new WeakSet<DashboardDraft>()
  /** A save, rename or refresh is on its way, and what it does not send itself has to wait. */
  let busy = false
  let sending: DashboardDraft | null = null
  let flushing: Promise<void> | null = null
  let tail: Promise<void> = Promise.resolve()

  async function send(draft: DashboardDraft) {
    try {
      const result = await save(draft)
      if (draft.layout) uncertainLayouts.delete(draft.id)
      return result
    } catch (error) {
      if (draft.layout && !isRefused(error)) uncertainLayouts.set(draft.id, draft.layout)
      throw error
    }
  }

  async function saveDraft(draft: DashboardDraft) {
    const previouslySent = uncertainLayouts.get(draft.id)
    try {
      return await send(draft)
    } catch (error) {
      if (!isRefused(error) || !draft.base) throw error

      await refresh()
      const stored = getStored(draft.id)
      // The refresh failed, so there is nothing newer to show or to build on yet
      if (!stored || stored.updatedAt === draft.base.updatedAt) {
        throw new Error('Could not load the changed dashboard', { cause: error })
      }
      // A rename, a new order or an own save whose answer was lost leaves the charts as they were
      // known here
      const known = [draft.base.layout, previouslySent, draft.layout].map(canonicalJson)
      if (!known.includes(canonicalJson(stored.layout))) throw error
      draft.base = stored
      return await send(draft)
    }
  }

  /** Drops the edit of the charts, also a later one: both were made from the older charts. */
  function dropLayout(id: string) {
    uncertainLayouts.delete(id)
    const { layout: _layout, base: _base, ...rest } = drafts.get(id)!
    if (rest.scope !== undefined || rest.dateRange !== undefined) drafts.set(id, rest)
    else drafts.delete(id)
  }

  async function saveDrafts() {
    const attempted = new Set<DashboardDraft>()
    const nextDraft = () => [...drafts.values()].find((draft) => !attempted.has(draft))

    while (nextDraft()) {
      const saved: Array<{ draft: DashboardDraft; updatedAt?: string }> = []
      const refused: string[] = []

      for (let draft = nextDraft(); draft; draft = nextDraft()) {
        attempted.add(draft)
        sending = draft
        try {
          const updatedAt = (await saveDraft(draft))?.updatedAt
          delivered.add(draft)
          saved.push({ draft, updatedAt })
          if (draft.layout && updatedAt) {
            const base = { updatedAt, layout: draft.layout }
            const latest = drafts.get(draft.id)
            draft.base = base
            if (latest?.layout) latest.base = base
          }
        } catch (error) {
          if (isRefused(error)) {
            dropLayout(draft.id)
            refused.push(draft.id)
          } else {
            onError(error)
          }
        } finally {
          sending = null
        }
      }

      if (saved.length || refused.length) await refresh()

      for (const id of refused) onChangedElsewhere(id, true)
      for (const { draft, updatedAt } of saved) {
        if (drafts.get(draft.id) !== draft) continue
        drafts.delete(draft.id)
        // Until here the page showed the draft instead of what the refresh brought
        const stored = getStored(draft.id)
        if (draft.layout && updatedAt && stored && stored.updatedAt !== updatedAt) {
          onChangedElsewhere(draft.id, false)
        }
      }
    }
  }

  function runExclusive(task: () => Promise<void>) {
    const result = tail
      .then(() => {
        busy = true
        return task()
      })
      .finally(() => {
        busy = false
      })
    tail = result.catch(() => {})
    return result
  }

  function flush() {
    flushing ??= runExclusive(saveDrafts).finally(() => {
      flushing = null
    })
    return flushing
  }

  /** Sends only the name, apart from other saves, so neither request can undo the other. */
  function rename(id: string, name: string) {
    const saved = runExclusive(async () => {
      await save({ id, name })
    })
    // Later edits need the refresh in order. The dialog only needs the confirmed write.
    void runExclusive(async () => {
      await saved
      await refresh()

      const draft = drafts.get(id)
      if (draft) draft.name = name
    })
    return saved
  }

  return {
    add: (draft: DashboardDraft) => void drafts.set(draft.id, draft),
    get: (id: string | null | undefined) => (id ? drafts.get(id) : undefined),
    /** Whether an edit would be lost if the page closed now, although it was flushed. */
    needsOpenPage: (survivesPage: (draft: DashboardDraft) => boolean) =>
      [...drafts.values()]
        .filter((draft) => !delivered.has(draft))
        .some(
          (draft, index) =>
            // Only one is on its way at a time: the running one, or else the first
            (busy ? draft !== sending : index > 0) || !survivesPage({ ...draft, base: undefined })
        ),
    rename,
    flush
  }
}
