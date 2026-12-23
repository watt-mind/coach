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
  let running: Promise<void> | null = null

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

  function flush() {
    running ??= Promise.resolve()
      .then(saveDrafts)
      .finally(() => {
        running = null
      })
    return running
  }

  return {
    add: (draft: DashboardDraft) => void drafts.set(draft.id, draft),
    get: (id: string | null | undefined) => (id ? drafts.get(id) : undefined),
    remove,
    flush
  }
}
