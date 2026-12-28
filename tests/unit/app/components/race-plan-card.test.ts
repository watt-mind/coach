// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import RacePlanCard from '../../../../app/components/events/RacePlanCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' })),
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

const event = { id: 'race', date: '2026-07-12', updatedAt: '2026-06-10T12:00:00Z' }

it('keeps the edited event’s result when the original plan arrives last', async () => {
  const first = Promise.withResolvers<unknown>()
  const fetch = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ plan: null })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(RacePlanCard, { shallow: true, props: { event } })
  await wrapper.setProps({ event: { ...event, updatedAt: '2026-06-10T12:01:00Z' } })
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(2)
  first.resolve({ plan: { week: [] } })
  await flushPromises()
  expect(wrapper.find('u-card-stub').exists()).toBe(false)
})

it('does not request the same plan again when the event is refreshed unchanged', async () => {
  const fetch = vi.fn().mockResolvedValue({ plan: null })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(RacePlanCard, { shallow: true, props: { event } })
  await wrapper.setProps({ event: { ...event } })
  expect(fetch).toHaveBeenCalledTimes(1)
})
