import { describe, expect, it } from 'vitest'
import { loadSimilarity, similarityLoadReference } from '../../../../app/utils/similar-load'

describe('load similarity', () => {
  it('compares a load only with loads of its unit', () => {
    const reference = similarityLoadReference([{ tss: 100 }])
    expect(loadSimilarity({ trimp: 100 }, reference)).toBeNull()
    expect(loadSimilarity({ tss: 80 }, reference)).toBeCloseTo(0.8)
  })

  it('keeps an entered 0 apart from a missing load', () => {
    const reference = similarityLoadReference([{ tss: 0 }])
    expect(loadSimilarity({ tss: 0 }, reference)).toBe(1)
    expect(loadSimilarity({ tss: 90 }, reference)).toBe(0)
    expect(loadSimilarity({}, reference)).toBeNull()
    expect(loadSimilarity({ tss: 0 }, similarityLoadReference([{ tss: 90 }]))).toBe(0)
  })
})
