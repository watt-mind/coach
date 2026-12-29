// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Modal from '../../../../app/components/charts/ChartSettingsModal.vue'

const { store } = vi.hoisted(() => ({
  store: { user: { dashboardSettings: {} }, updateDashboardSettings: vi.fn(async () => {}) }
}))
mockNuxtImport('useUserStore', () => () => store)

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

describe('ChartSettingsModal', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const mount = () =>
    mountSuspended(Modal, {
      shallow: true,
      props: {
        open: true,
        metricKey: 'relativeEffort',
        groupKey: 'workoutCharts',
        title: 'Relative Effort',
        defaults: { showPoints: true }
      }
    })

  it("shows the chart's own defaults and saves only what was changed", async () => {
    const wrapper = await mount()
    const vm = wrapper.vm as any
    expect(vm.settings.showPoints).toBe(true)

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await vi.advanceTimersByTimeAsync(600)
    expect(store.updateDashboardSettings).not.toHaveBeenCalled()

    vm.settings.smooth = false
    await vi.advanceTimersByTimeAsync(600)
    expect(store.updateDashboardSettings).toHaveBeenCalledWith({
      workoutCharts: { relativeEffort: { smooth: false } }
    })
  })

  it('leaves the stored settings, which another tab may have changed, out of a save', async () => {
    store.updateDashboardSettings.mockClear()
    store.user.dashboardSettings = {
      workoutCharts: { relativeEffort: { type: 'bar' }, load: { showLabels: true } }
    }
    const wrapper = await mount()
    ;(wrapper.vm as any).settings.showLabels = true
    await vi.advanceTimersByTimeAsync(600)

    expect(store.updateDashboardSettings).toHaveBeenCalledWith({
      workoutCharts: { relativeEffort: { showLabels: true } }
    })
    store.user.dashboardSettings = {}
  })

  it('offers no chart type where the chart has only one', async () => {
    const wrapper = await mountSuspended(Modal, {
      props: {
        open: true,
        metricKey: 'pmc',
        groupKey: 'performanceCharts',
        title: 'PMC',
        showTypeOption: false,
        defaults: { type: 'bar' }
      },
      global: { stubs: { UModal: { template: '<div><slot name="body" /></div>' } } }
    })

    expect(wrapper.text()).not.toContain('chart_settings_type')
    // The chart stays a line chart, whatever is stored, so its smoothing is offered
    expect(wrapper.text()).toContain('chart_settings_smoothing')
  })
})
