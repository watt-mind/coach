// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, defineComponent, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import NextFueling from '../../../../app/components/nutrition/NextFueling.vue'
import FuelingCard from '../../../../app/components/dashboard/NutritionFuelingCard.vue'
import SummaryCards from '../../../../app/components/fitness/FitnessSummaryCards.vue'
import ScoresCard from '../../../../app/components/dashboard/PerformanceScoresCard.vue'
import PlanDashboard from '../../../../app/components/plans/PlanDashboard.vue'
import EfficiencyCard from '../../../../app/components/performance/PerformanceEfficiencyCard.vue'
import IntensityCard from '../../../../app/components/performance/PerformanceIntensityDistributionCard.vue'
import VolumeCard from '../../../../app/components/performance/PerformanceVolume.vue'
import Fitness from '../../../../app/pages/fitness/index.vue'
import NutritionPage from '../../../../app/pages/nutrition/index.vue'

vi.mock('@tolgee/vue', () => {
  const t = (key: string, values?: { count?: number }) =>
    values?.count === undefined ? key : `${key}:${values.count}`
  ;(t as any).value = t
  return {
    useTranslate: () => ({ t }),
    useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
  }
})
/** Answers with an empty list, except for the one address that is offline. */
function answerExcept(failing: string) {
  const request = vi.fn(async (url: string) => {
    if (url === failing) throw new Error('offline')
    return [] as unknown[]
  })
  vi.stubGlobal('$fetch', request)
  return {
    /** The addresses asked for since the last call. */
    asked: () => {
      const urls = request.mock.calls.map(([url]) => url)
      request.mockClear()
      return urls
    }
  }
}
mockNuxtImport('useRecoveryContext', () => () => ({
  items: ref([]),
  activeToday: ref([]),
  refresh: vi.fn()
}))
mockNuxtImport('useNutritionDay', () => () => ({
  nutrition: ref({ date: '2026-03-08' }),
  settings: ref(null),
  loading: ref(false),
  error: ref(null),
  isPartial: ref(true),
  timeline: ref([]),
  fuelState: ref(1),
  load: vi.fn(async () => {})
}))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Lets the page see that it is another day, as when its tab comes back. */
async function comeBack(time: string) {
  vi.setSystemTime(new Date(time))
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  for (const state of ['hidden', 'visible'] as const) {
    visibility.mockReturnValue(state)
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    await flushPromises()
  }
  visibility.mockRestore()
}

describe('failed loads', () => {
  it('stops recommending a window that ended and could not be replaced', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-08T10:00:00Z') })
    const nextWindow = {
      type: 'PRE_WORKOUT',
      startTime: '2026-03-08T09:00:00Z',
      endTime: '2026-03-08T10:02:00Z',
      targetCarbs: 40,
      requiredCarbs: 40
    }
    const wrapper = await mountSuspended(NextFueling, {
      shallow: true,
      props: { feed: { nextWindow } }
    })

    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(wrapper.text()).toContain('load_error_feed')
    expect(wrapper.text()).not.toContain('next_title_now')

    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(wrapper.emitted('stale')!.length).toBe(2)

    await wrapper.setProps({
      feed: { nextWindow: { ...nextWindow, endTime: '2026-03-08T12:00:00Z' } }
    })
    expect(wrapper.text()).not.toContain('load_error_feed')
    wrapper.unmount()
  })

  it('believes a feed that still names the window, and leaves a hidden tab alone', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-08T10:00:00Z') })
    const nextWindow = {
      type: 'PRE_WORKOUT',
      startTime: '2026-03-08T09:00:00Z',
      endTime: '2026-03-08T10:02:00Z',
      targetCarbs: 40,
      requiredCarbs: 40
    }
    const wrapper = await mountSuspended(NextFueling, {
      shallow: true,
      props: { feed: { nextWindow } }
    })
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(wrapper.emitted('stale')).toHaveLength(1)
    // The clock of the server is a few minutes behind
    await wrapper.setProps({ feed: { nextWindow: { ...nextWindow } } })
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(wrapper.text()).not.toContain('load_error_feed')

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(wrapper.emitted('stale')).toHaveLength(1)
    visibility.mockRestore()
    wrapper.unmount()
  })

  it('says that the FTP could not be loaded, and loads only that again', async () => {
    const url = '/api/performance/ftp-evolution'
    const { asked } = answerExcept(url)
    const wrapper = await mountSuspended(Fitness, { shallow: true })
    await flushPromises()
    const vm = wrapper.vm as any
    expect(vm.ftpError).toBeTruthy()
    asked()
    vm.retryTraining()
    await flushPromises()
    expect(asked()).toEqual([url])
    wrapper.unmount()
  })

  it.each([
    ['efficiency', EfficiencyCard, '/api/scores/efficiency-trends', 'chart_no_efficiency'],
    ['intensity', IntensityCard, '/api/analytics/weekly-zones', 'zones_empty'],
    ['volume', VolumeCard, '/api/activity/highlights', 'highlights_too_little_data']
  ])('shows a failed %s request as failed, not as empty', async (_name, card, url, empty) => {
    const { asked } = answerExcept(url)
    const wrapper = await mountSuspended(card as any, {
      props: { settings: {}, period: 12, periodLabel: '', periodOptions: [] },
      global: { stubs: { UiFold: { template: '<div><slot /></div>' } } }
    })
    await flushPromises()
    expect(wrapper.text()).toContain('pmc_load_error')
    expect(wrapper.text()).not.toContain(empty)
    asked()
    await wrapper.get('[role="alert"] + button').trigger('click')
    await flushPromises()
    expect(asked()).toEqual([url])
    wrapper.unmount()
  })

  it('does not offer to generate a journal that could not be read', async () => {
    const card = await mountSuspended(FuelingCard, {
      shallow: true,
      props: { nutrition: null, nutritionDate: '2026-03-08', activeFeed: null, loadFailed: true }
    })
    expect(card.text()).toContain('detail_load_error')
    expect(card.text()).not.toContain('nutrition_fueling_empty_unlock')
  })

  it('shows no weekly load instead of zero', async () => {
    const wrapper = await mountSuspended(SummaryCards, {
      props: {
        loadingFTP: false,
        ftpData: null,
        loadingPMC: false,
        pmcData: null,
        ctlChange: 0,
        currentWeekTss: null,
        avgWeeklyTss: null,
        loadFailed: true
      }
    })
    expect(wrapper.text()).toContain('pmc_load_error')
    expect(wrapper.text()).not.toContain('0')
  })

  it('does not calculate a longer period from the days of the shorter one', async () => {
    let fail = false
    vi.stubGlobal('$fetch', async (url: string) => {
      if (url === '/api/wellness' && fail) throw new Error('offline')
      return []
    })
    const wrapper = await mountSuspended(Fitness, { shallow: true })
    const vm = wrapper.vm as any
    await flushPromises()

    fail = true
    vm.selectedPeriod = 3650
    await flushPromises()
    expect(vm.isPeriodIncomplete).toBe(true)

    // The loaded days cover a shorter period
    vm.selectedPeriod = 7
    await flushPromises()
    expect(vm.isPeriodIncomplete).toBe(false)
    wrapper.unmount()
  })

  it('offers Retry when the new day of an open Fitness page cannot be loaded', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-08T12:00:00Z') })
    let fail = false
    vi.stubGlobal('$fetch', async (url: string) => {
      if (url === '/api/wellness' && fail) throw new Error('offline')
      return []
    })
    const wrapper = await mountSuspended(Fitness, { shallow: true })
    const vm = wrapper.vm as any
    await flushPromises()

    fail = true
    await comeBack('2026-03-09T12:00:00Z')
    expect(vm.isPeriodOutdated).toBe(true)

    fail = false
    await vm.fetchWellness()
    expect(vm.isPeriodOutdated).toBe(false)
    wrapper.unmount()
  })

  it('takes back the warning of the fueling window once it has loaded after all', async () => {
    let fail = true
    vi.stubGlobal('$fetch', async (url: string) => {
      if (url === '/api/nutrition/active-feed' && fail) throw new Error('offline')
      return null
    })
    const wrapper = await mountSuspended(NutritionPage, { shallow: true })
    const vm = wrapper.vm as any
    await flushPromises()
    expect(vm.warnings).toContain('load_error_feed')

    fail = false
    await vm.refreshActiveFeed()
    expect(vm.warnings).not.toContain('load_error_feed')
    wrapper.unmount()
  })

  it('warns that a part of the nutrition day is missing', async () => {
    vi.stubGlobal('$fetch', async () => null)
    const wrapper = await mountSuspended(NutritionPage, { shallow: true })
    await flushPromises()
    expect((wrapper.vm as any).warnings).toContain('detail_partial_warning')
  })
})

