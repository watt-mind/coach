// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import PerformanceScoresCard from '../../../../app/components/dashboard/PerformanceScoresCard.vue'

mockNuxtImport('useAuth', () => () => ({
  data: { value: { user: { timezone: 'America/Los_Angeles' } } }
}))
mockNuxtImport('useFetch', () => () => ({ data: ref(null), pending: ref(false), refresh: vi.fn() }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: { value: (key: string, args?: { count: number }) => args?.count ?? key }
  })
}))

it('counts local days since a performance score was updated', async () => {
  vi.useFakeTimers({ now: new Date('2027-01-04T08:30Z'), toFake: ['Date'] })
  try {
    const wrapper = await mountSuspended(PerformanceScoresCard, { shallow: true })
    const { formatScoreDate } = (wrapper.vm as any).$.setupState
    expect(formatScoreDate('2027-01-01T07:30Z')).toBe(4)
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})

it('does not count a form that is high for lack of training as a gain', async () => {
  const wrapper = await mountSuspended(PerformanceScoresCard, {
    shallow: true,
    props: { pmcData: { summary: { formStatus: 'No Fitness', currentTSB: 19 }, data: [] } }
  })
  const state = (wrapper.vm as any).$.setupState
  expect(state.trendType('tsb')).toBe('neutral')
  expect(state.allScoreConfigs.tsb.description).toBe('score_desc_tsb_resting')

  await wrapper.setProps({ pmcData: { summary: { formStatus: 'Performance' }, data: [] } })
  expect(state.trendType('tsb')).toBe('higher-is-better')
  expect(state.allScoreConfigs.tsb.description).toBe('score_desc_tsb')
  wrapper.unmount()
})
