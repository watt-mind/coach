// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useNotificationStore } from '../../../../app/stores/notifications'

const add = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add }))
mockNuxtImport('useAppTranslate', () => () => ({ t: (key: string) => key }))

const item = (id: string) => ({ id, read: false }) as any

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.unstubAllGlobals())

it('reloads a later page for a live notification instead of adding to it', async () => {
  // The answer already counts the new notification, which is on page one
  const answer = { notifications: [item('old')], total: 41, unreadCount: 41 }
  const fetch = vi.fn().mockResolvedValue(answer)
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  await store.fetchNotifications(2, 20)

  expect(store.addNotification(item('new'))).toBe(true)
  await flushPromises()

  expect(fetch).toHaveBeenCalledTimes(2)
  expect(store.notifications.map((n) => n.id)).toEqual(['old'])
  expect(store.total).toBe(41)
  expect(store.unreadCount).toBe(41)
})

it('keeps live arrivals off page two if switching to page one fails', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ notifications: [item('old')], total: 21, unreadCount: 1 })
    .mockRejectedValue(new Error('offline'))
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  await store.fetchNotifications(2, 20)
  const switching = store.fetchNotifications(1, 20)
  store.addNotification(item('new'))
  await switching
  await flushPromises()

  expect(store.page).toBe(2)
  expect(store.notifications.map((n) => n.id)).toEqual(['old'])
})

it('keeps the first page at its size', async () => {
  const notifications = [item('b'), item('a')]
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ notifications, total: 2, unreadCount: 2 }))
  const store = useNotificationStore()
  await store.fetchNotifications(1, 2)

  store.addNotification(item('c'))

  expect(store.notifications.map((n) => n.id)).toEqual(['c', 'b'])
  expect(store.total).toBe(3)
})

it('keeps a read item read on late delivery of its creation event', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({}))
  const store = useNotificationStore()
  store.addNotification(item('a'))
  await store.markAsRead('a')
  expect(store.addNotification(item('a'))).toBe(false)
  expect(store.notifications[0]?.read).toBe(true)
  expect(store.unreadCount).toBe(0)
})

it('loads again only when another device read something this one shows as unread', async () => {
  const answer = { notifications: [item('a')], total: 1, unreadCount: 1 }
  const fetch = vi.fn().mockResolvedValue(answer)
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  await store.fetchNotifications()

  store.applyRead({ id: 'a' })
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(2)

  store.notifications[0]!.read = true
  store.applyRead({ id: 'a' })
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('stays on the loaded page when another one can not be loaded', async () => {
  const answer = { notifications: [item('a')], total: 41, unreadCount: 0 }
  const fetch = vi.fn().mockResolvedValueOnce(answer).mockRejectedValueOnce(new Error('offline'))
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  await store.fetchNotifications(1, 20)

  const next = store.fetchNotifications(2, 20)
  expect(store.page).toBe(2)
  await next

  expect(store.error).toBeTruthy()
  expect(store.page).toBe(1)
  expect(store.notifications.map((n) => n.id)).toEqual(['a'])
})

it('retries the page that failed, not the one that is shown', async () => {
  const fetch = vi.fn().mockResolvedValue({ notifications: [item('a')], total: 25 })
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  await store.fetchNotifications(1, 20)
  fetch.mockRejectedValueOnce(new Error('offline'))
  await store.fetchNotifications(2, 20)
  expect(store.page).toBe(1)

  await store.retry()

  expect(fetch.mock.lastCall![1].query).toEqual({ page: 2, limit: 20 })
  expect(store.page).toBe(2)
})

it.each(['single', 'all'])('reports a failed %s read and allows retry', async (scope) => {
  add.mockClear()
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  store.addNotification(item('a'))
  const read = () => (scope === 'all' ? store.markAllAsRead() : store.markAsRead('a'))

  await read()
  expect(store.unreadCount).toBe(1)
  expect(store.notifications[0]?.read).toBe(false)
  expect(add).toHaveBeenCalledWith({ title: 'notifications_read_failed', color: 'error' })

  await read()
  expect(store.unreadCount).toBe(0)
  expect(store.notifications[0]?.read).toBe(true)
  expect(add).toHaveBeenCalledTimes(1)
})

it('restores both unread notices when two reads and the reload fail offline', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockRejectedValue(new Error('offline')))
  const store = useNotificationStore()
  store.addNotification(item('a'))
  store.addNotification(item('b'))

  await Promise.all([store.markAsRead('a'), store.markAsRead('b')])

  expect(store.unreadCount).toBe(2)
  expect(store.notifications.map((n) => n.read)).toEqual([false, false])
})

it('keeps a successful mark-all when an earlier individual read fails', async () => {
  const read = Promise.withResolvers<undefined>()
  vi.stubGlobal(
    '$fetch',
    vi
      .fn()
      .mockReturnValueOnce(read.promise)
      .mockResolvedValueOnce({})
      .mockRejectedValue(new Error('offline'))
  )
  const store = useNotificationStore()
  store.addNotification(item('a'))
  store.addNotification(item('b'))
  const first = store.markAsRead('a')
  await store.markAllAsRead()
  read.reject(new Error('offline'))
  await first

  expect(store.unreadCount).toBe(0)
  expect(store.notifications.map((n) => n.read)).toEqual([true, true])
})

it('sends one mark-all request for repeated presses while the first is pending', async () => {
  const fetch = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  store.addNotification(item('a'))
  await Promise.all([store.markAllAsRead(), store.markAllAsRead()])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(store.unreadCount).toBe(0)
})

it('returns to the last available page when workout notices disappear', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ notifications: [item('old')], total: 21, unreadCount: 1 })
    .mockResolvedValueOnce({ notifications: [], total: 20, unreadCount: 1 })
    .mockResolvedValueOnce({ notifications: [item('current')], total: 20, unreadCount: 1 })
  vi.stubGlobal('$fetch', fetch)
  const store = useNotificationStore()
  await store.fetchNotifications(2, 20)
  await store.reload()

  expect(store.page).toBe(1)
  expect(store.notifications.map((n) => n.id)).toEqual(['current'])
})