describe('change of day', () => {
  it('loads the Fitness figures of the new day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-08T12:00:00Z') })
    const urls: string[] = []
    vi.stubGlobal('$fetch', async (url: string) => {
      urls.push(url)
      return []
    })
    const wrapper = await mountSuspended(Fitness, { shallow: true })
    await flushPromises()
    urls.length = 0

    await comeBack('2026-03-09T12:00:00Z')

    expect(urls).toContain('/api/wellness')
    expect(urls).toContain('/api/performance/ftp-evolution')
    expect(urls).toContain('/api/performance/pmc')
    wrapper.unmount()
  })

  it('stops calling the reading of yesterday today’s', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-08T12:00:00Z') })
    let reading!: ReturnType<typeof useRecoveryReading>
    const wellness = [{ date: '2026-03-08T00:00:00Z', hrv: 60 }]
    const wrapper = await mountSuspended(
      defineComponent({
        setup() {
          reading = useRecoveryReading(() => ({ wellness, baselineDays: 30, deviations: 1 }))
          return () => null
        }
      })
    )
    expect(reading.isFromToday.value).toBe(true)

    await comeBack('2026-03-09T12:00:00Z')

    expect(reading.isFromToday.value).toBe(false)
    wrapper.unmount()
  })

  it('counts the age of a score in calendar days', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-04T12:00:00Z') })
    vi.stubGlobal('$fetch', async () => ({ lastUpdated: '2026-01-01T18:00:00Z' }))
    const card = (await mountSuspended(ScoresCard, { shallow: true })).vm as any
    expect(card.formatScoreDate('2026-01-01T18:00:00Z')).toBe('athlete_profile_days_ago:3')
  })

  it('drops the warning of a week that has ended', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-22T12:00:00Z') })
    vi.stubGlobal('$fetch', async () => [])
    const day = (date: number) => `2026-03-${date}T00:00:00.000Z`
    const week = {
      id: 'week-1',
      weekNumber: 1,
      startDate: day(16),
      endDate: day(22),
      tssTarget: 100,
      workouts: [{ id: 'ride', date: day(22), tss: 200 }]
    }
    const wrapper = await mountSuspended(PlanDashboard, {
      shallow: true,
      props: {
        plan: { id: 'plan-1', blocks: [{ id: 'block-1', type: 'BASE', weeks: [week] }] } as any
      }
    })
    const vm = wrapper.vm as any
    vm.selectedBlockId = 'block-1'
    vm.selectedWeekId = 'week-1'
    await nextTick()
    expect(vm.weekExcess).not.toBeNull()

    await comeBack('2026-03-23T12:00:00Z')

    expect(vm.weekExcess).toBeNull()
    wrapper.unmount()
  })
})
