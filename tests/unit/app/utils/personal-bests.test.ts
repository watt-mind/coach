import { describe, expect, it } from 'vitest'
import {
  personalBestLabel,
  personalBestOrder,
  personalBestTime
} from '../../../../app/utils/personal-bests'

const t = (key: string, params?: Record<string, any>) =>
  params ? `${key}:${Object.values(params).join()}` : key

describe('personal bests', () => {
  it('writes durations and distances with their unit', () => {
    expect(personalBestLabel(t, 'POWER_5S')).toBe('trophy_peak_power:5 s')
    expect(personalBestLabel(t, 'POWER_20M')).toBe('trophy_peak_power:20 min')
    expect(personalBestLabel(t, 'RUN_400M')).toBe('400 m')
    expect(personalBestLabel(t, 'RUN_5K')).toBe('5 km')
    expect(personalBestLabel(t, 'RUN_HM')).toBe('trophy_half_marathon')
    expect(personalBestLabel(t, 'ELEVATION_GAIN')).toBe('trophy_max_climb')
    expect(personalBestLabel(t, 'SOMETHING_NEW')).toBe('SOMETHING NEW')
  })

  it('orders efforts by length and races by distance', () => {
    const types = ['ELEVATION_GAIN', 'RUN_10K', 'POWER_60M', 'RUN_1MI', 'POWER_5S', 'POWER_1M']
    expect(types.sort((a, b) => personalBestOrder(a) - personalBestOrder(b))).toEqual([
      'POWER_5S',
      'POWER_1M',
      'POWER_60M',
      'RUN_1MI',
      'RUN_10K',
      'ELEVATION_GAIN'
    ])
  })

  it('writes long times with hours', () => {
    expect(personalBestTime(1312)).toBe('21:52')
    expect(personalBestTime(3600)).toBe('1:00:00')
    expect(personalBestTime(5527)).toBe('1:32:07')
  })
})
