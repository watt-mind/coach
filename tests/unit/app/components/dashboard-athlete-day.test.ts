// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import NextUpCard from '../../../../app/components/dashboard/NextUpCard.vue'
import AthleteProfileCard from '../../../../app/components/dashboard/AthleteProfileCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: Object.assign((key: string) => key, { value: (key: string) => key }) }),
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))
mockNuxtImport('useFormat', () => () => ({
  timezone: { value: 'UTC' },
  getUserLocalDate: () => new Date('2026-07-31T00:00:00Z'),
  formatDateUTC: (date: string | Date) => new Date(date).toISOString().slice(0, 10),
  formatDate: String
}))

it('excludes the athlete’s current workout and past events from Next Up', async () => {
  const wrapper = await mountSuspended(NextUpCard, {
    shallow: true,
    props: {
      today: '2026-08-01',
      loading: false,
      error: null,
      workouts: [
        { id: 'today', date: '2026-08-01' },
        { id: 'later', date: '2026-08-02' }
      ],
      events: [
        { id: 'past', date: '2026-07-31' },
        { id: 'race', date: '2026-08-01' }
      ]
    }
  })
  const card = wrapper.vm as any
  expect(card.next.map((item: any) => item.id)).toEqual(['later'])
  expect(card.event.id).toBe('race')
  expect(card.eventCountdown).toBe('athlete_profile_date_today_title')
  wrapper.unmount()
})

it('dates wellness readings and events relative to the athlete', async () => {
  const wrapper = await mountSuspended(AthleteProfileCard, {
    shallow: true,
    props: { today: '2026-08-01', events: [{ id: 'past', date: '2026-07-31' }] }
  })
  const card = wrapper.vm as any
  expect(card.formatWellnessDate('2026-07-31')).toBe('athlete_profile_date_yesterday')
  expect(card.isToday('2026-08-01')).toBe(true)
  expect(card.formatDaysUntilEvent({ date: '2026-08-01' })).toBe('athlete_profile_date_today_title')
  expect(card.upcomingEvents).toEqual([])
  wrapper.unmount()
})
