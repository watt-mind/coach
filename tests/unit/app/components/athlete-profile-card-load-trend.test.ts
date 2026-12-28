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
    { date: '2026-03-06', hoursSlept: 8, readiness: 9, readinessOutOf: 10 },
    { date: '2026-03-07', hoursSlept: 6, readiness: 80 },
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
  // The sleep shown is a day older than the latest wellness day
  userStore.profile = {
    latestWellnessDate: '2026-03-08',
    recentSleepDate: '2026-03-07T00:00:00.000Z'
  } as any
  const metrics = ['sleep', 'readiness'].map((key) => ({ key, label: key, visible: true }))
  userStore.user = { dashboardSettings: { athleteProfile: { wellness: { metrics } } } } as any
  await card.fetchHistoryData()

  expect(card.getHistoryForKey('sleep')).toEqual([8])
  expect(card.getHistoryForKey('readiness')).toEqual([90, 80])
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

it('leaves out weights from before the first known FTP', async () => {
  const wrapper = await mountSuspended(AthleteProfileCard, { shallow: true })
  const card = wrapper.vm as any
  card.ftpHistory = [{ day: '2026-03-05', ftp: 300 }]
  card.weightHistory = [
    { date: '2026-03-01T00:00:00.000Z', weight: 80 },
    { date: '2026-03-05T00:00:00.000Z', weight: 75 }
  ]

  expect(card.wKgHistory).toEqual([4])
  wrapper.unmount()
})

it('does not compare the latest VO2max with itself', async () => {
  const history = [
    { date: '2026-03-06', vo2max: 50 },
    { date: '2026-03-08', vo2max: 55 }
  ]
  vi.stubGlobal(
    '$fetch',
    vi.fn(async (url: string): Promise<any> => (url.includes('/wellness/trend') ? history : null))
  )
  const wrapper = await mountSuspended(AthleteProfileCard, { shallow: true })
  const card = wrapper.vm as any
  const userStore = useUserStore()
  userStore.profile = { latestWellnessDate: '2026-03-08T00:00:00.000Z' } as any
  const metrics = [{ key: 'vo2max', label: 'vo2max', visible: true }]
  userStore.user = { dashboardSettings: { athleteProfile: { wellness: { metrics } } } } as any
  await card.fetchHistoryData()

  expect(card.getHistoryForKey('vo2max')).toEqual([50])
  wrapper.unmount()
})
