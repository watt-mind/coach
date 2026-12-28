import { expect, it, vi } from 'vitest'
import { analyticsRepository } from '../../../../../server/utils/repositories/analyticsRepository'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

const workout = (extra: object) =>
  ({
    title: 'Evening run',
    // 20:30 on 5 October in New York
    date: new Date('2026-10-06T00:30:00Z'),
    user: { name: 'Alex', email: null, timezone: 'America/New_York' },
    ...extra
  }) as any

it("labels a compared workout with the day of the athlete's own time zone", () => {
  expect(analyticsRepository.getComparisonWorkoutLabel(workout({}))).toBe(
    'Oct 5 · Evening run · Alex'
  )
})

it('has no power for a run without a power meter', () => {
  const run = workout({ normalizedPower: 0, averageWatts: null, tss: 0 })
  expect(analyticsRepository.readWorkoutMetricValue(run, 'normalizedPower')).toBeNull()
  expect(analyticsRepository.readWorkoutMetricValue(run, 'averageWatts')).toBeNull()
  expect(analyticsRepository.readWorkoutMetricValue(run, 'tss')).toBe(0)
})

it('reads the same custom values as numbers as the aggregate charts', () => {
  const read = (value: unknown) =>
    analyticsRepository.readWorkoutMetricValue(
      workout({ customMetrics: { rpe: value }, _allowedCustomFields: new Set(['rpe']) }),
      'custom.rpe'
    )

  expect(['  ', true, false, '0x10', null].map(read)).toEqual([null, null, null, null, null])
  expect([7.5, ' 8 ', '1e2', 0].map(read)).toEqual([7.5, 8, 100, 0])
})
