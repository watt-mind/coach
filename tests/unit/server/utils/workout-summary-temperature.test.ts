import { describe, expect, it } from 'vitest'
import { buildWorkoutSummary } from '../../../../server/utils/gemini'

describe('buildWorkoutSummary', () => {
  const workout = {
    title: 'Ride',
    date: new Date('2026-03-03T10:00:00Z'),
    durationSec: 3600,
    type: 'Ride',
    avgTemp: 20
  }

  it('gives the temperature in the unit of the athlete', () => {
    const summary = buildWorkoutSummary([workout], 'UTC', 'Miles', 'Fahrenheit')
    expect(summary).toContain('68.0°F')
    expect(summary).not.toContain('°C')
    expect(buildWorkoutSummary([workout], 'UTC')).toContain('20.0°C')
  })
})
