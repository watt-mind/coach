import { ref, computed, watch, effectScope, getCurrentScope, onScopeDispose } from 'vue'
import type { EffectScope } from 'vue'
import { CHAT_REVIEW_NOTICE_LINK } from '~~/shared/chat-review-notice'
import {
  ACTIVE_STATUSES,
  mergeActiveRunsFromApi,
  pruneRunsForCurrentUser,
  type TriggerRun
} from '../utils/user-runs-client'

export interface RealtimeDomainEvent {
  type: 'domain_event'
  channel?: string
  event?: {
    scope?: string
    entityType?: string
    entityId?: string
    reason?: string
    occurredAt?: string
  }
}

// Global Singleton State
const runs = ref<TriggerRun[]>([])
const isConnected = ref(false)
const isLoading = ref(false)
let ws: WebSocket | null = null
let connectionGeneration = 0
let reconnectTimeout: ReturnType<typeof setTimeout> | null = null
let activeSubscribers = 0
let initPromise: Promise<void> | null = null
let pollInterval: ReturnType<typeof setInterval> | null = null
let pingInterval: ReturnType<typeof setInterval> | null = null
let sessionWatcherScope: EffectScope | null = null
let visibilityListener: (() => void) | null = null
const realtimeListeners = new Set<(event: RealtimeDomainEvent) => void>()
const reconnectListeners = new Set<() => void>()
/** A connection was lost, so what happened since then was never sent to this tab. */
let missedUpdates = false
let lastPollAt = 0

const FAST_POLL_INTERVAL_MS = 5000
const IDLE_POLL_INTERVAL_MS = 15000
// With realtime updates, only in case one was lost.
const REALTIME_POLL_INTERVAL_MS = 30000

// The server has accepted the socket's token. Before that no updates arrive.
let isReceivingUpdates = false

/** Follows a run this tab started, in case the live update that announces it gets lost. */
export function trackStartedRun(id: string | undefined, taskIdentifier: string) {
  if (!id || runs.value.some((run) => run.id === id)) return
  runs.value = [
    { id, taskIdentifier, status: 'QUEUED', startedAt: new Date().toISOString() },
    ...runs.value
  ]
}

/**
 * The current state of a run that the list of active runs no longer holds. The list names a run
 * only shortly after its end, so a tab that slept would otherwise never learn how it ended.
 */
async function lookUpRun(run: TriggerRun, listed: TriggerRun[]): Promise<TriggerRun | null> {
  try {
    const current = await ($fetch as any)(`/api/runs/${encodeURIComponent(run.id)}`)
    if (!current?.status) return run
    if (ACTIVE_STATUSES.includes(current.status)) return { ...run, status: current.status }
    return {
      ...run,
      status: current.status,
      output: current.output,
      error: current.error,
      finishedAt: current.finishedAt || new Date().toISOString(),
      noticedAt: Date.now()
    }
  } catch (error: any) {
    if ((error?.statusCode ?? error?.status) !== 404) return run
    // A newer request can take the place of a postponed run, which is removed then.
    const isReplaced =
      run.status === 'DELAYED' &&
      listed.some(
        (other) =>
          other.taskIdentifier === run.taskIdentifier && ACTIVE_STATUSES.includes(other.status)
      )
    if (isReplaced) return null
    // The server still answers for a cancelled run. This one has ended and its result was cleared
    // since: how it went is unknown, so what it works on is reloaded and nothing is called failed.
    return {
      ...run,
      status: 'COMPLETED',
      output: null,
      resultUnknown: true,
      finishedAt: new Date().toISOString()
    }
  }
}

function getSessionUserId(session: { user?: { id?: string } } | null | undefined): string | null {
  const id = session?.user?.id
  return typeof id === 'string' && id.length > 0 ? id : null
}

function isTabHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden)
}

function stopPolling() {
  if (pollInterval) {
    clearInterval(pollInterval)
    pollInterval = null
  }
}

function stopPing() {
  if (pingInterval) {
    clearInterval(pingInterval)
    pingInterval = null
  }
}

function cleanupUserRunsConnection() {
  connectionGeneration++
  isLoading.value = false
  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout)
    reconnectTimeout = null
  }
  const socket = ws
  ws = null
  socket?.close()

  isConnected.value = false
  isReceivingUpdates = false
  missedUpdates = false
  initPromise = null
  stopPolling()
  stopPing()
}

function teardownGlobalListeners() {
  if (sessionWatcherScope) {
    sessionWatcherScope.stop()
    sessionWatcherScope = null
  }
  if (visibilityListener && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', visibilityListener)
    visibilityListener = null
  }
}

