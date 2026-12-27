import { getCurrentScope, onScopeDispose, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { useRealtimeEvents, type RealtimeDomainEvent } from '~/composables/useUserRuns'

/** After a deploy every tab reconnects at the same moment, so their reloads are spread out. */
export const RECONNECT_SPREAD_MS = 15000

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
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  /** The connection came back while the tab was hidden. */
  let refreshWhenVisible = false
  const visibility = useDocumentVisibility()

  function dropReconnectRefresh() {
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = null
    refreshWhenVisible = false
  }

  function scheduleRefresh() {
    if (refreshTimer) {
      clearTimeout(refreshTimer)
    }

    refreshTimer = setTimeout(() => {
      refreshTimer = null
      // This reload also brings what was missed while the connection was lost
      dropReconnectRefresh()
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
  onReconnect(() => {
    dropReconnectRefresh()
    if (visibility.value === 'hidden') {
      refreshWhenVisible = true
      return
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (visibility.value === 'hidden') refreshWhenVisible = true
      else scheduleRefresh()
    }, Math.random() * RECONNECT_SPREAD_MS)
  })
  watch(visibility, (state) => {
    if (state === 'visible' && refreshWhenVisible) {
      refreshWhenVisible = false
      scheduleRefresh()
    }
  })

  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (refreshTimer) {
        clearTimeout(refreshTimer)
        refreshTimer = null
      }
      dropReconnectRefresh()
    })
  }
}
