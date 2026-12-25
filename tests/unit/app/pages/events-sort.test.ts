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
mockNuxtImport('useFormat', () => () => ({
  getUserLocalDate: () => new Date('2026-07-01T00:00:00Z')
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
