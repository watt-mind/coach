import { describe, expect, it } from 'vitest'
import { coveredDays } from '../../../../server/utils/report-period'

const links = ['2026-01-07', '2026-01-01', '2026-01-04'].map((day) => ({
  nutrition: { date: new Date(`${day}T00:00:00Z`) }
}))

const report = (type: string) => ({
  type,
  dateRangeStart: new Date('2025-12-31T11:00:00Z'),
  dateRangeEnd: new Date('2026-01-01T10:59:59.999Z')
})

describe('coveredDays', () => {
  it('takes the period of a nutrition report from the days it analyzed', () => {
    expect(coveredDays(report('LAST_7_NUTRITION'), links)).toEqual({
      coveredFrom: new Date('2026-01-01T00:00:00Z'),
      coveredTo: new Date('2026-01-07T00:00:00Z')
    })
  })

  it('leaves other reports and a report without entries to their date range', () => {
    expect(coveredDays(report('CUSTOM'), links)).toEqual({})
    expect(coveredDays(report('LAST_3_NUTRITION'), [])).toEqual({})
  })

  it('keeps the days of the time zone that the report was requested in (CW-1508)', () => {
    const day = new Date('2026-01-01T00:00:00Z')
    expect(coveredDays(report('CUSTOM'), [], 'Pacific/Auckland')).toEqual({
      coveredFrom: day,
      coveredTo: day
    })
  })
})
