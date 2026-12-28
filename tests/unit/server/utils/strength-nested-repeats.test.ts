import { describe, expect, it } from 'vitest'
import { normalizeStrengthBlocks } from '../../../../app/utils/strengthWorkout'
import { normalizeStructuredStrengthBlocks } from '../../../../server/utils/strength-exercise-library'

const nested = [
  {
    name: 'Core',
    reps: 2,
    steps: [{ name: 'Set', reps: 3, steps: [{ name: 'Plank', durationSeconds: 30 }] }]
  }
]

describe('a repeat within a repeat in an older strength structure', () => {
  it.each([
    ['editor', () => normalizeStrengthBlocks({ steps: nested })],
    ['server', () => normalizeStructuredStrengthBlocks(undefined, undefined, nested)]
  ])('keeps the exercise with all its sets in the %s', (_name, convert) => {
    const [block] = convert() as any[]
    expect(block.steps.map((step: any) => step.name)).toEqual(['Plank'])
    expect(block.steps[0].setRows.map((row: any) => row.value)).toEqual(Array(6).fill('30'))
  })
})
