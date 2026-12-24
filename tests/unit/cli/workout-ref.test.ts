import { describe, expect, it } from 'vitest'
import { parseWorkoutRef } from '../../../cli/debug/workout-ref'

const id = '3f2b8c1a-1111-4222-8333-0123456789ab'

describe('parseWorkoutRef', () => {
  it.each([
    [`https://coachwatts.com/workouts/${id}`, true],
    [`https://app.coachwatts.com/workouts/${id}`, true],
    [`app.coachwatts.com/workouts/${id}`, true],
    [`http://localhost:3099/workouts/${id}`, false],
    [`https://example.com/coachwatts.com/${id}`, false],
    [`https://coachwatts.com.example.com/${id}`, false],
    [`https://notcoachwatts.com/${id}`, false],
    [id, false]
  ])('reads %s', (input, isProd) => {
    expect(parseWorkoutRef(input)).toEqual({ workoutId: id, isProd })
  })

  it('keeps an ID that is not a UUID', () => {
    expect(parseWorkoutRef('abc123')).toEqual({ workoutId: 'abc123', isProd: false })
  })
})
