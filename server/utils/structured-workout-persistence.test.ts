import { describe, expect, it } from 'vitest'
import { normalizeTargetPolicy } from './workout-target-policy'
import { normalizeTargetFormatPolicy } from './workout-target-format-policy'
import {
  estimateStrengthExerciseDurationSec,
  normalizeStructuredWorkoutForPersistence,
  computeStructuredWorkoutDurationSec,
  computeStructuredWorkoutMetrics,
  selectStepIntensity,
  toIntensityFactorFromTarget
} from './structured-workout-persistence'

describe('structured workout persistence', () => {
  const refs = {
    ftp: 290,
    lthr: 168,
    maxHr: 185,
    thresholdPace: 2.345,
    hrZones: [],
    powerZones: [],
    paceZones: []
  }

  it('enforces strict primary for run steps during persistence normalization', () => {
    const normalized = normalizeStructuredWorkoutForPersistence(
      {
        steps: [
          {
            type: 'Active',
            durationSeconds: 300,
            primaryTarget: 'power',
            power: { range: { start: 108, end: 110 }, units: '%' },
            heartRate: { range: { start: 0.9, end: 0.92 }, units: 'LTHR' }
          }
        ]
      },
      {
        refs,
        workoutType: 'Run',
        targetPolicy: {
          primaryMetric: 'power',
          fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
          strictPrimary: true,
          allowMixedTargetsPerStep: false,
          defaultTargetStyle: 'range',
          preferRangesForSteady: true
        },
        targetFormatPolicy: {
          heartRate: { mode: 'percentLthr', preferRange: true },
          power: { mode: 'percentFtp', preferRange: true },
          pace: { mode: 'percentPace', preferRange: true },
          cadence: { mode: 'rpm' }
        }
      }
    )

    expect(normalized.steps[0].primaryTarget).toBe('power')
    expect(normalized.steps[0].power).toMatchObject({
      range: { start: 1.08, end: 1.1 },
      units: '%'
    })
    expect(normalized.steps[0].heartRate).toBeUndefined()
  })

  it('computes metrics from the primary target before secondary guardrails', () => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            primaryTarget: 'power',
            power: { value: 1.1, units: '%' },
            heartRate: { value: 0.6, units: 'LTHR' }
          }
        ]
      },
      {
        refs,
        fallbackOrder: ['heartRate', 'power', 'pace', 'rpe']
      }
    )

    expect(metrics.tss).toBe(20)
    expect(metrics.workIntensity).toBe(1.1)
  })

  it('normalizes whole-percent LTHR ranges from compact drafts into decimal fractions', () => {
    const normalized = normalizeStructuredWorkoutForPersistence(
      {
        steps: [
          {
            type: 'Warmup',
            intent: 'warmup',
            durationSeconds: 300,
            primaryTarget: 'heartRate',
            heartRate: { range: { start: 80, end: 85 }, units: 'LTHR' }
          },
          {
            type: 'Active',
            intent: 'threshold',
            durationSeconds: 360,
            primaryTarget: 'heartRate',
            heartRate: { range: { start: 94, end: 99 }, units: 'LTHR' }
          }
        ]
      },
      {
        refs,
        workoutType: 'Run',
        targetPolicy: {
          primaryMetric: 'heartRate',
          fallbackOrder: ['heartRate', 'power', 'pace', 'rpe'],
          strictPrimary: true,
          allowMixedTargetsPerStep: false,
          defaultTargetStyle: 'range',
          preferRangesForSteady: true
        },
        targetFormatPolicy: {
          heartRate: { mode: 'percentLthr', preferRange: true },
          power: { mode: 'percentFtp', preferRange: true },
          pace: { mode: 'percentPace', preferRange: true },
          cadence: { mode: 'rpm' }
        }
      }
    )

    expect(normalized.steps[0].heartRate.units).toBe('LTHR')
    expect(normalized.steps[0].heartRate.range.start).toBeCloseTo(0.8)
    expect(normalized.steps[0].heartRate.range.end).toBeCloseTo(0.85)
    expect(normalized.steps[1].heartRate.units).toBe('LTHR')
    expect(normalized.steps[1].heartRate.range.start).toBeCloseTo(0.94)
    expect(normalized.steps[1].heartRate.range.end).toBeCloseTo(0.99)
  })

  it('computes recursive duration for repeated nested steps', () => {
    const durationSec = computeStructuredWorkoutDurationSec({
      steps: [
        { type: 'Warmup', durationSeconds: 300 },
        {
          type: 'Active',
          reps: 4,
          steps: [
            { type: 'Active', durationSeconds: 60 },
            { type: 'Active', durationSeconds: 300 }
          ]
        },
        { type: 'Active', durationSeconds: 600 },
        { type: 'Cooldown', durationSeconds: 300 }
      ]
    })

    expect(durationSec).toBe(2640)
  })

  it.each([
    ['Ride', 1200],
    ['VirtualRide', 1200],
    ['Hike', 3600]
  ])('estimates the duration of a 10 km %s step', (type, expected) => {
    const structure = { steps: [{ type: 'Active', distance: 10000 }] }

    expect(computeStructuredWorkoutDurationSec(structure, type)).toBe(expected)
  })

  it('computes duration for grouped strength exercises', () => {
    const durationSec = computeStructuredWorkoutDurationSec({
      exercises: [
        {
          name: 'Back Squat',
          group: 'Main Lifts',
          sets: 4,
          reps: '5',
          rest: '2m'
        },
        {
          name: 'Split Squat',
          group: 'Accessories',
          sets: 3,
          reps: '8',
          rest: '90s'
        }
      ]
    })

    expect(durationSec).toBe(970)
  })

  it('computes duration for block-based strength steps', () => {
    const durationSec = computeStructuredWorkoutDurationSec({
      blocks: [
        {
          type: 'warmup',
          title: 'Warm Up',
          steps: [
            {
              name: 'Foam Roll',
              prescriptionMode: 'duration',
              setRows: [{ index: 1, value: '600' }]
            }
          ]
        },
        {
          type: 'single_exercise',
          title: 'Main Lift',
          steps: [
            {
              name: 'Back Squat',
              prescriptionMode: 'reps',
              defaultRest: '2m',
              setRows: [
                { index: 1, value: '5' },
                { index: 2, value: '5' },
                { index: 3, value: '5' }
              ]
            }
          ]
        }
      ]
    })

    expect(durationSec).toBe(1035)
  })

  it('computes fallback tss and work intensity for strength exercises', () => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        exercises: [
          {
            name: 'Deadlift',
            group: 'Main Lifts',
            sets: 5,
            reps: '3',
            rest: '3m'
          }
        ]
      },
      {
        refs,
        fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
        workoutType: 'WeightTraining'
      }
    )

    expect(metrics.durationSec).toBe(975)
    expect(metrics.tss).toBe(11)
    expect(metrics.workIntensity).toBeCloseTo(0.64, 2)
  })

  it('computes fallback tss and work intensity for block-based strength workouts', () => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        blocks: [
          {
            type: 'single_exercise',
            title: 'Main Lift',
            steps: [
              {
                name: 'Deadlift',
                prescriptionMode: 'reps',
                defaultRest: '3m',
                setRows: [
                  { index: 1, value: '3' },
                  { index: 2, value: '3' },
                  { index: 3, value: '3' },
                  { index: 4, value: '3' },
                  { index: 5, value: '3' }
                ]
              }
            ]
          }
        ]
      },
      {
        refs,
        fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
        workoutType: 'WeightTraining'
      }
    )

    expect(metrics.durationSec).toBe(975)
    expect(metrics.tss).toBe(11)
    expect(metrics.workIntensity).toBeCloseTo(0.64, 2)
  })

  it('infers run duration from distance and pace target', () => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        steps: [
          {
            type: 'Active',
            distance: 1000,
            primaryTarget: 'pace',
            pace: { value: 3.0, units: 'm/s' }
          }
        ]
      },
      {
        refs,
        fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'],
        workoutType: 'Run'
      }
    )

    expect(metrics.durationSec).toBe(333)
    expect(metrics.distanceMeters).toBe(1000)
  })

  it('infers run distance from duration and pace target', () => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            primaryTarget: 'pace',
            pace: { value: 3.0, units: 'm/s' }
          }
        ]
      },
      {
        refs,
        fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'],
        workoutType: 'Run'
      }
    )

    expect(metrics.distanceMeters).toBe(1800)
  })

  it('reports no run distance when a step has neither a distance nor a pace', () => {
    const distanceOf = (warmup: any) =>
      computeStructuredWorkoutMetrics(
        {
          steps: [
            warmup,
            {
              reps: 2,
              steps: [{ type: 'Active', durationSeconds: 900, pace: { value: 4, units: 'm/s' } }]
            }
          ]
        },
        { refs, fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'], workoutType: 'Run' }
      ).distanceMeters

    expect(distanceOf({ type: 'Warmup', durationSeconds: 900, rpe: 3 })).toBe(0)
    expect(distanceOf({ type: 'Warmup', distance: 2000, rpe: 3 })).toBe(9200)
    expect(distanceOf({ type: 'Rest', durationSeconds: 90 })).toBe(7200)
  })

  it('infers swim duration from distance and target split', () => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        steps: [
          {
            type: 'Active',
            distance: 100,
            stroke: 'Free',
            targetSplit: '2:00/100m',
            primaryTarget: 'pace',
            pace: { range: { start: 0.8, end: 0.85 }, units: 'Pace' }
          }
        ]
      },
      {
        refs,
        fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'],
        workoutType: 'Swim'
      }
    )

    expect(metrics.durationSec).toBe(120)
    expect(metrics.distanceMeters).toBe(100)
  })

  it('uses configured power zone bounds instead of generic zone mapping', () => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            primaryTarget: 'power',
            power: { value: 2, units: 'power_zone' }
          }
        ]
      },
      {
        refs,
        fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
        workoutType: 'Ride'
      }
    )

    expect(metrics.workIntensity).toBe(0.65)
    expect(metrics.tss).toBe(7)
  })

  it('maps running pace zones to configured pace-zone bounds', () => {
    const intensity = toIntensityFactorFromTarget({ value: 1, units: 'pace_zone' }, 'pace', {
      ...refs,
      thresholdPace: 4,
      paceZones: [
        { min: 0, max: 3.2 },
        { min: 3.21, max: 3.56 },
        { min: 3.57, max: 3.8 }
      ]
    })

    expect(intensity).toBeCloseTo(0.4)
  })

  it('normalizes %pace units correctly', () => {
    const intensity = toIntensityFactorFromTarget({ value: 93, units: '%pace' }, 'pace', {
      ...refs,
      thresholdPace: 4.329
    })

    expect(intensity).toBeCloseTo(0.93)
  })

  it('preserves warmup and cooldown ranges as ramps during persistence normalization', () => {
    const normalized = normalizeStructuredWorkoutForPersistence(
      {
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 600,
            primaryTarget: 'power',
            power: { range: { start: 0.5, end: 0.7 }, units: '%' }
          },
          {
            type: 'Cooldown',
            durationSeconds: 300,
            primaryTarget: 'power',
            power: { range: { start: 0.6, end: 0.45 }, units: '%' }
          }
        ]
      },
      {
        refs,
        workoutType: 'Ride',
        targetPolicy: {
          primaryMetric: 'power',
          fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
          strictPrimary: true,
          allowMixedTargetsPerStep: false,
          defaultTargetStyle: 'range',
          preferRangesForSteady: true
        },
        targetFormatPolicy: {
          heartRate: { mode: 'percentLthr', preferRange: true },
          power: { mode: 'percentFtp', preferRange: true },
          pace: { mode: 'percentPace', preferRange: true },
          cadence: { mode: 'rpm' }
        }
      }
    )

    expect(normalized.steps[0].power.ramp).toBe(true)
    expect(normalized.steps[1].power.ramp).toBe(true)
  })

  it.each([
    ['a range marked as such', {}, { ramp: false }],
    ['a range of Intervals.icu, which marks its ramps', { source: 'INTERVALS_IMPORT' }, {}]
  ])('keeps %s steady in a warmup and a cooldown', (_name, structure, mark) => {
    const power = { range: { start: 0.5, end: 0.7 }, units: '%', ...mark }
    const { steps } = normalizeStructuredWorkoutForPersistence(
      {
        ...structure,
        steps: ['Warmup', 'Cooldown'].map((type) => ({
          type,
          durationSeconds: 600,
          primaryTarget: 'power',
          power
        }))
      },
      {
        refs: {
          ftp: 250,
          lthr: 170,
          maxHr: 190,
          thresholdPace: 0,
          hrZones: [],
          powerZones: [],
          paceZones: []
        },
        targetPolicy: normalizeTargetPolicy(null, 'POWER_HR_PACE'),
        targetFormatPolicy: normalizeTargetFormatPolicy(null)
      }
    )
    expect(steps).toHaveLength(2)
    for (const step of steps) {
      expect(step.power).toMatchObject({ range: { start: 0.5, end: 0.7 }, ramp: false })
    }
  })

  it('keeps warmup and cooldown pace ranges flat when preferRange is enabled', () => {
    const normalized = normalizeStructuredWorkoutForPersistence(
      {
        steps: [
          {
            type: 'Warmup',
            durationSeconds: 300,
            primaryTarget: 'pace',
            pace: { range: { start: 0.6, end: 0.78 }, units: 'Pace' }
          },
          {
            type: 'Cooldown',
            durationSeconds: 300,
            primaryTarget: 'pace',
            pace: { range: { start: 0.78, end: 0.6 }, units: 'Pace' }
          }
        ]
      },
      {
        refs,
        workoutType: 'Run',
        targetPolicy: {
          primaryMetric: 'pace',
          fallbackOrder: ['pace', 'heartRate', 'power', 'rpe'],
          strictPrimary: true,
          allowMixedTargetsPerStep: false,
          defaultTargetStyle: 'range',
          preferRangesForSteady: true
        },
        targetFormatPolicy: {
          heartRate: { mode: 'percentLthr', preferRange: true },
          power: { mode: 'percentFtp', preferRange: true },
          pace: { mode: 'percentPace', preferRange: true },
          cadence: { mode: 'rpm' }
        }
      }
    )

    expect(normalized.steps[0].pace.ramp).toBe(false)
    expect(normalized.steps[1].pace.ramp).toBe(false)
  })

  it('keeps recovery ranges flat instead of inferring ramps', () => {
    const normalized = normalizeStructuredWorkoutForPersistence(
      {
        steps: [
          {
            type: 'Rest',
            durationSeconds: 180,
            primaryTarget: 'power',
            power: { range: { start: 0.5, end: 0.6 }, units: '%' }
          }
        ]
      },
      {
        refs,
        workoutType: 'Ride',
        targetPolicy: {
          primaryMetric: 'power',
          fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
          strictPrimary: true,
          allowMixedTargetsPerStep: false,
          defaultTargetStyle: 'range',
          preferRangesForSteady: true
        },
        targetFormatPolicy: {
          heartRate: { mode: 'percentLthr', preferRange: true },
          power: { mode: 'percentFtp', preferRange: true },
          pace: { mode: 'percentPace', preferRange: true },
          cadence: { mode: 'rpm' }
        }
      }
    )

    expect(normalized.steps[0].power.ramp).toBe(false)
  })
})

