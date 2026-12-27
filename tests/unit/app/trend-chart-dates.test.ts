// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import TrendChart from '../../../app/components/TrendChart.vue'

mockNuxtImport('useFormat', (original) => () => original(ref('America/Los_Angeles')))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it.each([
  ['nutrition', '2026-01-01T00:00:00.000Z', 'Jan 1'],
  // A workout happened at a time, which was still December 31 there
  ['workout', '2026-01-01T03:00:00.000Z', 'Dec 31']
])('labels %s days', async (type, date, label) => {
  const wrapper = await mountSuspended(TrendChart, {
    props: { type: type as 'nutrition' | 'workout', data: [{ date, overallScore: 7 }] },
    shallow: true
  })
  expect((wrapper.vm as any).chartData.labels).toEqual([label])
})

it.each([
  ['nutrition', '2026-12-31T00:00Z', '2027-01-01T00:00Z'],
  ['workout', '2027-01-01T07:30Z', '2027-01-01T08:30Z']
] as const)('shows both years for %s across New Year', async (type, first, last) => {
  const data = [first, last].map((date) => ({ date, overallScore: 7 }))
  const wrapper = await mountSuspended(TrendChart, { props: { type, data }, shallow: true })
  expect((wrapper.vm as any).chartData.labels).toEqual(['Dec 31, 2026', 'Jan 1, 2027'])
})
