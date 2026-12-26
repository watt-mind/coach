import { describe, expect, it } from 'vitest'
import { isAnalysisInProgress, isAnalysisOutdated, replacesAnalyzedNote } from './analysis-status'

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

describe('isAnalysisInProgress', () => {
  it('ends at the given time, so that a page can follow its own clock', () => {
    const updatedAt = '2026-03-01T10:00:00Z'
    const after = (minutes: number) => Date.parse(updatedAt) + minutes * 60_000

    expect(isAnalysisInProgress('PENDING', updatedAt, after(4))).toBe(true)
    expect(isAnalysisInProgress('PENDING', updatedAt, after(5))).toBe(false)
    expect(isAnalysisInProgress('PROCESSING', updatedAt, after(14))).toBe(true)
    expect(isAnalysisInProgress('PROCESSING', updatedAt, after(15))).toBe(false)
  })
})

describe('replacesAnalyzedNote', () => {
  it('holds while a run works on the old note, and not before any analysis', () => {
    expect(replacesAnalyzedNote({ notes: 'a', aiAnalysisStatus: 'PROCESSING' }, 'b')).toBe(true)
    expect(replacesAnalyzedNote({ notes: 'a', aiAnalysisStatus: 'NOT_STARTED' }, 'b')).toBe(false)
  })

  it('holds when an analyzed note is removed', () => {
    expect(replacesAnalyzedNote({ notes: 'a', aiAnalyzedAt: new Date() }, null)).toBe(true)
  })
})
