// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ChartModal from '../../../../../app/components/fitness/FitnessChartSettingsModal.vue'
import HrvRhrModal from '../../../../../app/components/fitness/FitnessHrvRhrSettingsModal.vue'
import Modal from '../../../../../app/components/fitness/FitnessSettingsModal.vue'

const { store } = vi.hoisted(() => ({
  store: {
    user: {
      dashboardSettings: {
        other: 'stale',
        fitnessCharts: { sleep: { type: 'bar', visible: true, smooth: true } }
      }
    },
    updateDashboardSettings: vi.fn(async (_settings: any) => {})
  }
}))
mockNuxtImport('useUserStore', () => () => store)
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useDebounceFn: (fn: any) => fn
}))
vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

describe('fitness settings', () => {
  beforeEach(() => store.updateDashboardSettings.mockClear())

  it.each([
    ['FitnessSettingsModal', Modal, {}],
    ['FitnessChartSettingsModal', ChartModal, { metricKey: 'sleep', title: 'Sleep' }],
    ['FitnessHrvRhrSettingsModal', HrvRhrModal, {}]
  ])('saves nothing when %s is opened', async (_name, component: any, props) => {
    const wrapper = await mountSuspended(component, {
      shallow: true,
      props: { open: false, ...props }
    })
    await wrapper.setProps({ open: true })
    await nextTick()
    expect(store.updateDashboardSettings).not.toHaveBeenCalled()
  })

  it.each([
    ['FitnessSettingsModal', Modal, {}, (vm: any) => vm.settings.sleep],
    [
      'FitnessChartSettingsModal',
      ChartModal,
      { metricKey: 'sleep', title: 'Sleep' },
      (vm: any) => vm.settings
    ],
    ['FitnessHrvRhrSettingsModal', HrvRhrModal, {}, (vm: any) => vm.settings]
  ])('saves a change made back while %s saves', async (_name, component: any, props, target) => {
    const finish: (() => void)[] = []
    store.updateDashboardSettings.mockImplementation(
      () => new Promise<void>((resolve) => finish.push(resolve))
    )
    const wrapper = await mountSuspended(component, {
      shallow: true,
      props: { open: true, ...props }
    })
    const chart = target(wrapper.vm)
    const key = Object.keys(chart).find((name) => typeof chart[name] === 'boolean')!
    chart[key] = !chart[key]
    await nextTick()
    chart[key] = !chart[key]
    await nextTick()
    finish.forEach((resolve) => resolve())
    store.updateDashboardSettings.mockImplementation(async () => {})

    expect(finish).toHaveLength(2)
  })

  it('leaves the automatic weight target alone when something else changes', async () => {
    const wrapper = await mountSuspended(ChartModal, {
      shallow: true,
      props: { open: true, metricKey: 'weight', title: 'Weight', weightGoal: { targetValue: 76 } }
    })
    const vm = wrapper.vm as any
    expect(vm.settings.showTarget).toBe(true)

    vm.settings.showPoints = true
    await nextTick()
    expect(store.updateDashboardSettings).toHaveBeenLastCalledWith({
      fitnessCharts: { weight: { showPoints: true, unit: 'Kilograms' } }
    })

    vm.settings.showTarget = false
    await nextTick()
    const [saved] = store.updateDashboardSettings.mock.lastCall!
    expect(saved.fitnessCharts.weight.showTarget).toBe(false)
  })

  it('sends only the chart that was changed', async () => {
    const wrapper = await mountSuspended(Modal, { shallow: true, props: { open: true } })
    const vm = wrapper.vm as any
    vm.settings.sleep.visible = false
    await nextTick()
    expect(store.updateDashboardSettings).toHaveBeenCalledExactlyOnceWith({
      fitnessCharts: { sleep: { type: 'bar', visible: false, smooth: true } }
    })
  })
})
