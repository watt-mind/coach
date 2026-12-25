import { describe, expect, it } from 'vitest'
import {
  createStrengthBlockStep,
  formatStrengthLoad,
  formatStrengthSetValue,
  summarizeStrengthBlocks,
  createStrengthBlock
} from '~/utils/strengthWorkout'

const t = (key: string, params?: Record<string, any>) =>
  key === 'modal_value_side' ? `${params!.value}/side` : `${key}:${params?.value}`

describe('strength sets', () => {
  it('names the unit of loads and distances', () => {
    expect(formatStrengthLoad('weight_per_side_lb', '40', t)).toBe('40 lb/side')
    expect(formatStrengthLoad('weight_kg', '20', t)).toBe('20 kg')
    expect(formatStrengthLoad('weight_per_side_lb', '40 lb/side', t)).toBe('40 lb/side')
    expect(formatStrengthLoad('generic', 'RPE 8', t)).toBe('RPE 8')
    expect(formatStrengthSetValue('distance_ft', '100', t)).toBe('100 ft')
    expect(formatStrengthSetValue('distance_ft', '100 ft', t)).toBe('100 ft')
  })

  it('counts both sides in the estimated duration', () => {
    const step = createStrengthBlockStep({
      prescriptionMode: 'reps_per_side',
      setRows: [1, 2, 3].map((index) => ({ id: `${index}`, index, value: '10' }))
    })
    const block = createStrengthBlock('single_exercise', { steps: [step] })
    expect(summarizeStrengthBlocks([block]).durationSec).toBe(570)
  })
})
