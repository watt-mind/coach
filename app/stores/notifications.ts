import { CHAT_REVIEW_NOTICE_LINK } from '~~/shared/chat-review-notice'
import { useEventListener } from '@vueuse/core'
import type { TolgeeInstance } from '@tolgee/vue'
import { defineStore } from 'pinia'
import { currentLanguage } from '~/utils/date-locale'

export interface UserNotification {
  id: string
  userId: string
  title: string
  message: string
  icon?: string
  link?: string
  read: boolean
  createdAt: string
}

export const useNotificationStore = defineStore('notifications', () => {
  const notifications = ref<UserNotification[]>([])
  const unreadCount = ref(0)
  const total = ref(0)
  const loading = ref(false)
  /** The list was loaded once; before that nobody knows whether it is empty. */
  const isLoaded = ref(false)
  const error = ref<string | null>(null)

  const markingAll = ref(false)
  const optimisticReads = new Set<UserNotification>()
  const toast = useToast()
  const { t } = useAppTranslate('dashboard')

  function reportReadFailure() {
    toast.add({ title: t('notifications_read_failed'), color: 'error' })
  }

  let request = 0
  /** The page that is shown, or on its way. */
  const page = ref(1)
  let currentLimit = 20
  let loaded = { page: 1, limit: 20 }
  let failed: typeof loaded | null = null
  function invalidate() {
    request++
    loading.value = false
  }
  const fetchNotifications = async (nextPage = 1, limit = 20) => {
    const version = ++request
    page.value = nextPage
    currentLimit = limit
    loading.value = true
    error.value = null
    failed = null
    try {
      const data = await usePageFetch()('/api/notifications', {
        query: { page: nextPage, limit, lang: currentLanguage() }
      })
      if (version !== request) return
      const lastPage = Math.max(1, Math.ceil(data.total / limit))
      if (nextPage > lastPage) {
        await fetchNotifications(lastPage, limit)
        return
      }
      optimisticReads.clear()
      notifications.value = data.notifications
      total.value = data.total
      unreadCount.value = data.unreadCount
      isLoaded.value = true
      loaded = { page: nextPage, limit }
    } catch (err) {
      if (version !== request) return
      if (import.meta.server) throw err
      console.error('Failed to fetch notifications:', err)
      error.value = 'Failed to load notifications'
      failed = { page: nextPage, limit }
      // The rows of the last loaded page are still shown
      page.value = loaded.page
      currentLimit = loaded.limit
    } finally {
      if (version === request) loading.value = false
    }
  }

  /** Loads the shown page again, for what was missed. */
  const reload = () => fetchNotifications(page.value, currentLimit)

  /** Asks again for the page that could not be loaded. */
  const retry = () => (failed ? fetchNotifications(failed.page, failed.limit) : reload())

  if (import.meta.client) {
    useEventListener(window, 'focus', reload)
    // The server writes some of them in the language of the page
    const { $tolgee } = useNuxtApp() as { $tolgee?: TolgeeInstance }
    $tolgee?.on('language', () => {
      if (request) void reload()
    })
  }

  /** Something was marked as read, here or on another device. */
  const applyRead = ({ id, all }: { id?: string; all?: boolean }) => {
    const isKnown = all
      ? unreadCount.value === 0
      : notifications.value.some((n) => n.id === id && n.read)
    // An answer on its way can still hold the old state
    if (loading.value || !isKnown) void reload()
  }

  const markAsRead = async (id: string) => {
    const n = notifications.value.find((n) => n.id === id)
    const wasUnread = !!n && !n.read

    // Optimistically flip local/store state first so the badge count and
    // read styling update immediately, before the network round-trip
    // resolves. This also means callers that `await markAsRead(id)` before
    // navigating still see the optimistic UI update right away, while the
    // actual API call below is guaranteed to complete (or fail) before that
    // await resolves - it is never left dangling/cancelled by a route change.
    const interrupted = loading.value && wasUnread
    if (n && wasUnread) {
      invalidate()
      optimisticReads.add(n)
      n.read = true
      unreadCount.value = Math.max(0, unreadCount.value - 1)
    }

    const version = request
    try {
      await ($fetch as any)('/api/notifications/read', {
        method: 'PATCH',
        timeout: 60_000,
        body: { id }
      })
      if (n) optimisticReads.delete(n)
      return true
    } catch {
      reportReadFailure()
      if (n && wasUnread && optimisticReads.delete(n)) {
        const row = notifications.value.find((item) => item.id === id)
        if (row) row.read = false
        unreadCount.value++
      }
      return false
    } finally {
      if (interrupted || version !== request) await fetchNotifications(page.value, currentLimit)
    }
  }

  const markAllAsRead = async () => {
    if (markingAll.value) return
    markingAll.value = true
    const interrupted = loading.value
    invalidate()
    const version = request
    try {
      const data = await ($fetch as any)('/api/notifications/read', {
        method: 'PATCH',
        timeout: 60_000,
        body: { all: true }
      })
      optimisticReads.clear()
      if (version !== request) return
      notifications.value.forEach((n) => {
        if (n.link !== CHAT_REVIEW_NOTICE_LINK) n.read = true
      })
      unreadCount.value = data?.unreadCount ?? 0
    } catch {
      reportReadFailure()
    } finally {
      markingAll.value = false
      if (interrupted || version !== request) await fetchNotifications(page.value, currentLimit)
    }
  }

  const addNotification = (notification: UserNotification) => {
    const existingIndex = notifications.value.findIndex((item) => item.id === notification.id)

    // A new one moves every later page along, and only the server knows whether an answer
    // already counted it
    if (page.value > 1 || loaded.page > 1) {
      void reload()
      return existingIndex === -1
    }

    if (loading.value) void reload()
    else invalidate()

    if (existingIndex !== -1) {
      notifications.value[existingIndex] = {
        ...notification,
        read: notifications.value[existingIndex]!.read
      }
      return false
    }

    notifications.value.unshift(notification)
    if (notifications.value.length > currentLimit) notifications.value.length = currentLimit
    unreadCount.value++
    total.value++
    return true
  }

  return {
    notifications,
    unreadCount,
    total,
    page,
    loading,
    isLoaded,
    error,
    fetchNotifications,
    markAsRead,
    markAllAsRead,
    markingAll,
    addNotification,
    applyRead,
    reload,
    retry
  }
})
