import { agreeingTss } from '../../../../../server/utils/plans/session-intensity'
import { describe, it, expect } from 'vitest'
import {
  validateGeneratedBlockWeeks,
  clampGeneratedBlockWeeks,
  formatViolationsFeedback,
  resolveGeneratedWeeks,
  weekScheduledMinutes,
  weekScheduledTss,
  VOLUME_TOLERANCE,
  CLAMP_RATIO,
  MIN_WORKOUT_MINUTES,
  type GeneratedBlockWeek,
  type WeekVolumeTarget
} from '../../../../../server/utils/plans/block-volume'

const ride = (dayOfWeek: number, durationMinutes: number, tssEstimate?: number) => ({
  dayOfWeek,
  title: 'Ride',
  type: 'Ride',
  durationMinutes,
  tssEstimate,
  intensity: 'easy'
})

const target = (
  weekNumber: number,
  volumeTargetMinutes: number | null,
  extra: Partial<WeekVolumeTarget> = {}
): WeekVolumeTarget => ({ weekNumber, volumeTargetMinutes, ...extra })

describe('weekScheduledMinutes', () => {
  it('sums non-rest workout durations', () => {
    const week: GeneratedBlockWeek = {
      weekNumber: 1,
      workouts: [ride(1, 90), ride(3, 60), { dayOfWeek: 2, type: 'Rest', durationMinutes: 0 }]
    }
    expect(weekScheduledMinutes(week, target(1, 480))).toBe(150)
  })

  it('ignores workouts on days outside allowedDaysOfWeek (they are dropped at insert)', () => {
    const week: GeneratedBlockWeek = {
      weekNumber: 1,
      workouts: [ride(1, 90), ride(5, 120)]
    }
    expect(weekScheduledMinutes(week, target(1, 480, { allowedDaysOfWeek: [1, 2, 3] }))).toBe(90)
  })
})

describe('validateGeneratedBlockWeeks', () => {
  it('accepts a week within tolerance of its target', () => {
    const weeks: GeneratedBlockWeek[] = [
      { weekNumber: 1, workouts: [ride(1, 90), ride(3, 90), ride(6, 180)] }
    ]
    expect(validateGeneratedBlockWeeks(weeks, [target(1, 360)])).toEqual([])
  })

  it('flags a week scheduled beyond target * tolerance', () => {
    // Reproduces CW-316: 480min target, ~919min scheduled
    const weeks: GeneratedBlockWeek[] = [
      {
        weekNumber: 1,
        workouts: [
          ride(1, 90),
          ride(2, 180),
          ride(3, 180),
          ride(4, 180),
          ride(5, 180),
          ride(6, 109)
        ]
      }
    ]
    const violations = validateGeneratedBlockWeeks(weeks, [target(1, 480)])
    expect(violations).toHaveLength(1)
    expect(violations[0]).toMatchObject({ weekNumber: 1, kind: 'over_volume' })
  })

  it('mentions recovery in the violation for recovery weeks', () => {
    const weeks: GeneratedBlockWeek[] = [{ weekNumber: 3, workouts: [ride(1, 400), ride(3, 400)] }]
    const violations = validateGeneratedBlockWeeks(weeks, [target(3, 288, { isRecovery: true })])
    expect(violations[0]!.message).toContain('RECOVERY')
  })

  it('flags implausible workout durations', () => {
    // Prod example: 6-minute strength session with TSS 35
    const weeks: GeneratedBlockWeek[] = [
      {
        weekNumber: 1,
        workouts: [{ dayOfWeek: 2, title: 'Strength C', type: 'Gym', durationMinutes: 6 }]
      }
    ]
    const violations = validateGeneratedBlockWeeks(weeks, [target(1, 480)])
    expect(violations).toHaveLength(1)
    expect(violations[0]).toMatchObject({ kind: 'invalid_duration' })
  })

  it('skips weeks without a volume target and unmatched week numbers', () => {
    const weeks: GeneratedBlockWeek[] = [
      { weekNumber: 1, workouts: [ride(1, 400), ride(2, 400), ride(3, 400)] },
      { weekNumber: 9, workouts: [ride(1, 400), ride(2, 400), ride(3, 400)] }
    ]
    expect(validateGeneratedBlockWeeks(weeks, [target(1, 0), target(2, 300)])).toEqual([])
  })

  it('does not count out-of-schedule workouts toward volume', () => {
    const weeks: GeneratedBlockWeek[] = [
      { weekNumber: 1, workouts: [ride(1, 300), ride(5, 300), ride(6, 300)] }
    ]
    // Only Monday is schedulable, so effective volume is 300 <= 360 * 1.2
    expect(
      validateGeneratedBlockWeeks(weeks, [target(1, 360, { allowedDaysOfWeek: [1] })])
    ).toEqual([])
  })
})

