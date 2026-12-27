import { getCurrentScope, onScopeDispose } from 'vue'
import { useRealtimeEvents, type RealtimeDomainEvent } from '~/composables/useUserRuns'

export function useActivityRealtime(
  onRefresh: () => void | Promise<void>,
  /** Leaves out events that cannot change what the page shows. */
  isRelevant: (event: NonNullable<RealtimeDomainEvent['event']>) => boolean = () => true
) {
  const config = useRuntimeConfig()

  if (!config.public.realtimeBusEnabled) {
    return
  }

  const { onEvent, onReconnect } = useRealtimeEvents()
  let refreshTimer: ReturnType<typeof setTimeout> | null = null

  function scheduleRefresh() {
    if (refreshTimer) {
      clearTimeout(refreshTimer)
    }

    refreshTimer = setTimeout(() => {
      refreshTimer = null
      void Promise.resolve(onRefresh()).catch((error) => {
        console.error('[useActivityRealtime] refresh failed', error)
      })
    }, 400)
  }

  onEvent((message) => {
    if (message.channel !== 'activity') return
    if (!message.event) return
    if (message.event.scope !== 'activity' && message.event.scope !== 'calendar') return
    if (isRelevant(message.event)) scheduleRefresh()
  })
  onReconnect(scheduleRefresh)

  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (refreshTimer) {
        clearTimeout(refreshTimer)
        refreshTimer = null
      }
    })
  }
}
