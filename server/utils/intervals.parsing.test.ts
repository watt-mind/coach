import { normalizeIntervalsPlannedWorkout } from './intervals'
import { WorkoutConverter } from './workout-converter'
import { WorkoutParser } from './workout-parser'
import { describe, it, expect } from 'vitest'

// Mock minimal event structure
const createEvent = (steps: any[], type = 'Ride', overrides: Record<string, any> = {}) => ({
  id: 'test-id',
  start_date_local: '2025-01-01T00:00:00',
  name: 'Test Workout',
  type,
  category: 'WORKOUT',
  workout_doc: { steps },
  ...overrides
})

describe('Intervals.icu Parsing Logic', () => {
  describe('Cadence Normalization', () => {
    it('should handle simple number cadence', () => {
      const event = createEvent([{ duration: 60, cadence: 90 }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].cadence).toBe(90)
    })

    it('should handle object cadence with value', () => {
      const event = createEvent([{ duration: 60, cadence: { value: 90, units: 'rpm' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].cadence).toBe(90)
    })

    it('should normalize cadence range to average', () => {
      const event = createEvent([{ duration: 60, cadence: { start: 80, end: 100, units: 'rpm' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].cadence).toBe(90) // (80+100)/2
    })

    it('should handle missing/invalid cadence gracefully', () => {
      const event = createEvent([{ duration: 60, cadence: { foo: 'bar' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].cadence).toBeUndefined()
    })
  })

  describe('Power Normalization', () => {
    it('should normalize %ftp to ratio (value > 5)', () => {
      const event = createEvent([{ duration: 60, power: { value: 90, units: '%ftp' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].power.value).toBe(0.9)
    })

    it('should normalize %ftp to ratio (explicit units)', () => {
      const event = createEvent([{ duration: 60, power: { value: 0.9, units: '%ftp' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].power.value).toBeCloseTo(0.9) // Fixed: should not divide by 100 if already ratio
    })

    it('should normalize power range with %ftp', () => {
      const event = createEvent([{ duration: 60, power: { start: 80, end: 100, units: '%ftp' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const step = result.structuredWorkout!.steps[0]
      expect(step.power.range.start).toBe(0.8)
      expect(step.power.range.end).toBe(1.0)
      expect(step.power.start).toBeUndefined() // Should clean up
    })

    it('should keep watts as absolute values', () => {
      const event = createEvent([{ duration: 60, power: { value: 200, units: 'w' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].power.value).toBe(200)
    })

    it('should keep watts range as absolute values', () => {
      const event = createEvent([{ duration: 60, power: { start: 200, end: 300, units: 'w' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const step = result.structuredWorkout!.steps[0]
      expect(step.power.range.start).toBe(200)
      expect(step.power.range.end).toBe(300)
    })

    it('repairs malformed absolute %pace seconds from imported planned runs', () => {
      const event = createEvent(
        [{ duration: 600, pace: { start: 390, end: 420, units: '%pace' } }],
        'Run'
      )
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const step = result.structuredWorkout!.steps[0]

      expect(step.pace.units).toBe('m/s')
      expect(step.pace.range.start).toBeCloseTo(2.564, 2)
      expect(step.pace.range.end).toBeCloseTo(2.381, 2)
    })

    it('repairs malformed absolute %pace minute values from imported planned runs', () => {
      const event = createEvent([{ duration: 600, pace: { value: 7, units: '%pace' } }], 'Run')
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const step = result.structuredWorkout!.steps[0]

      expect(step.pace.units).toBe('m/s')
      expect(step.pace.range?.start ?? step.pace.value).toBeCloseTo(2.381, 2)
    })
  })

  describe('Nested Steps (Repeats)', () => {
    it('should process nested steps recursively', () => {
      const event = createEvent([
        {
          reps: 3,
          steps: [
            { duration: 300, power: { start: 90, end: 100, units: '%ftp' } }, // Active
            { duration: 120, power: { value: 50, units: '%ftp' } } // Rest
          ]
        }
      ])

      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const parentStep = result.structuredWorkout!.steps[0]
      const activeStep = parentStep.steps[0]
      const restStep = parentStep.steps[1]

      // Check Active Step normalization
      expect(activeStep.power.range.start).toBe(0.9)
      expect(activeStep.power.range.end).toBe(1.0)
      expect(activeStep.type).toBe('Active') // > 60% intensity

      // Check Rest Step normalization
      expect(restStep.power.value).toBe(0.5)
      expect(restStep.type).toBe('Rest') // < 60% intensity
    })

    it('should handle deeply nested steps', () => {
      const event = createEvent([
        {
          reps: 2,
          steps: [
            {
              reps: 3,
              steps: [{ duration: 30, power: { value: 150, units: '%ftp' } }]
            }
          ]
        }
      ])

      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const innerStep = result.structuredWorkout!.steps[0].steps[0].steps[0]

      expect(innerStep.power.value).toBe(1.5)
    })

    it('preserves rest steps labeled OFF after export/import round-trip', () => {
      const text = WorkoutConverter.toIntervalsICU({
        title: 'Bike Intervals',
        description: '',
        type: 'Ride',
        steps: [
          {
            type: 'Active',
            reps: 3,
            steps: [
              { type: 'Active', name: 'ON', durationSeconds: 120, power: { value: 1, units: '%' } },
              { type: 'Rest', name: 'OFF', durationSeconds: 60, power: { value: 0.5, units: '%' } }
            ]
          }
        ]
      } as any)

      const event = createEvent(WorkoutParser.parseIntervalsICU(text))
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const offStep = result.structuredWorkout!.steps[0].steps[1]

      expect(offStep.name).toBe('OFF')
      expect(offStep.type).toBe('Rest')
    })

    it('preserves run recovery jog steps and removes metric label noise after round-trip', () => {
      const text = WorkoutConverter.toIntervalsICU({
        title: 'Run Intervals',
        description: '',
        type: 'Run',
        steps: [
          {
            type: 'Active',
            reps: 2,
            steps: [
              {
                type: 'Active',
                name: 'Tempo',
                durationSeconds: 300,
                heartRate: { range: { start: 0.82, end: 0.88 }, units: 'LTHR' }
              },
              {
                type: 'Rest',
                name: 'Jog',
                durationSeconds: 120,
                heartRate: { value: 0.65, units: 'LTHR' }
              }
            ]
          }
        ]
      } as any)

      const event = createEvent(WorkoutParser.parseIntervalsICU(text), 'Run')
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const steps = result.structuredWorkout!.steps[0].steps

      expect(steps[0].name).toBe('Tempo')
      expect(steps[0].type).toBe('Active')
      expect(steps[1].name).toBe('Jog')
      expect(steps[1].type).toBe('Rest')
    })
  })

  describe('Swim Distance Handling', () => {
    it('parses bare swim meter tokens as distance instead of minutes', () => {
      const steps = WorkoutParser.parseIntervalsICU(
        '4x\n  - 200m 73-77% LTHR\n  - Recupero Facile 40s 58-62% LTHR',
        { workoutType: 'Swim' }
      )
      const workStep = steps[0]?.steps?.[0]

      expect(workStep?.distance).toBe(200)
      expect(workStep?.durationSeconds).toBeUndefined()
    })

    it('keeps short swim m tokens as minutes for warmup/rest timing', () => {
      const steps = WorkoutParser.parseIntervalsICU(
        'Warmup\n- Échauffement progressif 5m\n- Repos fixe 1m 50%',
        { workoutType: 'Swim' }
      )

      expect(steps[0]?.durationSeconds).toBe(300)
      expect(steps[0]?.distance).toBeUndefined()
      expect(steps[1]?.durationSeconds).toBe(60)
      expect(steps[1]?.distance).toBeUndefined()
    })

    it('keeps non-swim bare m tokens as minutes', () => {
      const steps = WorkoutParser.parseIntervalsICU('- Steady 10m 70%', { workoutType: 'Ride' })
      expect(steps[0]?.durationSeconds).toBe(600)
      expect(steps[0]?.distance).toBeUndefined()
    })

    it('repairs swim distances embedded in step names during generation/import round-trip', () => {
      const event = createEvent(
        [
          {
            reps: 4,
            steps: [
              { type: 'Active', name: '400m Crawl Tempo', durationSeconds: 480 },
              { type: 'Active', name: '100m Pull Buoy', durationSeconds: 120 }
            ]
          }
        ],
        'Swim'
      )

      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const reps = result.structuredWorkout!.steps[0]

      expect(reps.steps[0].distance).toBe(400)
      expect(reps.steps[0].name).toBe('Crawl Tempo')
      expect(reps.steps[1].distance).toBe(100)
      expect(reps.steps[1].name).toBe('Pull Buoy')
      expect(reps.distance).toBe(2000)
    })

    it('reparses suspicious remote swim descriptions when workout_doc lost distances', () => {
      const event = createEvent(
        [
          {
            reps: 4,
            type: 'Active',
            steps: [
              { type: 'Rest', durationSeconds: 24000 },
              { type: 'Rest', durationSeconds: 6000 }
            ],
            durationSeconds: 120000
          }
        ],
        'Swim',
        {
          description:
            'Warmup\n- Échauffement progressif 5m\n\nMain Set\n4x\n  - 400m Crawl Tempo 8m RPE 6\n  - 100m Pull Buoy & Pads 2m RPE 7\n\nCooldown\n- Retour au calme 5m'
        }
      )

      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      const reps = result.structuredWorkout!.steps[1]

      expect(result.structuredWorkout!.steps[0].durationSeconds).toBe(300)
      expect(reps.steps[0].distance).toBe(400)
      expect(reps.steps[0].durationSeconds).toBe(480)
      expect(reps.steps[1].distance).toBe(100)
      expect(reps.steps[1].durationSeconds).toBe(120)
    })
  })

  describe('Type Inference', () => {
    it('should infer Warmup and Cooldown from flags', () => {
      const event = createEvent([
        { duration: 600, warmup: true },
        { duration: 600, cooldown: true }
      ])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].type).toBe('Warmup')
      expect(result.structuredWorkout!.steps[1].type).toBe('Cooldown')
    })

    it('should infer Rest based on low intensity (<60%)', () => {
      const event = createEvent([{ duration: 600, power: { value: 50, units: '%ftp' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].type).toBe('Rest')
    })

    it('should infer Active based on high intensity (>=60%)', () => {
      const event = createEvent([{ duration: 600, power: { value: 70, units: '%ftp' } }])
      const result = normalizeIntervalsPlannedWorkout(event as any, 'user-1')
      expect(result.structuredWorkout!.steps[0].type).toBe('Active')
    })
  })

  it('keeps an imported distance step by distance when its estimated time is a round one', () => {
    const event = createEvent([{ distance: 2000, duration: 600 }, { duration: 600 }], 'Run')
    const { steps } = normalizeIntervalsPlannedWorkout(event as any, 'user-1').structuredWorkout!
    expect(steps.map((step: any) => step.prescribedBy)).toEqual(['distance', undefined])
  })
})

describe.each(['typed', 'imported'])('%s swim distances', (source) => {
  it.each([
    ['Set 2 400m', 400],
    ['Set 2 400m', 400],
    ['Zone 2 400m', 400],
    ['Zone 2 400m', 400],
    ['RPE 7 200m', 200],
    ['RPE 7 200m', 200],
    ['Descend 1-4 100m', 100],
    ['Descend 1-4 100m', 100],
    ['Descend 1–4 100m', 100],
    ['Échauffement 1 000m', 1000],
    ['Z2 1 000m', 1000],
    ['4 100m', 100],
    ['4 100m', 100],
    ['4 100m', 100],
    ['10m 1 000m', 1000],
    ['10m 1000m', 1000],
    ['10m 1 000m', 1000],
    ['10m 1 500m', 1500],
    ['Drill 2 100m', 100],
    ['Part 2 100m', 100],
    ['Teil 2 100m', 100],
    ['Bloque 2 100m', 100],
    ['Bloc 2 100m', 100],
    ['Gyakorlat 2 100m', 100],
    ['Parte 2 100m', 100],
    ['セット 2 100m', 100],
    ['Blok 2 100m', 100],
    ['Часть 2 100m', 100],
    ['第 2 100m', 100],
    ['25 200m', 200],
    ['Lane 1 100yd', 91.44],
    ['Série 1 200m', 200],
    ['RPE 7 200m', 200],
    ['Descend 1-4 100m', 100],
    ['Round 2 400m', 400],
    ['Satz 2 400m', 400],
    ['Série 2 400m', 400],
    ['Step 2 800m 90% Pace', 800],
    ['Lane 4 100yd', 91.44],
    ['Steady 1 500m', 1500],
    ['Steady 1 500m', 1500],
    ['1 500m', 1500],
    ['2 x 1 500m', 1500]
  ] as const)('reads %s', (row, distance) => {
    const description = '- ' + row
    const steps =
      source === 'typed'
        ? WorkoutParser.parseIntervalsICU(description, { workoutType: 'Swim' })
        : normalizeIntervalsPlannedWorkout(
            createEvent([], 'Swim', { description }) as any,
            'athlete'
          ).structuredWorkout!.steps
    const step = steps[0]?.steps?.[0] ?? steps[0]
    if (row.startsWith('10m ')) expect(step?.durationSeconds).toBe(600)
    expect(step?.distance).toBeCloseTo(distance, 2)
    if (row.startsWith('RPE')) expect(step.rpe).toBe(7)
  })
})

it('keeps the original event intact when normalizing nested workout targets twice', () => {
  const power = { value: 250, units: '%ftp' }
  const event = createEvent([{ reps: 2, steps: [{ duration: 10, power }] }])
  const original = structuredClone(event)
  const first = normalizeIntervalsPlannedWorkout(event as any, 'athlete')
  const second = normalizeIntervalsPlannedWorkout(event as any, 'athlete')
  expect(second.structuredWorkout).toEqual(first.structuredWorkout)
  expect(first.rawJson).toEqual(original)
  expect(event).toEqual(original)
})

it('keeps target-level ramp flags on the way back from Intervals', () => {
  const power = { range: { start: 100, end: 200 }, units: 'w', ramp: true }
  const event = createEvent([{ duration: 300, power }])
  const { structuredWorkout } = normalizeIntervalsPlannedWorkout(event as any, 'athlete')
  expect(structuredWorkout!.steps[0].power).toEqual(power)
  expect(
    WorkoutConverter.toERG({ title: 'Build', description: '', steps: structuredWorkout!.steps })
  ).toContain('0.00\t100\r\n5.00\t200')
})

it('exports an imported 350% sprint at the prescribed power', () => {
  const event = createEvent([{ duration: 10, power: { value: 350, units: '%ftp' } }])
  const { structuredWorkout } = normalizeIntervalsPlannedWorkout(event as any, 'athlete')
  const workout = { title: 'Sprint', description: '', steps: structuredWorkout!.steps, ftp: 250 }
  expect(WorkoutConverter.toERG(workout)).toContain('0.00\t875')
})

it.each([
  [200, 350],
  [350, 200]
])('reads %i to %i percent as one scale', (start, end) => {
  const power = { range: { start, end }, units: '%ftp', ramp: true }
  const event = createEvent([{ duration: 10, power }])
  const { structuredWorkout } = normalizeIntervalsPlannedWorkout(event as any, 'athlete')
  expect(structuredWorkout!.steps[0].power).toEqual(power)
})
