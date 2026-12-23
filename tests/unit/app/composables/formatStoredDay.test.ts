import { describe, expect, it } from 'vitest'
import { fromZonedTime } from 'date-fns-tz'
import { formatStoredDay } from '../../../../app/composables/useFormat'

describe('formatStoredDay', () => {
  it.each(['America/Los_Angeles', 'Europe/Budapest', 'Pacific/Auckland', 'UTC'])(
    'gives a goal form back the day it saved in %s',
    (timezone) => {
      for (const time of ['00:00:00', '23:59:59']) {
        const saved = fromZonedTime(`2026-07-20T${time}`, timezone).toISOString()
        expect(formatStoredDay(saved, timezone, 'yyyy-MM-dd')).toBe('2026-07-20')
      }
    }
  )

  it('reads UTC midnight as that calendar day', () => {
    expect(formatStoredDay('2026-07-20T00:00:00.000Z', 'America/Los_Angeles')).toBe('Jul 20, 2026')
  })
})
