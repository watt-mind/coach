// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import EventsPage from '../../../../app/pages/events/index.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))
// The athlete is still on the evening of July 1 while UTC is already on July 2.
mockNuxtImport('useLocalizedDate', () => () => ({
  formatLocalizedDateRange: () => '',
  formatLocalizedDate: () => ''
}))
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-07-01T00:00:00Z'),
  formatDateUTC: (date: Date) => date.toISOString().slice(0, 10)
}))

it("lists today's race first until the athlete's day ends", async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-07-02T03:30:00Z'))
  vi.stubGlobal(
    '$fetch',
    vi.fn().mockResolvedValue([
      { id: 'later', date: '2026-07-05T00:00:00.000Z' },
      { id: 'today', date: '2026-07-01T00:00:00.000Z' }
    ])
  )

  const wrapper = await mountSuspended(EventsPage, { shallow: true })
  const vm = wrapper.vm as any
  await vm.fetchEvents()
  await flushPromises()

  expect(vm.events.map((event: any) => event.id)).toEqual(['today', 'later'])
  wrapper.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('counts calendar days for noon races', async () => {
  const Table = (await import('../../../../app/components/events/EventTable.vue')).default
  const w = await mountSuspended(Table, {
    shallow: true,
    props: { events: [], loading: false, currentPage: 1, totalEvents: 0 }
  })
  expect((w.vm as any).daysUntil('2026-07-02T12:00:00Z')).toBe(1)
})

it('clamps the page after the last result disappears', async () => {
  const request = vi
    .fn()
    .mockResolvedValue(Array.from({ length: 21 }, (_, id) => ({ id, date: '2026-07-01' })))
  vi.stubGlobal('$fetch', request)
  const w = await mountSuspended(EventsPage, { shallow: true })
  const vm = w.vm as any
  vm.currentPage = 2
  request.mockResolvedValue([{ id: 1, date: '2026-07-01' }])
  await vm.fetchEvents()
  expect(vm.currentPage).toBe(1)
  expect(vm.paginatedEvents).toHaveLength(1)
})

it('retries a failed list load without showing the empty state', async () => {
  const request = vi.fn().mockRejectedValue(new Error('offline'))
  vi.stubGlobal('$fetch', request)
  const w = await mountSuspended(EventsPage, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body"/></div>' },
        UButton: { template: '<button><slot/></button>' }
      }
    }
  })
  await flushPromises()
  expect(w.text()).toContain('page_toast_load_failed')
  expect(w.findComponent({ name: 'EventTable' }).exists()).toBe(false)
  request.mockResolvedValue([])
  await w.get('button').trigger('click')
  await flushPromises()
  expect(w.findComponent({ name: 'EventTable' }).exists()).toBe(true)
})

it('shows the elevation of a flat race', async () => {
  const Table = (await import('../../../../app/components/events/EventTable.vue')).default
  const w = await mountSuspended(Table, {
    shallow: true,
    props: { events: [], loading: false, currentPage: 1, totalEvents: 0 }
  })
  expect(JSON.stringify((w.vm as any).details({ type: 'Run', elevation: 0 }))).toContain(
    'table_elevation'
  )
})

it('keeps the selected event available for another delete attempt', async () => {
  const request = vi.fn().mockResolvedValue([])
  vi.stubGlobal('$fetch', request)
  const vm = (await mountSuspended(EventsPage, { shallow: true })).vm as any
  await flushPromises()
  vm.confirmDeleteEvent({ id: 'race', title: 'Race' })
  request.mockRejectedValueOnce(new Error('offline'))
  await vm.deleteEvent()
  expect(vm.isDeleteModalOpen).toBe(true)
  expect(vm.eventToDelete.id).toBe('race')
  await vm.deleteEvent()
  expect(vm.isDeleteModalOpen).toBe(false)
})
