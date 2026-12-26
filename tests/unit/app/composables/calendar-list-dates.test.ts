// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'
import { useCalendarListDates } from '../../../../app/composables/useCalendarActivity'
import { getCalendarActivityDateKey } from '../../../../app/utils/calendar'
import type { CalendarActivity } from '../../../../app/types/calendar'

mockNuxtImport('useAuth', () => () => ({
  data: { value: { user: { timezone: 'America/Los_Angeles' } } }
}))
mockNuxtImport('useCookie', () => () => ({ value: null }))
vi.mock('@tolgee/vue', () => ({
  useTolgee: () => ({ value: { getLanguage: () => 'en-US' } })
}))

it.each(['pb', 'threshold'] as const)(
  'shows and sorts a %s on its grid day west of UTC',
  (source) => {
    const { formatActivityDateForList, getActivityTimestamp } = useCalendarListDates()
    const marker: CalendarActivity = {
      id: 'a',
      title: 'Marker',
      date: '2026-03-08T00:00:00.000Z',
      source,
      status: 'completed'
    }
    const completed = { ...marker, source: 'completed' as const }
    expect(getCalendarActivityDateKey(marker, 'America/Los_Angeles')).toBe('2026-03-08')
    expect(formatActivityDateForList(marker)).toBe('Mar 08, 2026')
    expect(getActivityTimestamp(marker)).toBe(Date.parse('2026-03-08T08:00:00Z'))
    expect(formatActivityDateForList(completed)).toContain('Mar 07, 2026')
    expect(getActivityTimestamp(completed)).toBe(Date.parse(completed.date))
  }
)
