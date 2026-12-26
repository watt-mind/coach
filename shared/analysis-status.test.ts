import { describe, expect, it } from 'vitest'
import { isAnalysisOutdated } from './analysis-status'

describe('isAnalysisOutdated', () => {
  const aiAnalysisJson = { scores: { overall: 6, effort: 7 } }

  it.each(['OUTDATED', 'PENDING', 'PROCESSING', 'FAILED', 'QUOTA_EXCEEDED'])(
    'holds for an invalidated analysis while the status is %s',
    (aiAnalysisStatus) => {
      expect(isAnalysisOutdated({ aiAnalysisStatus, aiAnalysisJson, overallScore: null })).toBe(
        true
      )
    }
  )

  it.each([
    ['a new analysis succeeded', { aiAnalysisStatus: 'COMPLETED', overallScore: null }],
    ['a new attempt failed for a valid one', { aiAnalysisStatus: 'FAILED', overallScore: 6 }],
    ['there is no analysis', { aiAnalysisStatus: 'FAILED', aiAnalysisJson: null }]
  ])('does not hold when %s', (_name, workout) => {
    expect(isAnalysisOutdated({ aiAnalysisJson, ...workout })).toBe(false)
  })
})
