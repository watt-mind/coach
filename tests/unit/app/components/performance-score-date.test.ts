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
