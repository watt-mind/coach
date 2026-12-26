import { expect, it } from 'vitest'
import { activityDetailValue } from '../../../../app/utils/activity-detail'

it('separates the number from its unit', () => {
  expect(activityDetailValue('Sleep', '7.9h')).toBe('7.9 h')
  expect(activityDetailValue('Power', '185W')).toBe('185 W')
  expect(activityDetailValue('Calories', '640')).toBe('640 kcal')
  expect(activityDetailValue('Score', '81')).toBe('81')
})

it('leaves other texts alone', () => {
  expect(activityDetailValue('Duration', '1h 5m')).toBe('1h 5m')
})
