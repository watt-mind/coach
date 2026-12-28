import { useTranslate } from '@tolgee/vue'
import type { Ref } from 'vue'

export type FolderNode = {
  id: string
  userId: string
  parentId: string | null
  name: string
  order: number
  directCount: number
  subtreeCount: number
  children: FolderNode[]
}

export function useLibraryFolderList(kind: 'plan' | 'workout', source: Ref<'athlete' | 'coach'>) {
  const { t } = useTranslate('library')
  const prefix = kind === 'plan' ? 'training-plan-folders' : 'workout-template-folders'
  const tree = useState<FolderNode[]>(`${prefix}:tree`, () => [])
  const flat = useState<FolderNode[]>(`${prefix}:flat`, () => [])
  const counts = useState(`${prefix}:counts`, () => ({ total: 0, unfiled: 0 }))
  const loading = useState(`${prefix}:loading`, () => false)
  const loaded = useState(`${prefix}:loaded`, () => false)
  const error = useState<string | null>(`${prefix}:error`, () => null)

  async function refreshFolders() {
    if (import.meta.server) return
    loading.value = true
    error.value = null
    try {
      const response = await $fetch<
        {
          tree: FolderNode[]
          flat: FolderNode[]
          counts: { total: number; unfiled: number }
        },
        string
      >(`/api/library/${kind}-folders`, { query: { scope: source.value } })
      tree.value = response.tree || []
      flat.value = response.flat || []
      counts.value = response.counts || { total: 0, unfiled: 0 }
      loaded.value = true
    } catch {
      error.value = t.value('folders_load_failed')
    } finally {
      loading.value = false
    }
  }

  async function ensureFoldersLoaded() {
    if (!loaded.value && !loading.value) await refreshFolders()
  }

  return { tree, flat, counts, loading, loaded, error, refreshFolders, ensureFoldersLoaded }
}
