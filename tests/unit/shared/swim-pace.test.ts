import { expect, it } from 'vitest'
import { isSwimActivity, swimPaceText } from '../../../shared/swim-pace'
import { formatActivityPace, isPaceSport } from '../../../app/utils/metrics'

it('writes a swim pace per 100 m, whatever distance units the athlete has', () => {
  expect(isSwimActivity('OpenWaterSwim')).toBe(true)
  expect(isSwimActivity('Run')).toBe(false)
  expect(swimPaceText(1240)).toBe('2:04/100m')
  expect(formatActivityPace(1240, 'Miles', 'Swim')).toBe('2:04/100m')
  expect(formatActivityPace(300, 'Miles', 'Run')).toBe('8:03/mi')
  expect(formatActivityPace(300, 'Kilometers', 'Run')).toBe('5:00/km')
})

it('shows hiking pace and keeps whole swimrun sessions out of swim splits', () => {
  expect(isPaceSport('Hiking')).toBe(true)
  expect(isPaceSport('Swimrun')).toBe(false)
  expect(isSwimActivity('Swimrun')).toBe(false)
})
