import { useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'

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
  const error = ref<string | null>(null)

  let request = 0
  let currentPage = 1
  let currentLimit = 20
  function invalidate() {
    request++
    loading.value = false
  }
  const fetchNotifications = async (page = 1, limit = 20) => {
    const version = ++request
    currentPage = page
    currentLimit = limit
    loading.value = true
    error.value = null
    try {
      const data = await ($fetch as any)('/api/notifications', {
        query: { page, limit }
      })
      if (version !== request) return
      notifications.value = data.notifications
      total.value = data.total
      unreadCount.value = data.unreadCount
    } catch (err) {
      if (version !== request) return
      console.error('Failed to fetch notifications:', err)
      error.value = 'Failed to load notifications'
    } finally {
      if (version === request) loading.value = false
    }
  }

  /** Loads the shown page again, for what was missed. */
  const reload = () => fetchNotifications(currentPage, currentLimit)

  if (import.meta.client) useEventListener(window, 'focus', reload)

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
      n.read = true
      unreadCount.value = Math.max(0, unreadCount.value - 1)
    }

    const version = request
    try {
      await ($fetch as any)('/api/notifications/read', {
        method: 'PATCH',
        body: { id }
      })
    } catch (error) {
      console.error('Failed to mark notification as read:', error)
      // Roll back the optimistic update since the server never persisted it.
      if (n && wasUnread && version === request) {
        n.read = false
        unreadCount.value++
      }
    } finally {
      if (interrupted || version !== request) await fetchNotifications(currentPage, currentLimit)
    }
  }

  const markAllAsRead = async () => {
    const interrupted = loading.value
    invalidate()
    const version = request
    try {
      await ($fetch as any)('/api/notifications/read', {
        method: 'PATCH',
        body: { all: true }
      })
      if (version !== request) return
      notifications.value.forEach((n) => (n.read = true))
      unreadCount.value = 0
    } catch (error) {
      console.error('Failed to mark all notifications as read:', error)
    } finally {
      if (interrupted || version !== request) await fetchNotifications(currentPage, currentLimit)
    }
  }

  const addNotification = (notification: UserNotification) => {
    if (loading.value) void fetchNotifications(currentPage, currentLimit)
    else invalidate()
    const existingIndex = notifications.value.findIndex((item) => item.id === notification.id)

    // A new one moves every later page along, and only the server knows whether an answer
    // already counted it
    if (currentPage > 1) {
      void fetchNotifications(currentPage, currentLimit)
      return existingIndex === -1
    }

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
    loading,
    error,
    fetchNotifications,
    markAsRead,
    markAllAsRead,
    addNotification,
    applyRead,
    reload
  }
})
