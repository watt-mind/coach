import { describe, expect, it } from 'vitest'
import { parseLiftosaurWorkout } from '../../../../server/utils/liftosaur-workout-parser'

describe('parseLiftosaurWorkout', () => {
  it('parses workout metadata, exercises, warmups, and completed sets', () => {
    const parsed =
      parseLiftosaurWorkout(`2026-03-01T10:00:00Z / program: "5/3/1" / dayName: "Squat Day" / week: 1 / dayInWeek: 1 / duration: 3600s / exercises: {
  Squat, Barbell / 3x5 185lb, 1x3 185lb @8 / warmup: 1x5 95lb, 1x3 135lb / target: 3x5 185lb 120s
  Leg Press / 3x10 200lb / target: 3x10 200lb 90s
}`)

    expect(parsed.date.toISOString()).toBe('2026-03-01T10:00:00.000Z')
    expect(parsed.program).toBe('5/3/1')
    expect(parsed.dayName).toBe('Squat Day')
    expect(parsed.durationSec).toBe(3600)
    expect(parsed.exercises).toHaveLength(2)
    expect(parsed.exercises[0]).toMatchObject({
      name: 'Squat',
      equipment: 'Barbell',
      target: '3x5 185lb 120s'
    })
    expect(parsed.exercises[0]!.sets).toHaveLength(6)
    expect(parsed.exercises[0]!.sets.filter((set) => set.type === 'WARMUP')).toHaveLength(2)
    expect(parsed.exercises[0]!.sets[3]).toMatchObject({
      reps: 3,
      weight: 185,
      weightUnit: 'lb',
      rpe: 8
    })
  })

  it('keeps unsupported clauses as warnings without rejecting the workout', () => {
    const parsed = parseLiftosaurWorkout(
      '2026-03-01T10:00:00Z / duration: 45m / exercises: {\nSquat / not-a-set\n}'
    )

    expect(parsed.durationSec).toBe(2700)
    expect(parsed.exercises[0]!.sets).toEqual([])
    expect(parsed.warnings).toContain('Unsupported set notation: not-a-set')
  })

  it('rejects records without a valid timestamp', () => {
    expect(() => parseLiftosaurWorkout('not-a-date / exercises: {\nSquat / 3x5 100kg\n}')).toThrow(
      'invalid or missing timestamp'
    )
  })
})

describe('Liftosaur set notation with more than a bare count', () => {
  const read = (sets: string) =>
    parseLiftosaurWorkout(`2026-03-01T10:00:00Z / exercises: {\nPlank / ${sets}\n}`)

  it.each([
    ['3x1 45s', 45],
    ['3x1 45 s', 45],
    ['3x1 45 sec', 45],
    ['3x1 2 min', 120]
  ])('reads the duration of %s', (sets, durationSec) => {
    const parsed = read(sets)
    expect(parsed.exercises[0]!.sets.map((set) => set.durationSec)).toEqual(
      Array(3).fill(durationSec)
    )
    expect(parsed.hasUnreadSets).toBe(false)
  })

  it('tells that a set was read only in part', () => {
    const parsed = read('3x5 100kg 40m')
    expect(parsed.exercises[0]!.sets).toHaveLength(3)
    expect(parsed.hasUnreadSets).toBe(true)
  })

  it.each(['1x5 135lb @8+ (Set 2)', '3x5 +10kg rpe: 7', '3x5+ 60 kg'])(
    'takes all of %s',
    (sets) => {
      expect(read(sets).hasUnreadSets).toBe(false)
    }
  )
})

it('takes the weight of the set, not one that a label names', () => {
  const { exercises, hasUnreadSets } = parseLiftosaurWorkout(
    '2026-01-01T10:00:00Z / exercises: {\nSquat / 1x5 (target 80 kg today) 60 kg\n}'
  )

  expect(exercises[0]!.sets[0]).toMatchObject({ weight: 60, weightUnit: 'kg' })
  expect(hasUnreadSets).toBe(false)
})
