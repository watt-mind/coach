import { describe, expect, it } from 'vitest'
import { chartTypeLabel, enumLabel, metricLabel } from '../../../../app/utils/enum-label'

describe('enumLabel', () => {
  it('turns stored values into sentence case', () => {
    expect(enumLabel('IN_PROGRESS')).toBe('In progress')
    expect(enumLabel('technical')).toBe('Technical')
  })

  it('returns an empty string when there is no value', () => {
    expect(enumLabel(null)).toBe('')
    expect(enumLabel(undefined)).toBe('')
  })
})

describe('metricLabel', () => {
  it('keeps abbreviations and the case the AI wrote', () => {
    expect(metricLabel('HRV')).toBe('HRV')
    expect(metricLabel('Zone 2 Time')).toBe('Zone 2 Time')
    expect(metricLabel('sleep_score')).toBe('Sleep score')
  })
})

describe('chartTypeLabel', () => {
  it('splits camelCase and keeps MMP', () => {
    expect(chartTypeLabel('stackedBar')).toBe('Stacked bar')
    expect(chartTypeLabel('mmp')).toBe('MMP')
  })
})