describe('toIntensityFactorFromTarget without references', () => {
  const noRefs = {
    ftp: 0,
    lthr: 0,
    maxHr: 0,
    thresholdPace: 0,
    hrZones: [],
    powerZones: [],
    paceZones: []
  }

  // The three absolute-unit paths must agree: with no reference value there is
  // nothing to divide by, so the only honest answer is `null`. Returning a
  // plausible number here (e.g. by assuming an FTP of 250) hides the missing
  // reference from every caller — that fabrication masked CW-402.
  it('returns null for absolute watts, bpm and pace alike when no reference exists', () => {
    expect(toIntensityFactorFromTarget({ value: 250, units: 'w' }, 'power', noRefs)).toBeNull()
    expect(toIntensityFactorFromTarget({ value: 300, units: 'watts' }, 'power', noRefs)).toBeNull()
    expect(
      toIntensityFactorFromTarget({ value: 150, units: 'bpm' }, 'heartRate', noRefs)
    ).toBeNull()
    expect(toIntensityFactorFromTarget({ value: 4.5, units: 'min/km' }, 'pace', noRefs)).toBeNull()
  })

  it('does not invent an FTP for a watts range either', () => {
    expect(
      toIntensityFactorFromTarget({ range: { start: 240, end: 260 }, units: 'w' }, 'power', noRefs)
    ).toBeNull()
  })

  it('still converts absolute watts when an FTP is available', () => {
    // Deliberately away from 250 so a reintroduced magic constant cannot pass.
    const intensity = toIntensityFactorFromTarget({ value: 250, units: 'w' }, 'power', {
      ...noRefs,
      ftp: 265
    })

    expect(intensity).toBeCloseTo(250 / 265)
  })

  it('leaves relative and percentage power targets unaffected without an FTP', () => {
    expect(toIntensityFactorFromTarget({ value: 85, units: '%' }, 'power', noRefs)).toBeCloseTo(
      0.85
    )
    expect(
      toIntensityFactorFromTarget({ value: 0.85, units: 'relative' }, 'power', noRefs)
    ).toBeCloseTo(0.85)
    expect(
      toIntensityFactorFromTarget({ value: 95, units: 'pct_ftp' }, 'power', noRefs)
    ).toBeCloseTo(0.95)
  })

  it('leaves power-zone targets unaffected without an FTP', () => {
    expect(
      toIntensityFactorFromTarget({ value: 4, units: 'power_zone' }, 'power', noRefs)
    ).toBeCloseTo(0.85)
    expect(toIntensityFactorFromTarget({ value: 2, units: 'zone' }, 'power', noRefs)).toBeCloseTo(
      0.65
    )
  })

  it('advances selectStepIntensity to the next metric when watts yield nothing', () => {
    const intensity = selectStepIntensity(
      {
        type: 'Active',
        power: { value: 250, units: 'w' },
        heartRate: { value: 0.9, units: 'lthr' }
      },
      noRefs,
      ['power', 'heartRate', 'pace', 'rpe']
    )

    expect(intensity).toBeCloseTo(0.9)
  })

  it('falls back to RPE, then to the step-type default, rather than a fabricated watts intensity', () => {
    expect(
      selectStepIntensity({ type: 'Active', power: { value: 250, units: 'w' }, rpe: 5 }, noRefs, [
        'power',
        'heartRate',
        'pace',
        'rpe'
      ])
    ).toBeCloseTo(0.5)

    expect(
      selectStepIntensity({ type: 'Warmup', power: { value: 150, units: 'w' } }, noRefs, [
        'power',
        'heartRate',
        'pace',
        'rpe'
      ])
    ).toBeCloseTo(0.5)

    expect(
      selectStepIntensity({ type: 'Active', power: { value: 250, units: 'w' } }, noRefs, [
        'power',
        'heartRate',
        'pace',
        'rpe'
      ])
    ).toBeCloseTo(0.75)
  })
})

