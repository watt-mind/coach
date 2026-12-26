// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import AthleteProfileCard from '../../../../app/components/dashboard/AthleteProfileCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

afterEach(() => vi.unstubAllGlobals())

it('compares sleep and readiness with the days before, each on its own scale', async () => {
  const history = [
    { date: '2026-03-07', hoursSlept: 8, readiness: 9, readinessOutOf: 10 },
    { date: '2026-03-08', hoursSlept: 4, readiness: 7, readinessOutOf: 10 }
  ]
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string): Promise<any> => (url.includes('/wellness/trend') ? history : null))
  )
  const wrapper = await mountSuspended(AthleteProfileCard, { shallow: true })
  const card = wrapper.vm as any
  // The card asks for the history only when it shows a wellness figure
  const userStore = useUserStore()
  userStore.profile = { latestWellnessDate: '2026-03-08' } as any
  const metrics = ['sleep', 'readiness'].map((key) => ({ key, label: key, visible: true }))
  userStore.user = { dashboardSettings: { athleteProfile: { wellness: { metrics } } } } as any
  await card.fetchHistoryData()

  expect(card.getHistoryForKey('sleep')).toEqual([8, 4])
  expect(card.getHistoryForKey('readiness')).toEqual([90, 70])
  wrapper.unmount()
})

it('asks for today and the seven days that the load trend compares it with', async () => {
  const fetch = vi.fn(async (_url: string, _options?: any): Promise<any> => null)
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(AthleteProfileCard, { shallow: true })
  await (wrapper.vm as any).fetchHistoryData()
  await flushPromises()

  const call = fetch.mock.calls.find(([url]) => url === '/api/performance/pmc')
  expect(call?.[1].query.days).toBe(8)
  wrapper.unmount()
})