describe('clampGeneratedBlockWeeks', () => {
  it('scales an over-volume week down to target * CLAMP_RATIO, durations and TSS together', () => {
    const weeks: GeneratedBlockWeek[] = [
      { weekNumber: 1, workouts: [ride(1, 300, 200), ride(3, 300, 200), ride(6, 300, 200)] }
    ]
    const { weeks: clamped, adjustments } = clampGeneratedBlockWeeks(weeks, [target(1, 450)])

    const total = weekScheduledMinutes(clamped[0]!, target(1, 450))
    expect(total).toBeLessThanOrEqual(450 * VOLUME_TOLERANCE)
    // ~450 * 1.1 = 495, allow rounding slack from 5-minute steps
    expect(total).toBeGreaterThanOrEqual(450 * CLAMP_RATIO * 0.9)
    const w = clamped[0]!.workouts![0]!
    expect(w.tssEstimate).toBeLessThan(200)
    expect(adjustments.length).toBeGreaterThan(0)
  })

  it.each([
    ['seven equal sessions', 30, [1, 2, 3, 4, 5, 6, 0].map((d) => ride(d, 30, 20))],
    ['one long and many short ones', 60, [ride(6, 120, 90), ride(1, 20), ride(2, 20), ride(3, 20)]]
  ])('leaves out sessions until the shortest ones fit: %s', (_name, minutes, workouts) => {
    const week = target(1, minutes)
    const { weeks } = clampGeneratedBlockWeeks([{ weekNumber: 1, workouts }], [week])

    expect(validateGeneratedBlockWeeks(weeks, [week])).toEqual([])
    expect(weeks[0]!.workouts!.length).toBeGreaterThan(1)
    expect(weeks[0]!.workouts!.length).toBeLessThan(workouts.length)
    expect(weeks[0]!.workouts!.map((w) => w.dayOfWeek)).toContain(workouts[0]!.dayOfWeek)
  })

  it('never leaves out a session that is on the calendar already', () => {
    const workouts = [1, 2, 3, 4, 5].map((d) => ride(d, 30, d * 10))
    const { weeks } = clampGeneratedBlockWeeks(
      [{ weekNumber: 1, workouts }],
      [target(1, 30, { allowedDaysOfWeek: [2, 3, 4, 5], lockedMinutes: 30 })]
    )
    expect(weeks[0]!.workouts!.map((w) => w.dayOfWeek)).toEqual([1])
  })

  it('leaves out the last new session when it cannot fit next to the locked ones (CW-1450)', () => {
    const week = target(1, 60, { lockedMinutes: 70 })
    const { weeks } = clampGeneratedBlockWeeks([{ weekNumber: 1, workouts: [ride(2, 30)] }], [week])
    expect(weekScheduledMinutes(weeks[0]!, week)).toBe(70)
  })

  it('keeps one short session in a small week without locked ones', () => {
    const { weeks } = clampGeneratedBlockWeeks(
      [{ weekNumber: 1, workouts: [ride(1, 60), ride(2, 60)] }],
      [target(1, 10)]
    )
    expect(weeks[0]!.workouts!.map((w) => w.durationMinutes)).toEqual([15])
  })

  it('fits the new sessions into what the locked ones leave of the week', () => {
    const week = target(1, 120, { allowedDaysOfWeek: [2, 3], lockedMinutes: 100 })
    const { weeks } = clampGeneratedBlockWeeks(
      [{ weekNumber: 1, workouts: [ride(1, 100, 80), ride(2, 100, 80)] }],
      [week]
    )
    expect(weeks[0]!.workouts!.map((w) => w.durationMinutes)).toEqual([100, 30])
    expect(weekScheduledMinutes(weeks[0]!, week)).toBe(130)
  })

  it('adds nothing when the locked sessions alone exceed the week', () => {
    const { weeks } = clampGeneratedBlockWeeks(
      [{ weekNumber: 1, workouts: [ride(2, 100, 80)] }],
      [target(1, 120, { lockedMinutes: 160 })]
    )
    expect(weeks[0]!.workouts).toEqual([])
  })

  it('shortens distance and load with the duration and drops amounts from the texts', () => {
    const run = {
      ...ride(2, 120, 60),
      type: 'Run',
      title: '20 km easy run',
      description: 'Run 20 km at an easy effort. Stay in Z2.',
      reasoningText: 'Two hours build endurance: 120 min.',
      distanceMeters: 20000
    }
    const { weeks } = clampGeneratedBlockWeeks(
      [{ weekNumber: 1, workouts: [run] }],
      [target(1, 60)]
    )
    expect(weeks[0]!.workouts![0]).toMatchObject({
      durationMinutes: 65,
      tssEstimate: 33,
      distanceMeters: 10800,
      title: 'easy run',
      description: 'Stay in Z2.',
      reasoningText: ''
    })
  })

  it('takes no distance over to a session whose duration was too short to be true', () => {
    const { weeks } = clampGeneratedBlockWeeks(
      [{ weekNumber: 1, workouts: [{ ...ride(2, 5, 30), distanceMeters: 8000 }] }],
      [target(1, 300)]
    )
    expect(weeks[0]!.workouts![0]).toMatchObject({ durationMinutes: 15, distanceMeters: null })
  })

  it('clamps implausible durations into bounds', () => {
    const weeks: GeneratedBlockWeek[] = [
      { weekNumber: 1, workouts: [{ dayOfWeek: 2, type: 'Gym', durationMinutes: 6 }] }
    ]
    const { weeks: clamped } = clampGeneratedBlockWeeks(weeks, [target(1, 480)])
    expect(clamped[0]!.workouts![0]!.durationMinutes).toBe(MIN_WORKOUT_MINUTES)
  })

  it('leaves compliant weeks untouched', () => {
    const weeks: GeneratedBlockWeek[] = [{ weekNumber: 1, workouts: [ride(1, 90), ride(3, 90)] }]
    const { weeks: clamped, adjustments } = clampGeneratedBlockWeeks(weeks, [target(1, 300)])
    expect(clamped[0]!.workouts).toEqual(weeks[0]!.workouts)
    expect(adjustments).toEqual([])
  })

  it('does not touch rest days or out-of-schedule workouts when scaling', () => {
    const weeks: GeneratedBlockWeek[] = [
      {
        weekNumber: 1,
        workouts: [
          ride(1, 400),
          ride(2, 400),
          { dayOfWeek: 3, type: 'Rest', durationMinutes: 0 },
          ride(6, 240)
        ]
      }
    ]
    const { weeks: clamped } = clampGeneratedBlockWeeks(weeks, [
      target(1, 300, { allowedDaysOfWeek: [1, 2, 3] })
    ])
    const rest = clamped[0]!.workouts!.find((w) => w.type === 'Rest')!
    const saturday = clamped[0]!.workouts!.find((w) => w.dayOfWeek === 6)!
    expect(rest.durationMinutes).toBe(0)
    expect(saturday.durationMinutes).toBe(240)
  })
})

