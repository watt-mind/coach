import { describe, expect, it } from 'vitest'
import { coveredDays } from '../../../../server/utils/report-period'

const links = ['2026-01-07', '2026-01-01', '2026-01-04'].map((day) => ({
  nutrition: { date: new Date(`${day}T00:00:00Z`) }
}))

describe('coveredDays', () => {
  it('takes the period of a nutrition report from the days it analyzed', () => {
    expect(coveredDays('LAST_7_NUTRITION', links)).toEqual({
      coveredFrom: new Date('2026-01-01T00:00:00Z'),
      coveredTo: new Date('2026-01-07T00:00:00Z')
    })
  })

  it('leaves other reports and a report without entries to their date range', () => {
    expect(coveredDays('CUSTOM', links)).toEqual({})
    expect(coveredDays('LAST_3_NUTRITION', [])).toEqual({})
  })
})
