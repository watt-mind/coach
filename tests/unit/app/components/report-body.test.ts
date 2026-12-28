// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { defineComponent } from 'vue'
import { expect, it } from 'vitest'
import ReportBody from '../../../../app/components/report/Body.vue'

mockNuxtImport('useReportI18n', () => () => ({ tr: (_: string, fallback: string) => fallback }))

it('shows the figures of a nutrition report', async () => {
  const slot = defineComponent({ template: '<div><slot name="header"/><slot/></div>' })
  const wrapper = await mountSuspended(ReportBody, {
    props: { analysis: { metrics_summary: { total_calories: 6000, avg_protein_g: 130 } } },
    global: { stubs: { UCard: slot } }
  })
  expect(wrapper.text()).toContain('Total calories')
  expect(wrapper.text()).toContain('130 g')
})

it('shows distances to a visitor in the units of the athlete', async () => {
  const slot = defineComponent({ template: '<div><slot name="header"/><slot/></div>' })
  const wrapper = await mountSuspended(ReportBody, {
    props: {
      analysis: { metrics_summary: { total_distance_km: 160.9344 } },
      distanceUnits: 'Miles'
    },
    global: { stubs: { UCard: slot } }
  })
  expect(wrapper.text()).toMatch(/100(\.0+)? mi/)
})

it('shows recorded zeros', async () => {
  const slot = defineComponent({ template: '<div><slot name="header"/><slot/></div>' })
  const wrapper = await mountSuspended(ReportBody, {
    props: { analysis: { metrics_summary: { total_tss: 0, avg_fat_g: 0 } } },
    global: { stubs: { UCard: slot } }
  })
  expect(wrapper.text()).toContain('Total TSS')
  expect(wrapper.text()).toContain('0 g')
})