describe('strength rests and distances', () => {
  const rows = (restOverride?: unknown) =>
    Array.from({ length: 10 }, () => ({ value: '10', restOverride }))

  it.each([
    [{ prescriptionMode: 'reps', defaultRest: '0s', setRows: rows() }, 500],
    [{ prescriptionMode: 'reps', defaultRest: '60s', setRows: rows('0s') }, 500],
    [{ prescriptionMode: 'reps', defaultRest: '60s', setRows: rows(0) }, 500],
    [{ prescriptionMode: 'reps', setRows: rows('') }, 1400],
    [{ prescriptionMode: 'reps', defaultRest: 'as needed', setRows: rows() }, 1400],
    [{ sets: 10, reps: '10', rest: '0s' }, 500],
    [{ sets: 1, reps: '400', prescriptionType: 'distance_meters' }, 357]
  ])('%#: takes %j seconds', (exercise, seconds) => {
    expect(estimateStrengthExerciseDurationSec(exercise)).toBe(seconds)
  })
})

it('uses a timed run step in durationSec for duration, distance and load', () => {
  const steps = [{ durationSec: 900, pace: { value: 3, units: 'm/s' } }]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 4 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Run', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ durationSec: 900, distanceMeters: 2700, tss: 14 })
})

it('estimates the distance of timed swim steps at the entered pace', () => {
  const steps = [{ durationSeconds: 900, pace: { value: 90, units: 's/100yd' } }]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Swim', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ durationSec: 900, distanceMeters: 914 })
})

