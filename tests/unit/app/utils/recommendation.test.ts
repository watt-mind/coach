import { describe, expect, it } from 'vitest'
import { isUnplannedSessionAdvice } from '../../../../app/utils/recommendation'

const advice = (recommendation: string, plannedWorkoutCandidateCount?: number) => ({
  status: 'COMPLETED',
  recommendation,
  analysisJson: { guardrails: { plannedWorkoutCandidateCount } }
})

describe('isUnplannedSessionAdvice', () => {
  it('is only advice to train on a day without a planned workout', () => {
    expect(isUnplannedSessionAdvice(advice('proceed', 0))).toBe(true)
    expect(isUnplannedSessionAdvice(advice('modify', 0))).toBe(true)
    expect(isUnplannedSessionAdvice(advice('rest', 0))).toBe(false)
    expect(isUnplannedSessionAdvice(advice('proceed', 1))).toBe(false)
    expect(isUnplannedSessionAdvice(advice('proceed'))).toBe(false)
    expect(isUnplannedSessionAdvice(null)).toBe(false)
  })
})
