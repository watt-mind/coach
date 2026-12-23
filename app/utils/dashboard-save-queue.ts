export interface DashboardDraft {
  id: string
  name: string
  layout: any[]
  scope: any
  dateRange: any
}

interface DashboardSaveQueueOptions {
  save: (draft: DashboardDraft) => Promise<unknown>
  refresh: () => Promise<unknown>
  onError: (error: unknown) => void
}

/**
 * Holds the latest unsaved edit of each dashboard until the server has it, so a refresh or a
 * tab switch can't replace it with older data.
 */
export function createDashboardSaveQueue({ save, refresh, onError }: DashboardSaveQueueOptions) {
  const drafts = new Map<string, DashboardDraft>()
  let flushing: Promise<void> | null = null
  let tail: Promise<void> = Promise.resolve()

  function remove(draft: DashboardDraft) {
    if (drafts.get(draft.id) === draft) drafts.delete(draft.id)
  }

  async function saveDrafts() {
    const attempted = new Set<DashboardDraft>()
    const nextDraft = () => [...drafts.values()].find((draft) => !attempted.has(draft))

    while (nextDraft()) {
      const saved: DashboardDraft[] = []

      for (let draft = nextDraft(); draft; draft = nextDraft()) {
        attempted.add(draft)
        try {
          await save(draft)
          saved.push(draft)
        } catch (error) {
          onError(error)
        }
      }

      if (saved.length) await refresh()

      for (const draft of saved) {
        remove(draft)
      }
    }
  }

  function runExclusive(task: () => Promise<void>) {
    const result = tail.then(task)
    tail = result.catch(() => {})
    return result
  }

  function flush() {
    flushing ??= runExclusive(saveDrafts).finally(() => {
      flushing = null
    })
    return flushing
  }

  /** Runs apart from other saves, so a slower save can't bring back the old name or layout. */
  function rename(id: string, name: string, getStored: () => DashboardDraft) {
    return runExclusive(async () => {
      const draft = drafts.get(id)
      await save({ ...(draft ?? getStored()), name })
      await refresh()

      if (draft) remove(draft)
      const later = drafts.get(id)
      if (later) later.name = name
    })
  }

  return {
    add: (draft: DashboardDraft) => void drafts.set(draft.id, draft),
    get: (id: string | null | undefined) => (id ? drafts.get(id) : undefined),
    rename,
    flush
  }
}
