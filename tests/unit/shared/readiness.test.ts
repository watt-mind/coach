import { describe, expect, it } from 'vitest'
import { formatReadiness, readinessPercent } from '../../../shared/readiness'
import { buildMetricsSummary } from '../../../server/utils/gemini'

describe('readiness wording', () => {
  it('reads a value over 10 as a percentage and a smaller one as out of 10', () => {
    expect(formatReadiness(85)).toBe('85%')
    expect(formatReadiness(9)).toBe('9/10')
    expect(readinessPercent(9)).toBe(90)
  })

  it('reads a small HRV4Training value as a percentage, unless a device wrote it', () => {
    const readinessScale = 'HRV4TRAINING'
    expect(formatReadiness(8, { readinessScale, lastSource: 'intervals' })).toBe('8%')
    expect(formatReadiness(8, { readinessScale, lastSource: 'oura' })).toBe('8/10')
  })

  it('does not write 85/10 into the report summary', () => {
    const unmeasured =
      'fatigue hrv hrvSdnn hydration injury mood motivation recoveryScore ' +
      'respiration restingHr sleepHours sleepScore soreness spO2 stress'
    const summary = buildMetricsSummary([
      {
        ...Object.fromEntries(unmeasured.split(' ').map((field) => [field, null])),
        date: new Date('2026-03-08T00:00:00Z'),
        readiness: 85
      }
    ])
    expect(summary).toContain('Readiness 85%')
  })
})
