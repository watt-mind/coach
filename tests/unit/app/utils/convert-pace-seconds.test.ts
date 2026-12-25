import { describe, expect, it } from 'vitest'
import { convertPaceSeconds } from '../../../../app/utils/metrics'

describe('convertPaceSeconds', () => {
  it('turns a per-km pace difference into per-mile seconds, keeping its sign', () => {
    expect(convertPaceSeconds(30, 'Miles')).toBeCloseTo(48.3, 1)
    expect(convertPaceSeconds(-30, 'Miles')).toBeCloseTo(-48.3, 1)
    expect(convertPaceSeconds(30, 'Kilometers')).toBe(30)
  })
})
