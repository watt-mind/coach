import { describe, expect, it } from 'vitest'
import { stepTypeRepeatsName } from '../../../app/utils/step-type-label'

describe('stepTypeRepeatsName', () => {
  it('finds the same word with other punctuation and case', () => {
    expect(stepTypeRepeatsName('Warm-up', 'Warmup')).toBe(true)
    expect(stepTypeRepeatsName('warm up', 'Warmup')).toBe(true)
  })

  it('compares with the translated label too', () => {
    expect(stepTypeRepeatsName('Aufwärmen', 'Warmup', 'Aufwärmen')).toBe(true)
  })

  it('keeps a type that says more than the name', () => {
    expect(stepTypeRepeatsName('Threshold 1', 'Active', 'Active')).toBe(false)
    expect(stepTypeRepeatsName('', 'Rest', 'Rest')).toBe(false)
  })

  it('has nothing to show without a type', () => {
    expect(stepTypeRepeatsName('Tempo', null)).toBe(true)
  })
})
