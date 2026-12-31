import { clearChatOutgoingQueue } from './chat-outgoing-queue'

const LOGOUT_LOCAL_STORAGE_PREFIXES = [
  'library-source:',
  'workout-comparison:',
  'training-plan-folders:'
]
const LOGOUT_LOCAL_STORAGE_KEYS = new Set([
  'activities-list-columns-visibility',
  'profile-banner-dismissed',
  'profile:sport-overlap-alerts'
])
const LOGOUT_SESSION_STORAGE_PREFIXES = ['architect-view-mode:']
const LOGOUT_NUXT_STATE_KEYS = [
  'onboarding-status',
  'onboarding-status-loading',
  'profileQuotaSummary',
  'profileQuotaSummaryFetchedAt',
  'training-plan-folders:tree',
  'training-plan-folders:flat',
  'training-plan-folders:counts',
  'training-plan-folders:loading',
  'training-plan-folders:loaded',
  'workout-template-folders:tree',
  'workout-template-folders:flat',
  'workout-template-folders:counts',
  'workout-template-folders:loading',
  'workout-template-folders:loaded',
  'workout-template-folders:error'
]

function clearLogoutScopedLocalStorage() {
  if (!import.meta.client) return

  const keysToRemove: string[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (!key) continue

    if (
      LOGOUT_LOCAL_STORAGE_KEYS.has(key) ||
      LOGOUT_LOCAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      keysToRemove.push(key)
    }
  }

  keysToRemove.forEach((key) => localStorage.removeItem(key))
}

function clearLogoutScopedSessionStorage() {
  if (!import.meta.client) return

  const keysToRemove: string[] = []
  for (let index = 0; index < sessionStorage.length; index += 1) {
    const key = sessionStorage.key(index)
    if (!key) continue

    if (LOGOUT_SESSION_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      keysToRemove.push(key)
    }
  }

  keysToRemove.forEach((key) => sessionStorage.removeItem(key))
}

export function resetClientState() {
  if (!import.meta.client) return

  const userStore = useUserStore()
  userStore.user = null
  userStore.profile = null
  userStore.dataSyncStatus = null
  userStore.missingFields = []
  userStore.usesPower = true
  userStore.loading = false
  userStore.generating = false
  userStore.userLoading = false

  const activityStore = useActivityStore()
  activityStore.recentActivity = null
  activityStore.loading = false

  const integrationStore = useIntegrationStore()
  integrationStore.integrationStatus = null
  integrationStore.dataSyncStatus = null
  integrationStore.syncingData = false

  const recommendationStore = useRecommendationStore()
  recommendationStore.todayRecommendation = null
  recommendationStore.todayWorkouts = []
  recommendationStore.workoutsLoaded = false
  recommendationStore.workoutsFailed = false
  recommendationStore.loading = false
  recommendationStore.loadingWorkout = false
  recommendationStore.generating = false
  recommendationStore.generatingAdHoc = false

  const notificationStore = useNotificationStore()
  notificationStore.notifications = []
  notificationStore.unreadCount = 0
  notificationStore.total = 0
  notificationStore.page = 1
  notificationStore.loading = false
  notificationStore.isLoaded = false
  notificationStore.error = null

  const reportStore = useReportStore()
  reportStore.reports = []
  reportStore.status = 'idle'
  reportStore.generating = false
  reportStore.currentReport = null

  const checkinStore = useCheckinStore()
  checkinStore.currentCheckin = null
  checkinStore.loading = false
  checkinStore.error = null

  useWorkoutComparisonStore().clearAll()

  // Back to the initial values: the page stays mounted until the redirect.
  clearNuxtState(LOGOUT_NUXT_STATE_KEYS, { reset: true })
  clearNuxtData()
  clearPageState()

  clearLogoutScopedLocalStorage()
  clearLogoutScopedSessionStorage()
  forgetConnectLater()
  clearChatOutgoingQueue()
}