describe('TSS target', () => {
  const weeks: GeneratedBlockWeek[] = [
    { weekNumber: 1, workouts: [ride(1, 100, 200), ride(2, 100, 200)] }
  ]

  it('is not checked when the week has none', () => {
    expect(validateGeneratedBlockWeeks(weeks, [target(1, 200)])).toEqual([])
  })

  it('counts workouts without a model estimate against the same target as saved sessions', () => {
    const budget = target(1, 0, { tssTarget: 50 })
    const week = { weekNumber: 1, workouts: [ride(1, 120), ride(2, 60), ride(3, 60, 0)] }
    expect(weekScheduledTss(week, budget)).toBe(150)
    expect(validateGeneratedBlockWeeks([week], [budget]).map((v) => v.kind)).toEqual(['over_tss'])
    const [clamped] = clampGeneratedBlockWeeks([week], [budget]).weeks
    expect(weekScheduledTss(clamped!, budget)).toBe(75)
  })

  it('accepts an intense week but rejects and scales one far over it', () => {
    expect(validateGeneratedBlockWeeks(weeks, [target(1, 200, { tssTarget: 300 })])).toEqual([])

    const low = [target(1, 200, { tssTarget: 200 })]
    expect(validateGeneratedBlockWeeks(weeks, low).map((v) => v.kind)).toEqual(['over_tss'])
    const { weeks: clamped } = clampGeneratedBlockWeeks(weeks, low)
    expect(clamped[0]!.workouts!.map((w) => [w.durationMinutes, w.tssEstimate])).toEqual([
      [75, 150],
      [75, 150]
    ])
  })
})

