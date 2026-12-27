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

it.each([
  ['2028-01-31', 1, '2028-02-01'],
  ['2025-03-31', -1, '2025-02-01']
] as const)('moves one month from the week of %s when switching views', (start, step, expected) => {
  const { setPanelDate, viewMode, movePanel, panelDates } = useCoachCalendar()
  setPanelDate('primary', new Date(start))
  viewMode.value = 'month-grid'
  movePanel('primary', step)
  expect(panelDates.value.primary).toEqual(new Date(expected))
  expect(panelDates.value.secondary).toEqual(new Date(expected))
})
