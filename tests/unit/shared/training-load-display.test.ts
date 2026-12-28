import { describe, expect, it } from 'vitest'
import {
  formatStressScore,
  withTssOrigin,
  getStressScoreFields,
  getStressScoreUnit
} from '../../../shared/training-load'

describe('stress score labels', () => {
  it.each([
    ['garmin', [], null, '48 TSS'],
    ['garmin', ['tss'], null, '0 TSS'],
    ['manual', [], null, '0 TSS'],
    ['manual', [], 0, '48 TSS']
  ] as const)(
    'carries zero provenance from %s to the client (%j, estimate %s)',
    (source, fields, tssEstimate, expected) => {
      const row = {
        source,
        manuallyEditedFields: [...fields],
        tssEstimate,
        tss: 0,
        hrLoad: 48,
        trimp: 60
      }
      const payload = withTssOrigin(row)
      expect(payload).toEqual({ tss: 0, hrLoad: 48, trimp: 60, tssEdited: expected === '0 TSS' })
      expect(formatStressScore(row)).toBe(expected)
      expect(formatStressScore(payload)).toBe(expected)
    }
  )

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
