import { expect, it, vi } from 'vitest'
import { useLocalizedDate } from '../../../../app/composables/useLocalizedDate'

let language = 'en'
vi.mock('@tolgee/vue', () => ({ useTolgee: () => ({ value: { getLanguage: () => language } }) }))

it('shares equivalent options across dates and ranges and evicts old formatters', () => {
  const spy = vi.spyOn(Intl, 'DateTimeFormat')
  try {
    const { formatLocalizedDate: date, formatLocalizedDateRange: range } = useLocalizedDate()
    const start = '2026-03-01'
    const options = { month: 'long', timeZone: 'UTC' } as const
    expect(date(start, options)).toBe('March')
    range(start, '2026-04-01', { timeZone: 'UTC', month: 'long' })
    expect(spy).toHaveBeenCalledTimes(1)
    language = 'de'
    expect(date(start, options)).toBe('März')
    expect(date(start, { ...options, timeZone: 'America/New_York' })).toBe('Februar')
    expect(spy).toHaveBeenCalledTimes(3)
    for (const timeZone of Intl.supportedValuesOf('timeZone').slice(0, 64))
      date(start, { timeZone })
    language = 'en'
    date(start, options)
    expect(spy).toHaveBeenCalledTimes(68)
  } finally {
    spy.mockRestore()
  }
})

it('renders the same week label when the server uses thin spaces around the range separator', () => {
  const formatRange = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatRange')
  try {
    formatRange.mockReturnValueOnce('Dec 28, 2026\u2009–\u2009Jan 3, 2027')
    const { formatLocalizedDateRange } = useLocalizedDate()
    expect(formatLocalizedDateRange('2026-12-28', '2027-01-03', { timeZone: 'UTC' })).toBe(
      'Dec 28, 2026 – Jan 3, 2027'
    )
  } finally {
    formatRange.mockRestore()
  }
})
