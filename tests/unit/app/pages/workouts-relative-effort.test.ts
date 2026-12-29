// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import Page from '../../../../app/pages/workouts/index.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const { store } = vi.hoisted(() => ({
  store: {
    user: {
      dashboardSettings: {
        workoutCharts: {
          trainingLoad: {
            type: 'line',
            showPoints: true,
            smooth: false,
            opacity: 0.25,
            showTarget: true,
            targetValue: 75
          },
          weeklyVolume: {
            type: 'line',
            showPoints: true,
            smooth: true,
            opacity: 0,
            showTarget: true,
            targetValue: 5
          },
          relativeEffort: {
            type: 'bar',
            smooth: false,
            showPoints: false,
            yScale: 'fixed',
            yMin: 100,
            showTarget: true,
            targetValue: 250
          }
        }
      }
    }
  }
}))
mockNuxtImport('useUserStore', () => () => store)

describe('Relative Effort chart settings', () => {
  it('draws the chart as it was set up', async () => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = await mountSuspended(Page, { shallow: true })
    await flushPromises()
    const vm = wrapper.vm as any

    const [, , score, target] = vm.relativeEffortData.datasets
    expect(score).toMatchObject({ type: 'bar', tension: 0 })
    expect(score.pointRadius({ dataIndex: 0 })).toBe(0)
    expect(target.data.every((value: number) => value === 250)).toBe(true)
    expect(vm.relativeEffortChartOptions.scales.y).toMatchObject({ min: 100, beginAtZero: false })
  })
})

describe('workout list averages', () => {
  it('include the days and weeks before the first one shown', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
    // The six days before the 30 shown, and one workout in each of the three weeks before the 8
    const workouts = [
      ...[30, 31, 32, 33, 34, 35].map((days) => ({ date: daysAgo(days), tss: 70 })),
      ...[56, 63, 70].map((days) => ({ date: daysAgo(days), durationSec: 4 * 3600 }))
    ]
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) =>
        url === '/api/workouts' ? workouts.map((workout, id) => ({ id, ...workout })) : []
      )
    )
    const wrapper = await mountSuspended(Page, { shallow: true })
    await flushPromises()
    const vm = wrapper.vm as any

    const [daily, dailyAverage] = vm.trainingLoadData.datasets
    expect(daily.data).toHaveLength(30)
    expect(dailyAverage.data[0]).toBe(60)

    const [weekly, weeklyAverage] = vm.weeklyVolumeData.datasets
    expect(weekly.data).toHaveLength(8)
    expect(weeklyAverage.data[0]).toBeGreaterThan(weekly.data[0] / 4)
  })
})

it('compares the thirty days of training load shown with the preceding thirty days', async () => {
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
  const wrapper = await mountSuspended(Page, { shallow: true })
  await flushPromises()
  const vm = wrapper.vm as any
  vm.allWorkouts = [0, 29, 30, 59, 60].map((days, id) => ({
    id,
    date: new Date(vm.localDay.getTime() - days * 86_400_000).toISOString(),
    tss: [50, 70, 30, 50, 100][id]
  }))

  expect(vm.trainingLoadStats).toEqual({ current: 120, deltaLabel: '+50%' })
  wrapper.unmount()
})

it.each([
  ['trainingLoadData', 75, 0, 0.25],
  ['weeklyVolumeData', 5, 0.3, 0]
] as const)(
  'applies the selected line and target settings to %s',
  async (chart, target, tension, opacity) => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = await mountSuspended(Page, { shallow: true })
    await flushPromises()
    const { labels, datasets } = (wrapper.vm as any)[chart]
    const [recorded, average, goal] = datasets
    expect(recorded).toMatchObject({ type: 'line', tension, fill: true })
    expect(recorded.pointRadius).toBeGreaterThan(0)
    expect(recorded.backgroundColor).toContain(`, ${opacity})`)
    expect(average.type).toBe('line')
    expect(goal.data).toEqual(labels.map(() => target))
    wrapper.unmount()
  }
)
