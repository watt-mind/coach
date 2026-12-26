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
