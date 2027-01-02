// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import RacePlanCard from '../../../../../app/components/events/RacePlanCard.vue'
import { predictRace, thresholdEffort } from '../../../../../shared/race-plan'

vi.mock('@tolgee/vue', async (original) => {
  const { ref } = await import('vue')
  return {
    ...(await original<typeof import('@tolgee/vue')>()),
    useTolgee: () => ref({ getLanguage: () => 'en' }),
    useTranslate: () => ({
      t: ref((key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key))
    })
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
})
it('retires the race plan after local midnight when the event page stays open', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  try {
    vi.setSystemTime(new Date('2027-01-02T07:59:30Z'))
    useUserStore().profile = null
    useCookie<string | null>('cw_tz').value = 'America/Los_Angeles'
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ plan: { week: [] } })
      .mockResolvedValue({ plan: null })
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountSuspended(RacePlanCard, {
      props: { event: { id: 'e', date: '2027-01-01', updatedAt: '2026-12-26' } }
    })
    await flushPromises()
    expect(wrapper.text()).toContain('race_plan_title')
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    expect(wrapper.text()).not.toContain('race_plan_title')
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})

it('explains the conservative target without claiming a zero-length run', async () => {
  const prediction = predictRace({
    distanceM: 42195,
    threshold: thresholdEffort(3),
    longestRunM: 0,
    efforts: [],
    now: new Date()
  })
  vi.stubGlobal('$fetch', async () => ({ plan: { prediction, week: [] } }))
  const wrapper = await mountSuspended(RacePlanCard, {
    props: { event: { id: 'e', date: '2027-01-02', updatedAt: '2026-12-26' } }
  })
  await flushPromises()
  expect(wrapper.text()).toContain('race_plan_no_long_run')
  wrapper.unmount()
})

it("dates the supporting run by the athlete's timezone", async () => {
  useUserStore().profile = null
  useCookie<string | null>('cw_tz').value = 'Pacific/Kiritimati'
  const prediction = predictRace({
    distanceM: 10000,
    threshold: null,
    longestRunM: 12000,
    efforts: [
      {
        distanceM: 5000,
        durationSec: 1200,
        workout: { id: 'w', title: 'Run', date: '2026-01-01T10:30:00.000Z' }
      }
    ],
    now: new Date('2026-01-10T00:00:00Z')
  })
  vi.stubGlobal('$fetch', async () => ({ plan: { prediction, week: [] } }))
  const wrapper = await mountSuspended(RacePlanCard, {
    props: { event: { id: 'e', date: '2027-01-02', updatedAt: '2026-12-26' } }
  })
  await flushPromises()
  expect(wrapper.text()).toContain('Jan 2')
  wrapper.unmount()
})

it('shows the power target, or asks for the duration it needs', async () => {
  const open = async (plan: object) => {
    vi.stubGlobal('$fetch', async () => ({ plan: { prediction: null, week: [], ...plan } }))
    const wrapper = await mountSuspended(RacePlanCard, {
      props: { event: { id: 'e', date: '2027-01-02', updatedAt: '2026-12-26' } }
    })
    await flushPromises()
    return wrapper
  }
  const power = {
    watts: { low: 185, high: 205 },
    percent: { low: 74, high: 81 },
    ftp: 250,
    seconds: 18000,
    isLeg: false,
    climbWatts: 225,
    shortLongestRideSec: 7200
  }
  const shown = await open({ power })
  expect(shown.text()).toContain('race_plan_power_range {"from":"185","to":"205"}')
  expect(shown.text()).toContain('race_plan_power_ride {"time":"5:00:00"}')
  expect(shown.text()).toContain('race_plan_power_climbs {"watts":"225"}')
  expect(shown.text()).toContain('race_plan_power_long_ride {"time":"2:00:00"}')
  shown.unmount()

  clearPageState()
  const asking = await open({ power: null, powerNeedsDuration: true, hasNutrition: false })
  await asking.find('button').trigger('click')
  expect(asking.emitted('edit')).toHaveLength(1)
  asking.unmount()

  clearPageState()
  const without = await open({ power: null, powerNeedsDuration: false })
  expect(without.text()).not.toContain('race_plan_power')
  without.unmount()
})
