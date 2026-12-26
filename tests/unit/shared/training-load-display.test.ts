import { describe, expect, it } from 'vitest'
import {
  formatStressScore,
  getStressScoreFields,
  getStressScoreUnit
} from '../../../shared/training-load'

describe('stress score labels', () => {
  it('keeps TSS for TSS, training load and heart rate load', () => {
    expect(formatStressScore({ tss: 80, trimp: 40 })).toBe('80 TSS')
    expect(formatStressScore({ trainingLoad: 55.4 })).toBe('55 TSS')
    expect(formatStressScore({ hrLoad: 33, trimp: 40 })).toBe('33 TSS')
  })

  it('labels a TRIMP-only load as TRIMP', () => {
    expect(formatStressScore({ tss: null, trimp: 40 })).toBe('40 TRIMP')
    expect(getStressScoreFields({ trimp: 40 })).toEqual({ tss: null, trimp: 40 })
  })

  it('labels a TSS of 0 as entered', () => {
    expect(formatStressScore({ tss: 0 })).toBe('0 TSS')
    expect(formatStressScore({ tss: 0, trimp: 40 })).toBe('0 TSS')
    expect(formatStressScore({ trainingLoad: 0 })).toBeNull()
  })

  it('has no label without a load', () => {
    expect(formatStressScore({ tss: null })).toBeNull()
    expect(getStressScoreUnit({ tss: 0, trimp: 40 })).toBe('TSS')
    expect(getStressScoreFields({ tss: 0 })).toEqual({ tss: 0 })
  })
})
