import { useTranslate } from '@tolgee/vue'
import { useStorage } from '@vueuse/core'
import type { Ref } from 'vue'

type FolderNode = {
  id: string
  userId: string
  parentId: string | null
  name: string
  order: number
  directCount: number
  subtreeCount: number
  children: FolderNode[]
}

type FolderScope = 'all' | 'unfiled' | string

export function useWorkoutTemplateFolders(
  storageKey = 'default',
  options?: { librarySource?: Ref<'athlete' | 'coach' | 'all'> }
) {
  const { t } = useTranslate('library')
  const tree = useState<FolderNode[]>('workout-template-folders:tree', () => [])
  const flat = useState<FolderNode[]>('workout-template-folders:flat', () => [])
  const counts = useState<{ total: number; unfiled: number }>(
    'workout-template-folders:counts',
    () => ({
      total: 0,
      unfiled: 0
    })
  )
  const loading = useState('workout-template-folders:loading', () => false)
  const loaded = useState('workout-template-folders:loaded', () => false)
  const error = useState<string | null>('workout-template-folders:error', () => null)

  const selectedScope = useStorage<FolderScope>(
    `workout-template-folders:scope:${storageKey}`,
    'all'
  )
  const expandedFolderIds = useStorage<string[]>(
    `workout-template-folders:expanded:${storageKey}`,
    []
  )
  const activeLibrarySource = computed(() =>
    options?.librarySource?.value && options.librarySource.value !== 'all'
      ? options.librarySource.value
      : 'athlete'
  )

  const expandedSet = computed(() => new Set(expandedFolderIds.value))
  const flatLookup = computed(() =>
    Object.fromEntries(flat.value.map((folder) => [folder.id, folder]))
  )

  const folderPathMap = computed(() => {
    const map: Record<string, FolderNode[]> = {}

    for (const folder of flat.value) {
      const path: FolderNode[] = []
      let current: FolderNode | undefined = folder

      while (current) {
        path.unshift(current)
        current = current.parentId ? flatLookup.value[current.parentId] : undefined
      }

      map[folder.id] = path
    }

    return map
  })

  const selectedFolder = computed(() =>
    selectedScope.value !== 'all' && selectedScope.value !== 'unfiled'
      ? flatLookup.value[selectedScope.value] || null
      : null
  )

  const selectedFolderPath = computed(() =>
    selectedFolder.value ? folderPathMap.value[selectedFolder.value.id] || [] : []
  )

  const selectedFolderLabel = computed(() => {
    if (selectedScope.value === 'all') return t.value('folders_all_workouts')
    if (selectedScope.value === 'unfiled') return t.value('folders_unfiled')
    return (
      selectedFolderPath.value.map((folder) => folder.name).join(' / ') ||
      t.value('folders_all_workouts')
    )
  })

  const descendantIdsByFolder = computed(() => {
    const map: Record<string, string[]> = {}

    const visit = (node: FolderNode): string[] => {
      const descendants = [node.id, ...node.children.flatMap(visit)]
      map[node.id] = descendants
      return descendants
    }

    tree.value.forEach(visit)
    return map
  })

  const scopedFolderIds = computed(() => {
    if (selectedScope.value === 'all') return null
    if (selectedScope.value === 'unfiled') return []
    return descendantIdsByFolder.value[selectedScope.value] || []
  })

  async function refreshFolders() {
    loading.value = true
    error.value = null
    // The signed-in cookie is not forwarded here on the server, so load in the browser.
    if (import.meta.server) return
    try {
      const response = await ($fetch as any)('/api/library/workout-folders', {
        query: {
          scope: activeLibrarySource.value
        }
      })
      tree.value = response.tree || []
      flat.value = response.flat || []
      counts.value = response.counts || { total: 0, unfiled: 0 }
      loaded.value = true
    } catch (err) {
      console.error('Failed to load workout folders:', err)
      error.value = t.value('folders_load_failed')
      throw err
    } finally {
      loading.value = false
    }
  }

  async function ensureFoldersLoaded() {
    if (!loaded.value && !loading.value) {
      await refreshFolders()
    }
  }

  function setSelectedScope(scope: FolderScope) {
    selectedScope.value = scope
    if (scope !== 'all' && scope !== 'unfiled') {
      expandFolderPath(scope)
    }
  }

  function toggleExpanded(folderId: string) {
    const next = new Set(expandedFolderIds.value)
    if (next.has(folderId)) next.delete(folderId)
    else next.add(folderId)
    expandedFolderIds.value = [...next]
  }

  function expandFolderPath(folderId: string) {
    const path = folderPathMap.value[folderId] || []
    const next = new Set(expandedFolderIds.value)
    path.forEach((folder) => next.add(folder.id))
    expandedFolderIds.value = [...next]
  }

  function clearFolderSelectionIfMissing() {
    if (
      selectedScope.value !== 'all' &&
      selectedScope.value !== 'unfiled' &&
      !flatLookup.value[selectedScope.value]
    ) {
      selectedScope.value = 'all'
    }
  }

  // Only a loaded list can tell that the stored folder is gone.
  watch(flatLookup, clearFolderSelectionIfMissing)
  watch(
    activeLibrarySource,
    async (_source, previous) => {
      // The first run only loads: the stored folder belongs to the source on screen.
      if (previous !== undefined) selectedScope.value = 'all'
      loaded.value = false
      await refreshFolders()
    },
    { immediate: true }
  )

  return {
    tree,
    flat,
    counts,
    loading,
    loaded,
    error,
    selectedScope,
    selectedFolder,
    selectedFolderLabel,
    selectedFolderPath,
    expandedFolderIds,
    expandedSet,
    scopedFolderIds,
    refreshFolders,
    ensureFoldersLoaded,
    setSelectedScope,
    toggleExpanded,
    expandFolderPath
  }
}
