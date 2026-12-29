// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'
import TrophyCase from '../../../../../app/components/profile/TrophyCase.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ref({ getLanguage: () => 'en' })
}))
mockNuxtImport('useAuth', () => () => ({ data: ref({ user: { timezone: 'Asia/Tokyo' } }) }))

it('ages personal records and their badges while the trophy case stays open', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-12-31T14:59:30Z'))
  try {
    const record = { category: 'RUN', type: 'RUN_5K', value: 1200, unit: 's' }
    const wrapper = await mountSuspended(TrophyCase, {
      shallow: true,
      props: {
        personalBests: [
          { ...record, id: 'one', date: '2026-12-31T09:00:00Z' },
          { ...record, id: 'two', type: 'RUN_10K', date: '2026-12-01T15:00:00Z' }
        ]
      }
    })
    const badges = () => wrapper.findAll('[aria-label="trophy_new_record"]')
    expect(wrapper.text()).toContain('trophy_today')
    expect(badges()).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(wrapper.text()).toContain('trophy_yesterday')
    expect(badges()).toHaveLength(1)
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})
