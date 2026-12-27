// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import Notifications from '../../../../app/pages/notifications.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

afterEach(() => vi.unstubAllGlobals())

it('gives the bell its latest notifications back when a later page is left', async () => {
  const fetch = vi.fn().mockResolvedValue({
    notifications: [{ id: 'a', title: 'A', message: 'B' }],
    total: 41,
    unreadCount: 0
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(Notifications, {
    shallow: true,
    global: { stubs: { UDashboardPanel: { template: '<div><slot name="body" /></div>' } } }
  })
  await flushPromises()
  wrapper.findComponent({ name: 'UPagination' }).vm.$emit('update:page', 2)
  await flushPromises()
  expect(fetch.mock.lastCall![1].query.page).toBe(2)

  wrapper.unmount()

  expect(fetch.mock.lastCall![1].query.page).toBe(1)
})

it('asks for the latest notifications again when leaving a later page failed', async () => {
  const fetch = vi.fn().mockResolvedValue({ notifications: [{ id: 'a' }], total: 41 })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(Notifications, { shallow: true })
  await flushPromises()
  const store = useNotificationStore()
  await store.fetchNotifications(2, 20)

  fetch.mockRejectedValueOnce(new Error('offline'))
  wrapper.unmount()
  await flushPromises()
  await store.reload()

  expect(fetch.mock.lastCall![1].query.page).toBe(1)
})
