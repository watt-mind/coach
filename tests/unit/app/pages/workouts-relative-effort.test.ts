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
