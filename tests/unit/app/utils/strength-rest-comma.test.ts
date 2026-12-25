import { describe, expect, it } from 'vitest'
import { summarizeStrengthBlocks } from '../../../../app/utils/strengthWorkout'

const duration = (restOverride: string) =>
  summarizeStrengthBlocks([
    {
      type: 'single_exercise',
      steps: [{ prescriptionMode: 'reps', setRows: [{ value: '10', restOverride }] }]
    }
  ] as any).durationSec

describe('strength rest text', () => {
  it('reads a decimal comma', () => {
    expect(duration('1,5 min')).toBe(duration('1.5 min'))
  })
})
