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
  const tree = ref<FolderNode[]>([])
  const flat = ref<FolderNode[]>([])
  const counts = ref({ total: 0, unfiled: 0 })
  const loading = ref(false)
  const loaded = ref(false)
  const error = ref<string | null>(null)
  let request = 0

  watch(source, () => {
    tree.value = []
    flat.value = []
    counts.value = { total: 0, unfiled: 0 }
  })

  async function refreshFolders() {
    if (import.meta.server) return
    const current = ++request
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
      if (current !== request) return
      tree.value = response.tree || []
      flat.value = response.flat || []
      counts.value = response.counts || { total: 0, unfiled: 0 }
      loaded.value = true
    } catch {
      if (current === request) error.value = t.value('folders_load_failed')
    } finally {
      if (current === request) loading.value = false
    }
  }

  async function ensureFoldersLoaded() {
    if (!loaded.value && !loading.value) await refreshFolders()
  }

  return { tree, flat, counts, loading, loaded, error, refreshFolders, ensureFoldersLoaded }
}