it('rates the swim by the written split used for its duration', () => {
  const steps = [
    { distance: 100, reps: 10, targetSplit: '1:40/100m', pace: { value: 0.8, units: 'Pace' } }
  ]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 1 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Swim', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ durationSec: 1000, distanceMeters: 1000, tss: 28 })
})

it('times a rowing distance at the prescribed split per 500 m', () => {
  const steps = [{ distance: 2000, pace: { value: 2, units: '/500m' } }]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Rowing', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ durationSec: 480, distanceMeters: 2000 })
})

it('rounds a set of timed yard swims only after adding up the lengths', () => {
  const steps = [{ reps: 10, durationSeconds: 90, pace: { value: 90, units: 's/100yd' } }]
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 }
  expect(
    computeStructuredWorkoutMetrics(
      { steps },
      { refs, workoutType: 'Swim', fallbackOrder: ['pace'] }
    )
  ).toMatchObject({ durationSec: 900, distanceMeters: 914 })
})

it('does not replace a 2600 m swim with only the distance of its targeted repeats', () => {
  const total = (work: object) =>
    computeStructuredWorkoutMetrics(
      {
        steps: [
          { type: 'Warmup', durationSeconds: 900 },
          { reps: 2, steps: [work] },
          { type: 'Cooldown', durationSeconds: 600 }
        ]
      },
      {
        workoutType: 'Swim',
        refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 1.25 },
        fallbackOrder: ['pace']
      }
    ).distanceMeters
  expect(total({ durationSeconds: 600, pace: { value: 0.9, units: 'Pace' } })).toBe(0)
  expect(total({ distance: 1300 })).toBe(2600)
})