export function useUserRuns() {
  const { data: session } = useAuth()
  const actingAs = useActingAsUserId()
  const runOwner = computed(() => {
    const account = getSessionUserId(session.value)
    return account && (actingAs.value || account)
  })
  const hasUserSession = computed(() => Boolean(runOwner.value))

  // --- Initial Fetch ---
  const fetchActiveRuns = async () => {
    if (!hasUserSession.value) {
      runs.value = []
      return
    }

    if (isLoading.value) return

    const requestedFor = runOwner.value
    const generation = connectionGeneration
    isLoading.value = true
    lastPollAt = Date.now()
    try {
      const data = (await ($fetch as any)('/api/runs/active')) as TriggerRun[]
      const listedIds = new Set(data.map((run) => run.id))
      const isUnlisted = (run: TriggerRun) =>
        ACTIVE_STATUSES.includes(run.status) && !listedIds.has(run.id)
      const unlisted = runs.value.filter(isUnlisted)
      const answers = await Promise.all(unlisted.map((run) => lookUpRun(run, data)))
      const lookedUp = answers.filter((run) => run !== null)
      const lookedUpIds = new Set(unlisted.map((run) => run.id))
      const startedMeanwhile = runs.value.filter(
        (run) => isUnlisted(run) && !lookedUpIds.has(run.id)
      )
      // The user may have changed while the requests ran.
      const userId = runOwner.value
      if (generation !== connectionGeneration || userId !== requestedFor) return
      const mergedRuns = mergeActiveRunsFromApi(runs.value, [
        ...data,
        ...lookedUp,
        ...startedMeanwhile
      ])
      runs.value = pruneRunsForCurrentUser(mergedRuns, userId)
    } catch {
      // Failed to fetch active runs
    } finally {
      if (generation === connectionGeneration) isLoading.value = false
    }
  }

  // --- Polling, only while the tab is visible ---
  const startPolling = () => {
    if (pollInterval || activeSubscribers <= 0) return
    pollInterval = setInterval(() => {
      if (activeSubscribers <= 0 || !hasUserSession.value || isTabHidden()) {
        return
      }

      const hasActiveRuns = runs.value.some((run) => ACTIVE_STATUSES.includes(run.status))
      if (isReceivingUpdates && !hasActiveRuns) return

      const minInterval = isReceivingUpdates
        ? REALTIME_POLL_INTERVAL_MS
        : hasActiveRuns
          ? FAST_POLL_INTERVAL_MS
          : IDLE_POLL_INTERVAL_MS

      if (Date.now() - lastPollAt >= minInterval) {
        void fetchActiveRuns()
      }
    }, 1000)
  }

  const startPing = () => {
    stopPing()
    // Send a ping every 30 seconds to keep the connection alive
    // This prevents Nginx/Cloudflare/Browsers from closing idle connections
    pingInterval = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send('ping')
      }
    }, 30000)
  }

  // --- WebSocket ---
  const connectWebSocket = () => {
    if (ws || activeSubscribers <= 0) return
    if (!runOwner.value) {
      return
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${protocol}//${window.location.host}/api/websocket`

    const socket = new WebSocket(url)
    ws = socket

    socket.onopen = async () => {
      if (ws !== socket) return
      isConnected.value = true
      startPing()
      if (runOwner.value) {
        try {
          const { token } = await ($fetch as any)('/api/websocket-token')
          if (ws !== socket || socket.readyState !== WebSocket.OPEN) return
          socket.send(JSON.stringify({ type: 'authenticate', token }))
          socket.send(JSON.stringify({ type: 'subscribe_user' }))
        } catch (e) {
          console.error('WS Auth failed', e)
        }
      }
    }

    socket.onmessage = (event) => {
      if (ws !== socket) return
      try {
        const data = JSON.parse(event.data)
        if (data.type === 'authenticated') {
          isReceivingUpdates = true
          // A run may have ended since the last answer, without an update for this socket.
          void fetchActiveRuns()
          if (missedUpdates) {
            missedUpdates = false
            reconnectListeners.forEach((listener) => listener())
            void useNotificationStore().reload()
          }
        } else if (data.type === 'run_update') {
          handleRunUpdate(data)
        } else if (data.type === 'domain_event') {
          realtimeListeners.forEach((listener) => listener(data))
        } else if (data.type === 'notification_read') {
          useNotificationStore().applyRead(data)
        } else if (data.type === 'notification_new') {
          const notificationStore = useNotificationStore()
          const inserted = notificationStore.addNotification(data.notification)

          // This one stays above the chat until it is read, and came in the account's language
          const isReviewNotice = data.notification.link === CHAT_REVIEW_NOTICE_LINK
          if (isReviewNotice) void notificationStore.reload()

          // Show toast for new notification
          if (inserted && !isReviewNotice) {
            const toast = useToast()
            const notificationText = useAppNotificationText()
            toast.add({
              title: notificationText(data.notification.title),
              description: notificationText(data.notification.message),
              icon: data.notification.icon || 'i-ph-bell-bold',
              color: 'primary',
              onClick: () => {
                if (data.notification.link) {
                  void notificationStore.markAsRead(data.notification.id)
                  navigateTo(data.notification.link)
                }
              }
            })
          }
        }
      } catch {
        // Ignore malformed messages
      }
    }

    socket.onclose = () => {
      if (ws !== socket) return
      isConnected.value = false
      isReceivingUpdates = false
      missedUpdates = true
      ws = null
      stopPing()
      if (activeSubscribers > 0 && hasUserSession.value) {
        reconnectTimeout = setTimeout(() => {
          reconnectTimeout = null
          connectWebSocket()
        }, 3000)
      }
    }
  }

  const handleRunUpdate = (update: any) => {
    const userId = runOwner.value
    const updateTags = Array.isArray(update.tags) ? update.tags : undefined
    if (updateTags && updateTags.length > 0 && userId && !updateTags.includes(`user:${userId}`)) {
      return
    }

    const existingIndex = runs.value.findIndex((r) => r.id === update.runId)
    const existing = existingIndex !== -1 ? runs.value[existingIndex] : null

    // Don't update if we already have a final status and the update is non-final (out of order WS messages)
    const isLocalFinal =
      existing && ['COMPLETED', 'FAILED', 'CANCELED', 'TIMED_OUT'].includes(existing.status)
    const isUpdateFinal = ['COMPLETED', 'FAILED', 'CANCELED', 'TIMED_OUT'].includes(update.status)
    if (isLocalFinal && !isUpdateFinal) {
      return
    }

    const updatedRun: TriggerRun = {
      id: update.runId,
      taskIdentifier: update.taskIdentifier || existing?.taskIdentifier || 'Unknown Task',
      status: update.status,
      startedAt: update.startedAt || existing?.startedAt || new Date().toISOString(),
      finishedAt: update.finishedAt || existing?.finishedAt,
      output: update.output !== undefined ? update.output : existing?.output,
      error: update.error !== undefined ? update.error : existing?.error,
      tags: Array.isArray(update.tags) ? update.tags : existing?.tags
    }

    const newRuns = [...runs.value]
    if (existingIndex !== -1) {
      newRuns[existingIndex] = updatedRun
    } else {
      newRuns.unshift(updatedRun)
    }

    runs.value = pruneRunsForCurrentUser(newRuns, userId)
  }

  const cancelRun = async (runId: string) => {
    await $fetch<any, string & {}>(`/api/runs/${runId}`, { method: 'DELETE' as any })
    handleRunUpdate({ runId, status: 'CANCELED', finishedAt: new Date().toISOString() })
  }

  const init = async () => {
    if (!hasUserSession.value) {
      runs.value = []
      return
    }

    const generation = connectionGeneration
    if (!initPromise) {
      initPromise = fetchActiveRuns()
    }
    await initPromise
    if (generation !== connectionGeneration || activeSubscribers <= 0) return
    connectWebSocket()
    startPolling()
  }

  if (import.meta.client) {
    // Register a single singleton session watcher and visibility listener across all callers.
    if (!sessionWatcherScope) {
      sessionWatcherScope = effectScope(true)
      sessionWatcherScope.run(() => {
        watch(runOwner, (newId, oldId) => {
          if (newId && newId !== oldId) {
            cleanupUserRunsConnection()
            runs.value = []
            initPromise = null
            void init()
          } else if (newId) {
            void init()
          } else {
            cleanupUserRunsConnection()
            runs.value = []
            initPromise = null
          }
        })
      })
    }

    if (!visibilityListener && typeof document !== 'undefined') {
      visibilityListener = () => {
        if (!isTabHidden() && activeSubscribers > 0 && hasUserSession.value) {
          void fetchActiveRuns()
        }
      }
      document.addEventListener('visibilitychange', visibilityListener)
    }

    activeSubscribers++
    if (hasUserSession.value) {
      void init()
    }

    let disposed = false
    const dispose = () => {
      if (disposed) return
      disposed = true
      activeSubscribers = Math.max(0, activeSubscribers - 1)

      if (activeSubscribers === 0) {
        cleanupUserRunsConnection()
        teardownGlobalListeners()
      }
    }

    // Pinia setup stores and plugins have an effect scope even when they do not
    // have a component instance, so scope disposal is the safe cleanup primitive here.
    if (getCurrentScope()) {
      onScopeDispose(dispose)
    }
  }

  return {
    runs,
    isConnected,
    isLoading,
    refresh: fetchActiveRuns,
    cancelRun
  }
}

