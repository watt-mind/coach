import { describe, expect, it } from 'vitest'
import { readPlanAdherence } from './plan-adherence'

describe('readPlanAdherence', () => {
  it.each(['Analysis failed: timeout', 'Workout analysis quota exceeded.'])(
    'shows no result for the stored error "%s"',
    (summary) => {
      expect(
        readPlanAdherence({ analysisStatus: 'FAILED', summary, overallScore: 90 } as any)
      ).toEqual({ result: null, hasFailed: true })
    }
  )

  it('keeps an earlier result when a new attempt failed', () => {
    const record = { analysisStatus: 'QUOTA_EXCEEDED', summary: 'As planned' }
    expect(readPlanAdherence(record)).toEqual({ result: record, hasFailed: true })
  })

  it('reads a completed and a missing comparison', () => {
    const record = { analysisStatus: 'COMPLETED', summary: 'As planned' }
    expect(readPlanAdherence(record)).toEqual({ result: record, hasFailed: false })
    expect(readPlanAdherence(null)).toEqual({ result: null, hasFailed: false })
  })
})