it.each([undefined, 'drill'])(
  'keeps swim effort without inventing speed for split %s',
  (targetSplit) => {
    const metrics = computeStructuredWorkoutMetrics(
      {
        steps: [{ durationSeconds: 3600, pace: { units: 'Pace', value: 0.9 }, targetSplit }]
      },
      {
        workoutType: 'Swim',
        refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
        fallbackOrder: ['pace']
      }
    )
    expect(metrics).toMatchObject({ distanceMeters: 0, tss: 81 })
  }
)

it('does not reinterpret a relative swim target as an absolute speed for an invalid split', () => {
  const metrics = computeStructuredWorkoutMetrics(
    {
      steps: [{ durationSeconds: 3600, pace: { units: 'Pace', value: 0.9 }, targetSplit: 'easy' }]
    },
    {
      workoutType: 'Swim',
      refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
      fallbackOrder: ['pace']
    }
  )
  expect(metrics.tss).toBe(81)
})

it('does not use a unitless relative swim target as metres per second', () => {
  const metrics = computeStructuredWorkoutMetrics(
    {
      steps: [{ durationSeconds: 1200, pace: { kind: 'relative', value: 0.85 } }]
    },
    {
      workoutType: 'Swim',
      refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
      fallbackOrder: ['pace']
    }
  )
  expect(metrics.distanceMeters).toBe(0)
})

it.each(['Row', 'Indoor Rowing'])('computes distance from timed %s splits', (workoutType) => {
  const metrics = computeStructuredWorkoutMetrics(
    {
      steps: [{ durationSeconds: 1200, pace: { units: '/500m', value: 2 } }]
    },
    {
      workoutType,
      refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 },
      fallbackOrder: ['pace']
    }
  )
  expect(metrics.distanceMeters).toBe(5000)
})