describe('formatViolationsFeedback', () => {
  it('produces a corrective instruction listing each violation', () => {
    const weeks: GeneratedBlockWeek[] = [{ weekNumber: 1, workouts: [ride(1, 400), ride(2, 400)] }]
    const feedback = formatViolationsFeedback(validateGeneratedBlockWeeks(weeks, [target(1, 300)]))
    expect(feedback).toContain('REJECTED')
    expect(feedback).toContain('Week 1')
    expect(feedback).toContain('windows')
  })

  it('mentions the volume budget only when the volume is the problem', () => {
    const weeks: GeneratedBlockWeek[] = [{ weekNumber: 1, workouts: [ride(1, 2)] }]
    const feedback = formatViolationsFeedback(validateGeneratedBlockWeeks(weeks, [target(1, null)]))
    expect(feedback).toContain('implausible duration')
    expect(feedback).not.toContain('hard budgets')
  })
})

describe('resolveGeneratedWeeks', () => {
  const week = (weekNumber: number, title = `Week ${weekNumber}`): GeneratedBlockWeek => ({
    weekNumber,
    workouts: [{ dayOfWeek: 1, type: 'Ride', title }]
  })
  const targets = [1, 2].map((weekNumber) => ({ weekNumber, volumeTargetMinutes: 300 }))

  it('reads plan-wide numbers when a past week of the block may be missing', () => {
    const upcoming = [
      { weekNumber: 1, volumeTargetMinutes: 300, allowedDaysOfWeek: [] },
      ...[2, 3, 4].map((weekNumber) => ({ weekNumber, volumeTargetMinutes: 300 }))
    ]
    const { weeks } = resolveGeneratedWeeks(
      [2, 3, 4, 5].map((n) => week(n)),
      upcoming,
      2
    )

    expect(weeks.map(({ weekNumber, workouts }) => [weekNumber, workouts?.[0]?.title])).toEqual([
      [1, 'Week 2'],
      [2, 'Week 3'],
      [3, 'Week 4'],
      [4, 'Week 5']
    ])
  })

  it('ignores one week too many', () => {
    const four = [1, 2, 3, 4].map((weekNumber) => ({ weekNumber, volumeTargetMinutes: 300 }))
    const { weeks } = resolveGeneratedWeeks(
      [1, 2, 3, 4, 5].map((n) => week(n)),
      four,
      2
    )

    expect(weeks.map((resolved) => resolved.workouts?.[0]?.title)).toEqual([
      'Week 1',
      'Week 2',
      'Week 3',
      'Week 4'
    ])
  })

  it('reads week numbers within the block or within the plan', () => {
    const withinBlock = resolveGeneratedWeeks([week(2), week(1)], targets, 5)
    expect(withinBlock.missing).toEqual([])
    expect(withinBlock.weeks.map((w) => w.workouts?.[0]?.title)).toEqual(['Week 1', 'Week 2'])

    const withinPlan = resolveGeneratedWeeks([week(5), week(6)], targets, 5)
    expect(withinPlan.missing).toEqual([])
    expect(withinPlan.weeks).toEqual([week(1, 'Week 5'), week(2, 'Week 6')])
  })

  it.each([
    ['left out', [week(1)]],
    ['given twice', [week(1), week(2), week(2)]],
    ['without a list of workouts', [week(1), { weekNumber: 2 } as GeneratedBlockWeek]],
    ['numbered beyond the block', [week(1), week(3)]]
  ])('reports a week that is %s', (_name, weeks) => {
    expect(resolveGeneratedWeeks(weeks, targets, 1).missing).toEqual([2])
  })

  const rest = { dayOfWeek: 1, type: 'Rest', title: 'Off' }
  it.each([
    ['is empty', [], {}],
    ['has only days that do not exist', [ride(7, 60)], { allowedDaysOfWeek: [0, 1, 2] }],
    ['has only a locked day', [ride(1, 60)], { allowedDaysOfWeek: [2, 3], lockedMinutes: 60 }],
    ['has only rest days', [rest], {}],
    // Null: nobody set one. A week of 0 hours is a week off.
    ['has only rest days, without a target', [rest], { volumeTargetMinutes: null }]
  ])('reports a week with a target whose answer %s', (_name, workouts, extra) => {
    const { missing } = resolveGeneratedWeeks(
      [{ weekNumber: 1, workouts }],
      [target(1, 240, extra)],
      1
    )
    expect(missing).toEqual([1])
  })

  it.each([
    ['the week has no target', [], target(1, 0, { tssTarget: 0 })],
    ['the locked sessions fill it', [], target(1, 240, { lockedMinutes: 230 })],
    ['rest is a possible answer', [rest], target(1, 240, { allowsRest: true })],
    ['rest is a possible answer and there is no target', [], target(1, null, { allowsRest: true })],
    ['two days are left and there is no target', [], target(1, null, { allowedDaysOfWeek: [6, 0] })]
  ])('accepts a week without sessions when %s', (_name, workouts, week) => {
    expect(resolveGeneratedWeeks([{ weekNumber: 1, workouts }], [week], 1).missing).toEqual([])
  })

  it('does not need a week whose days have all passed', () => {
    const ended = [{ ...targets[0]!, allowedDaysOfWeek: [] }, targets[1]!]

    expect(resolveGeneratedWeeks([week(2)], ended, 1)).toEqual({ weeks: [week(2)], missing: [] })
  })
})

