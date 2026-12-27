// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import ActivityFeed from '../../../../../app/components/coaching/ActivityFeed.vue'

mockNuxtImport('useAuth', () => () => ({
  data: { value: { user: { timezone: 'America/Los_Angeles' } } }
}))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: { value: (key: string) => key } }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it('groups activity under the coach’s today and yesterday across New Year', async () => {
  vi.useFakeTimers({ now: new Date('2027-01-01T08:30Z'), toFake: ['Date'] })
  try {
    const feed = ['2027-01-01T08:15Z', '2027-01-01T07:30Z'].map((date, id) => ({ id, date }))
    const wrapper = await mountSuspended(ActivityFeed, { shallow: true, props: { feed } })
    const { groupedFeed } = (wrapper.vm as any).$.setupState
    expect(groupedFeed.map((group: any) => group.dateLabel)).toEqual([
      'calendar_today',
      'feed_yesterday'
    ])
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})