export function useRealtimeEvents() {
  useUserRuns()

  const onEvent = (callback: (event: RealtimeDomainEvent) => void) => {
    realtimeListeners.add(callback)

    const dispose = () => {
      realtimeListeners.delete(callback)
    }

    if (getCurrentScope()) {
      onScopeDispose(dispose)
    }

    return dispose
  }

  /** Called when the connection is back: reload what the events would have kept current. */
  const onReconnect = (callback: () => void) => {
    reconnectListeners.add(callback)

    const dispose = () => {
      reconnectListeners.delete(callback)
    }

    if (getCurrentScope()) {
      onScopeDispose(dispose)
    }

    return dispose
  }

  return {
    onEvent,
    onReconnect
  }
}

export function useUserRunsState({ checkOutput = false } = {}) {
  const resultStatus = (run: TriggerRun) =>
    checkOutput && run.status === 'COMPLETED' && run.output?.success === false
      ? 'FAILED'
      : run.status
  const { runs, cancelRun } = useUserRuns()

  const activeRunCount = computed(
    () => runs.value.filter((r) => ACTIVE_STATUSES.includes(r.status)).length
  )

  const notifiedRunIds = new Set<string>()

  const invokeTaskCallback = (
    taskIdentifier: string,
    phase: 'completed' | 'failed',
    callback: (run: TriggerRun) => void | Promise<void>,
    run: TriggerRun
  ) => {
    try {
      void Promise.resolve(callback(run)).catch((error) => {
        console.error(`[useUserRuns] ${taskIdentifier} ${phase} callback failed`, error)
      })
    } catch (error) {
      console.error(`[useUserRuns] ${taskIdentifier} ${phase} callback threw`, error)
    }
  }

  const onTaskCompleted = (
    taskIdentifier: string,
    callback: (run: TriggerRun) => void | Promise<void>
  ) => {
    const setupTime = Date.now()

    // Keep track of which runs were already completed when this watcher started
    const alreadyCompleted = new Set(
      runs.value
        .filter((r) => r.taskIdentifier === taskIdentifier && resultStatus(r) === 'COMPLETED')
        .map((r) => r.id)
    )

    watch(
      runs,
      (newRuns) => {
        const matches = newRuns.filter(
          (r) => r.taskIdentifier === taskIdentifier && resultStatus(r) === 'COMPLETED'
        )
        matches.forEach((run) => {
          if (alreadyCompleted.has(run.id) || notifiedRunIds.has(run.id)) {
            return
          }

          // Only notify if it finished AFTER we set up this watcher
          // We add a 2-second grace period to account for minor clock differences
          // and the time it takes for the initial fetch to reach the client.
          const finishedTime = run.finishedAt ? new Date(run.finishedAt).getTime() : 0
          if (finishedTime > setupTime - 2000) {
            notifiedRunIds.add(run.id)
            invokeTaskCallback(taskIdentifier, 'completed', callback, run)
          } else {
            // It's an old run that just appeared in the list (e.g. after initial fetch)
            alreadyCompleted.add(run.id)
          }
        })
      },
      { immediate: true }
    )
  }

  const onTaskFailed = (
    taskIdentifier: string,
    callback: (run: TriggerRun) => void | Promise<void>,
    // Pass the other ways a run can end without a result (timed out, cancelled) to hear of them.
    { statuses = ['FAILED'] }: { statuses?: string[] } = {}
  ) => {
    const setupTime = Date.now()

    const alreadyFailed = new Set(
      runs.value
        .filter((r) => r.taskIdentifier === taskIdentifier && statuses.includes(resultStatus(r)))
        .map((r) => r.id)
    )

    watch(
      runs,
      (newRuns) => {
        const matches = newRuns.filter(
          (r) => r.taskIdentifier === taskIdentifier && statuses.includes(resultStatus(r))
        )
        matches.forEach((run) => {
          if (alreadyFailed.has(run.id) || notifiedRunIds.has(run.id)) {
            return
          }

          const finishedTime = run.finishedAt ? new Date(run.finishedAt).getTime() : 0
          if (finishedTime > setupTime - 2000) {
            notifiedRunIds.add(run.id)
            invokeTaskCallback(taskIdentifier, 'failed', callback, run)
          } else {
            alreadyFailed.add(run.id)
          }
        })
      },
      { immediate: true }
    )
  }

  return {
    activeRunCount,
    runs,
    onTaskCompleted,
    onTaskFailed,
    cancelRun
  }
}
