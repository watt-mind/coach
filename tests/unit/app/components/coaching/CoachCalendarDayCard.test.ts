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

it.each(['note', 'event'] as const)(
  'opens the full %s text without treating it as training',
  async (source) => {
    const entry = {
      id: 'entry',
      title: 'Sunday',
      description: 'Meet by the lake at dawn',
      date: '2026-03-08',
      source,
      status: source === 'note' ? ('note' as const) : ('active' as const)
    }
    const card = await mountSuspended(CoachCalendarDayCard, {
      shallow: true,
      props: { athleteId: 'a', date: new Date(entry.date), activities: [entry] },
      global: {
        stubs: {
          UModal: { props: ['open'], template: '<div v-if="open"><slot name="body" /></div>' }
        }
      }
    })
    expect(card.find('[role="img"]').attributes('aria-label')).not.toBe('compliance_completed')
    await card.get('[data-mouse-shortcut]').trigger('click')
    expect(card.text()).toContain(entry.description)
    card.unmount()
  }
)
