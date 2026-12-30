// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { defineComponent, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import Report from '../../../../app/pages/report/[id].vue'

mockNuxtImport('useRoute', () => () => ({ params: { id: 'weekly' } }))
mockNuxtImport('useReportI18n', () => () => ({ tr: (key: string) => key }))
mockNuxtImport('useFormat', () => () => ({ formatDate: () => '' }))
mockNuxtImport('useRequestFetch', () => () => async () => ({
  id: 'weekly',
  status: 'COMPLETED',
  type: 'WEEKLY_ANALYSIS',
  markdown: 'Steady **aerobic** progress.'
}))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it('renders the analysis of a completed Markdown report alongside its title', async () => {
  const slots = defineComponent({ template: '<div><slot name="body"/><slot/></div>' })
  const wrapper = await mountSuspended(Report, {
    shallow: true,
    global: {
      directives: { press: () => {} },
      stubs: { UDashboardPanel: slots, UCard: slots, MDC: false, MDCRenderer: false }
    }
  })
  expect(wrapper.get('h1').text()).toBe('type_weekly_analysis')
  expect(wrapper.text()).toContain('Steady aerobic progress.')
  wrapper.unmount()
})
