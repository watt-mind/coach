import { describe, expect, it } from 'vitest'
import {
  applyStrengthIntensityTargets,
  buildStrengthIntensityReferences
} from '../../../../server/utils/strength-intensity'
import {
  applyMatchedLibraryDefaultsToStrengthStep,
  validateStrengthStructuredWorkout
} from '../../../../server/utils/strength-exercise-matching'
import {
  formatStrengthWorkoutText,
  normalizeStructuredStrengthWorkout
} from '../../../../server/utils/strength-exercise-library'
import {
  collectStrengthExercises,
  computeStrengthExerciseMetrics
} from '../../../../server/utils/structured-workout-persistence'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'
import { formatStructuredPlanForPrompt } from '../../../../trigger/utils/planned-workout-targets'
import {
  normalizeStrengthBlocks,
  summarizeStrengthBlocks
} from '../../../../app/utils/strengthWorkout'

const references = buildStrengthIntensityReferences([
  { exerciseName: 'Squat', reps: 5, weight: 100, weightUnit: 'kg', rpe: 8 }
])

const squat = (loadMode: string) => ({
  name: 'Squat',
  prescriptionMode: 'reps',
  loadMode,
  setRows: [{ value: '5', loadValue: '' }]
})

const block = (type: string, steps: any[], extra: Record<string, unknown> = {}) => ({
  type,
  title: type,
  steps,
  ...extra
})

const warmup = block('warmup', [], { title: 'Warm-up', durationSec: 300, notes: 'Easy cycling' })
const lifting = block('single_exercise', [squat('none')], { title: 'Lifting' })

describe('loads filled in from logged sets', () => {
  it('leaves warm-ups and weights per side blank', () => {
    const structure = {
      blocks: [
        block('warmup', [squat('none')]),
        block('single_exercise', [squat('weight_per_side_lb'), squat('weight_kg')])
      ]
    }
    applyStrengthIntensityTargets(structure, references, 'Kilograms')

    expect(structure.blocks[0]!.steps[0]!.setRows[0]!.loadValue).toBe('')
    expect(structure.blocks[1]!.steps[0]).toMatchObject({
      loadMode: 'weight_per_side_lb',
      setRows: [{ loadValue: '' }]
    })
    expect(structure.blocks[1]!.steps[1]!.setRows[0]!.loadValue).not.toBe('')
  })

  it('does not copy the saved working weight into a warm-up', () => {
    const step = { name: 'Squat', setRows: [] }
    const saved = {
      id: 'lib-1',
      loadMode: 'weight_kg',
      setRows: [{ value: '5', loadValue: '100' }]
    }

    const warm = applyMatchedLibraryDefaultsToStrengthStep(step, saved, { isWarmup: true })
    expect(warm.setRows).toMatchObject([{ value: '5', loadValue: '' }])
    const work = applyMatchedLibraryDefaultsToStrengthStep(step, saved)
    expect(work.setRows).toMatchObject([{ loadValue: '100' }])
  })
})

describe('validation of a generated strength workout', () => {
  const validate = (blocks: any[]) =>
    validateStrengthStructuredWorkout({ blocks }, normalizeStructuredStrengthWorkout({ blocks }))

  it('refuses sets that only have a rest', () => {
    const rows = [{ restOverride: '100s' }, { restOverride: '100s' }]
    const result = validate([block('single_exercise', [{ ...squat('none'), setRows: rows }])])
    expect(result).toMatchObject({ valid: false })
  })

  it('accepts a timed warm-up without amounts', () => {
    const cycle = { name: 'Bike', setRows: [{ value: '' }] }
    expect(validate([block('warmup', [cycle], { durationSec: 300 }), lifting]).valid).toBe(true)
  })
})

