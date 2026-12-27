// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import Page from '../../../../app/pages/performance/index.vue'
import ChartSettingsModal from '../../../../app/components/charts/ChartSettingsModal.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('useUserStore', () => () => ({ user: { dashboardSettings: {} }, usesPower: true }))

describe('performance chart settings', () => {
  it('opens the form with what the chart shows', async () => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = await mountSuspended(Page, {
      shallow: true,
      global: {
        stubs: {
          UDashboardPanel: { template: '<div><slot name="header" /><slot name="body" /></div>' }
        }
      }
    })
    await flushPromises()
    const vm = wrapper.vm as any
    vm.openChartSettings('ftp', 'FTP')
    await flushPromises()

    const form = wrapper.findComponent(ChartSettingsModal)
    expect(form.props('defaults')).toMatchObject({ smooth: false, showPoints: true })
  })
})
