/** The unsaved parts of a dashboard. The server keeps what a save leaves out. */
export interface DashboardDraft {
  id: string
  name?: string
  layout?: any[]
  scope?: any
  dateRange?: any
}

interface DashboardSaveQueueOptions {
  save: (dashboard: DashboardDraft) => Promise<unknown>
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
        if (drafts.get(draft.id) === draft) drafts.delete(draft.id)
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

  /** Sends only the name, apart from other saves, so neither request can undo the other. */
  function rename(id: string, name: string) {
    return runExclusive(async () => {
      await save({ id, name })
      await refresh()

      const draft = drafts.get(id)
      if (draft) draft.name = name
    })
  }

  return {
    add: (draft: DashboardDraft) => void drafts.set(draft.id, draft),
    get: (id: string | null | undefined) => (id ? drafts.get(id) : undefined),
    rename,
    flush
  }
}
