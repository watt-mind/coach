import { afterEach, expect, it, vi } from 'vitest'
import { useCoachCalendar } from '../../../../app/composables/useCoachCalendar'

// Sunday evening for the coach, already Monday in UTC
vi.mock('../../../../app/composables/useFormat', () => ({
  useFormat: () => ({ getUserLocalDate: () => new Date('2026-06-14T00:00:00Z') })
}))

afterEach(() => {
  vi.useRealTimers()
})

it('opens and returns to the week of the coach local day', () => {
  vi.useFakeTimers({ now: new Date('2026-06-15T03:00:00Z') })
  const { panelDates, movePanel, goToToday } = useCoachCalendar()
  const week = new Date('2026-06-08T00:00:00Z')
  expect(panelDates.value.primary).toEqual(week)

  movePanel('primary', 1)
  goToToday()
  expect(panelDates.value.primary).toEqual(week)
})
