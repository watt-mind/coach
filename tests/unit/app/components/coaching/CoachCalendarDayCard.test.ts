// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import CoachCalendarDayCard from '../../../../../app/components/coaching/CoachCalendarDayCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => {
    const t = (key: string) => key
    t.value = t
    return { t }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

it.each([true, false])(
  'allows opening the last session on a busy day (compact %s)',
  async (compact) => {
    const activities = Array.from({ length: 7 }, (_, index) => ({
      id: String(index),
      title: 'Session ' + index,
      date: '2026-03-04',
      source: 'planned' as const,
      status: 'planned' as const
    }))
    const card = await mountSuspended(CoachCalendarDayCard, {
      shallow: true,
      props: { athleteId: 'a', date: new Date('2026-03-04'), activities, compact }
    })
    const more = card.findAll('button').find((button) => button.text() === 'calendar_day_more')
    expect(more).toBeDefined()
    await more!.trigger('click')
    const last = card
      .findAll('[data-mouse-shortcut]')
      .find((item) => item.text().includes('Session 6'))
    expect(last).toBeDefined()
    await last!.trigger('click')
    expect(card.emitted('activity-click')).toEqual([[activities[6]]])
    card.unmount()
  }
)