describe('time of blocks', () => {
  const plank = {
    name: 'Plank',
    prescriptionMode: 'duration',
    loadMode: 'none',
    setRows: [{ value: '60', restOverride: '0s' }]
  }
  const metrics = (blocks: any[]) =>
    computeStrengthExerciseMetrics(collectStrengthExercises({ blocks }))

  it('counts a timed block in the editor and when saving', () => {
    const blocks = [block('warmup', [], { durationSec: 300 }), block('single_exercise', [plank])]

    expect(metrics(blocks)).toMatchObject({ durationSec: 360, tss: 4 })
    expect(summarizeStrengthBlocks(blocks as any).durationSec).toBe(360)
  })

  it('does not count the sets twice in a block that states its length', () => {
    const blocks = [block('single_exercise', [plank], { durationSec: 90 })]
    expect(metrics(blocks).durationSec).toBe(90)
  })

  it('reads clock durations', () => {
    const rows = [{ value: '1:30' }, { value: '1:30' }]
    const blocks = [
      block('single_exercise', [
        { ...plank, defaultRest: '0s', setRows: rows.map((r) => ({ ...r })) }
      ])
    ]
    expect(metrics(blocks)).toMatchObject({ durationSec: 180, tss: 2 })
  })

  it('takes an m after the unit for a word, not for minutes', () => {
    const seconds = (value: string) =>
      metrics([block('single_exercise', [{ ...plank, setRows: [{ value }] }])]).durationSec
    expect(['30 s max', '45 sec (moderate)', '2 min', '1-2m'].map(seconds)).toEqual([
      30, 45, 120, 60
    ])
  })

  it('counts exercises without set rows once in a block that states its length', () => {
    const steps = [{ name: 'Push-up', sets: 3, reps: '10', rest: '60s' }]
    expect(metrics([block('single_exercise', steps, { durationSec: 600 })]).durationSec).toBe(600)
  })
})

describe('text of a strength workout', () => {
  it('names a timed block without exercises, which is not read back as one', () => {
    const text = formatStrengthWorkoutText(
      normalizeStructuredStrengthWorkout({ blocks: [{ ...warmup, notes: '' }, lifting] })
    )

    expect(text).toContain('> Block: Warm-up | 5 min')
    expect(text).toContain('> Block: Lifting')
    expect(
      WorkoutConverter.parseIntervalsGymDescription(text).map((exercise) => exercise.name)
    ).toEqual(['Squat'])
  })

  it('tells the adherence analysis about a warm-up without exercises', () => {
    const plan = formatStructuredPlanForPrompt({ blocks: [warmup, lifting] })
    expect(plan).toContain('Warm-up | warm-up')
    expect(plan).toContain('Note: Easy cycling')
  })

  it('reads a decimal comma in a weight in pounds', () => {
    const plan = formatStructuredPlanForPrompt({
      blocks: [
        block('single_exercise', [
          { ...squat('generic'), setRows: [{ value: '5', loadValue: '12,5 lb/side' }] }
        ])
      ]
    })
    expect(plan).toContain('12,5 lb/side (5.7 kg/side)')
  })

  it('adds no second unit to a distance that has one', () => {
    const text = formatStrengthWorkoutText({
      exercises: [
        { name: 'Carry', prescriptionMode: 'distance_meters', setRows: [{ value: '30 m' }] }
      ]
    })

    expect(text).toContain('1 sets x 30 m')
    expect(text).not.toContain('m m')
    expect(WorkoutConverter.parseIntervalsGymDescription(text)[0]).toMatchObject({
      reps: '30',
      valueUnit: 'meters'
    })
  })

  it('reads an already published "30 m m" like the new text, so a sync sees no change', () => {
    const parse = (amount: string) =>
      WorkoutConverter.parseIntervalsGymDescription(`- **Carry**\n  - 1 sets x ${amount}`)
    expect(parse('30 m m')).toEqual(parse('30 m'))
  })
})

describe('flat exercises in the editor', () => {
  it('keeps the stated prescription, load and rest', () => {
    const [group] = normalizeStrengthBlocks({
      exercises: [
        {
          name: 'Carry',
          prescriptionMode: 'distance_meters',
          loadMode: 'weight_per_side_lb',
          defaultRest: '60s',
          setRows: [{ value: '30', loadValue: '40' }]
        }
      ]
    })

    expect(group!.steps[0]).toMatchObject({
      prescriptionMode: 'distance_meters',
      loadMode: 'weight_per_side_lb',
      defaultRest: '60s',
      setRows: [{ value: '30', loadValue: '40' }]
    })
  })
})

it.each([{}, { prescriptionType: 'duration' }])(
  'counts each hold and rest in a flat strength session %j',
  (mode) => {
    const exercises = [{ name: 'Plank', sets: 4, duration: 45, rest: '30s', ...mode }]
    const blocks = normalizeStrengthBlocks({ exercises })
    expect(summarizeStrengthBlocks(blocks).durationSec).toBe(300)
    expect(computeStrengthExerciseMetrics(exercises)).toMatchObject({ durationSec: 300, tss: 3 })
  }
)
