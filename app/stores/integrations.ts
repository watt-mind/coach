import { defineStore } from 'pinia'
import { showDashboardProgressToast } from '~/utils/dashboard-progress-toast'
import { trackStartedRun } from '~/composables/useUserRuns'

interface IntegrationStatus {
  provider: string
  connected: boolean
  lastSyncAt?: string | null
  isOAuthApp?: boolean
  syncStatus?: string | null
  scopes?: string[]
}

interface DataSyncStatus {
  workouts: boolean
  nutrition: boolean
  wellness: boolean
  workoutCount: number
  nutritionCount: number
  wellnessCount: number
  workoutProviders: string[]
  nutritionProviders: string[]
  wellnessProviders: string[]
}

export const useIntegrationStore = defineStore('integration', () => {
  const integrationStatus = ref<{ integrations: IntegrationStatus[] } | null>(null)
  const dataSyncStatus = ref<DataSyncStatus | null>(null)
  const syncingData = ref(false)
  const toast = useToast()
  const { t } = useAppTranslate('dashboard')
  const { serverError } = useAppServerMessage()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  onTaskCompleted('ingest-all', async () => {
    syncingData.value = false
    await fetchStatus()
  })

  onTaskFailed('ingest-all', async (run) => {
    syncingData.value = false
    await fetchStatus()
    toast.add({
      title: t('task_graph_toast_sync_failed_title'),
      description: run.error?.message || t('store_sync_failed_desc'),
      color: 'error',
      icon: 'i-ph-warning-circle-bold'
    })
  })

  onTaskFailed(
    'ingest-all',
    () => {
      syncingData.value = false
    },
    { statuses: ['CANCELED'] }
  )

  const intervalsConnected = computed(
    () => integrationStatus.value?.integrations?.some((i) => i.provider === 'intervals') ?? false
  )

  const whoopConnected = computed(
    () => integrationStatus.value?.integrations?.some((i) => i.provider === 'whoop') ?? false
  )

  const fitbitConnected = computed(
    () => integrationStatus.value?.integrations?.some((i) => i.provider === 'fitbit') ?? false
  )

  const oauthAppCount = computed(
    () => integrationStatus.value?.integrations?.filter((i: any) => i.isOAuthApp).length ?? 0
  )

  const lastSyncTime = computed(() => {
    const timestamps =
      integrationStatus.value?.integrations
        ?.map((integration) => integration.lastSyncAt)
        .filter((value): value is string => Boolean(value))
        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime()) || []

    return timestamps[0] || null
  })

  async function fetchStatus() {
    try {
      const fetcher = import.meta.server ? (useRequestFetch() as any) : ($fetch as any)
      const data = (await fetcher('/api/integrations/status')) as {
        integrations: IntegrationStatus[]
      }
      integrationStatus.value = data
    } catch (error: any) {
      if (!(import.meta.server && error.statusCode === 401)) {
        console.error('Error fetching integration status:', error)
      }
    }
  }

  async function syncAllData() {
    if (syncingData.value) return

    syncingData.value = true

    try {
      const started = await ($fetch as any)('/api/integrations/sync', {
        method: 'POST',
        body: { provider: 'all' }
      })
      trackStartedRun(started?.jobId, 'ingest-all')

      showDashboardProgressToast(
        toast,
        {
          title: t('store_sync_started'),
          description: t('store_sync_started_desc'),
          color: 'success',
          icon: 'i-ph-arrows-clockwise-bold'
        },
        'integration.sync.start'
      )
    } catch (error: any) {
      console.error('Error syncing data:', error)

      const statusCode = error.statusCode || error.status || error.data?.statusCode
      const conflict =
        statusCode === 409 ||
        error.data?.data?.code === 'SYNC_IN_PROGRESS' ||
        error.data?.code === 'SYNC_IN_PROGRESS'
      const reason = error.data?.data?.reason || error.data?.reason
      const message =
        serverError(error) ||
        (conflict ? t('store_sync_running_desc') : t('store_sync_failed_desc'))

      if (conflict) {
        // Adopt in-progress UI when the batch sync itself is already running.
        syncingData.value = reason === 'ingest-all'
        showDashboardProgressToast(
          toast,
          {
            title: t('store_sync_running'),
            description: message,
            color: 'warning',
            icon: 'i-ph-arrows-clockwise-bold',
            duration: 5000
          },
          'integration.sync.in_progress'
        )
        return
      }

      syncingData.value = false
      showDashboardProgressToast(
        toast,
        {
          title: t('task_graph_toast_sync_failed_title'),
          description: message,
          color: 'error',
          icon: 'i-ph-warning-circle-bold',
          duration: 3000
        },
        'integration.sync.failed'
      )
    }
  }

  return {
    integrationStatus,
    dataSyncStatus,
    syncingData,
    intervalsConnected,
    whoopConnected,
    fitbitConnected,
    oauthAppCount,
    lastSyncTime,
    fetchStatus,
    syncAllData
  }
})