describe('the load of a session with another duration', () => {
  const clamp = (minutes: number, tssEstimate: number, intensity: string, maxTss = 300) =>
    clampGeneratedBlockWeeks(
      [
        {
          weekNumber: 1,
          workouts: [
            { dayOfWeek: 1, type: 'Ride', durationMinutes: minutes, tssEstimate, intensity }
          ]
        }
      ],
      [target(1, null, { maxMinutes: 30, maxTss, lockedTss: 280 })]
    ).weeks[0]!.workouts!

  it('counts against the limit as it is saved', () => {
    expect(clamp(10, 6, 'very_hard', 310)).toMatchObject([{ durationMinutes: 15, tssEstimate: 25 }])
    expect(clamp(10, 6, 'very_hard')).toEqual([])
  })

  it('stays plausible when it is rounded', () => {
    const [shortened] = clamp(60, 29, 'moderate')
    expect(shortened!.durationMinutes).toBe(30)
    expect(shortened!.tssEstimate).toBe(15)
    expect(agreeingTss({ ...shortened!, tss: shortened!.tssEstimate })).toBe(15)
    const [short] = clamp(105, 50, 'moderate')
    expect(agreeingTss({ ...short!, tss: short!.tssEstimate })).toBe(short!.tssEstimate)
  })
})
