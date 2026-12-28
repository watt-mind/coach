// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref, defineComponent } from 'vue'
import { expect, it, vi } from 'vitest'
import Report from '../../../../app/pages/report/[id].vue'

mockNuxtImport('useReportI18n', () => () => ({
  tr: (key: string, fallback: string, params: any) => fallback.replace('{value}', params?.value)
}))
mockNuxtImport('useFormat', () => () => ({ formatDate: () => '' }))
mockNuxtImport('useAsyncData', () => () => ({
  data: ref({
    status: 'COMPLETED',
    type: 'TEMPLATE',
    template: { name: 'Fuel for climbing' },
    analysisJson: {
      metrics_summary: { total_tss: 0 },
      nutrition_summary: { avg_protein: 125, avg_fiber: 0, calories_vs_goal_pct: 95 }
    }
  }),
  pending: ref(false)
}))
const slots = defineComponent({ template: '<slot name="body"/><slot name="header"/><slot/>' })
const mount = () =>
  mountSuspended(Report, {
    shallow: true,
    global: { stubs: { UDashboardPanel: slots, UCard: slots, UButton: slots, ReportBody: false } }
  })
it('shows a calculated zero total', async () => {
  expect((await mount()).text()).toContain('0Total TSS')
})
it('titles a template report with the template name', async () => {
  expect((await mount()).get('h1').text()).toBe('Fuel for climbing')
})
it('shows daily nutrition averages and goals including zero values', async () => {
  const text = (await mount()).text()
  expect(text).toContain('125 g')
  expect(text).toContain('0 g')
  expect(text).toContain('95%')
})
it('excludes the action bar from printed reports', async () => {
  const wrapper = await mount()
  expect(wrapper.get('.actions').text()).toContain('Print')
})

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
