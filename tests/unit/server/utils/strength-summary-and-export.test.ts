import { estimateStrengthExerciseDurationSec } from '../../../../shared/strength-duration'
import { describe, expect, it } from 'vitest'
import {
  applyStrengthSummaryPatch,
  flattenStrengthBlocksToExercises,
  formatStrengthWorkoutText,
  normalizeStructuredStrengthBlocks,
  normalizeStructuredStrengthWorkout
} from '../../../../server/utils/strength-exercise-library'
import { validateStrengthStructuredWorkout } from '../../../../server/utils/strength-exercise-matching'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'
import { cleanIntervalsDescription } from '../../../../server/utils/intervals'
import { replaceStrengthStep } from '../../../../app/utils/strengthExerciseLibrary'
import { normalizeStrengthBlocks } from '../../../../app/utils/strengthWorkout'

const sets = (value: string, loadValue = '', count = 3) =>
  Array.from({ length: count }, () => ({ value, loadValue }))

const squat = () =>
  normalizeStructuredStrengthWorkout({
    blocks: [
      {
        type: 'single_exercise',
        title: 'Main',
        steps: [{ id: 's1', name: 'Squat', loadMode: 'weight_kg', setRows: sets('8', '40') }]
      }
    ]
  })

const loads = (structure: any) => structure.blocks[0].steps[0].setRows.map((r: any) => r.loadValue)

describe('patching a summary of the set rows', () => {
  it.each([['exercises.0.weight'], ['blocks.0.steps.0.weight']])(
    'writes %s to every set',
    (path) => {
      const structure = squat()
      expect(
        applyStrengthSummaryPatch(structure, path.split('.'), { op: 'replace', value: '50' })
      ).toBe(true)
      expect(loads(structure)).toEqual(['50', '50', '50'])
      expect(flattenStrengthBlocksToExercises(structure.blocks)[0]!.weight).toBe('50')
    }
  )

  it('changes the number of sets and the reps', () => {
    const structure = squat()
    applyStrengthSummaryPatch(structure, ['exercises', '0', 'sets'], { op: 'replace', value: 4 })
    applyStrengthSummaryPatch(structure, ['exercises', '0', 'reps'], { op: 'replace', value: 5 })
    expect(structure.blocks[0]!.steps[0].setRows.map((r: any) => r.value)).toEqual([
      '5',
      '5',
      '5',
      '5'
    ])
  })

  it.each([
    ['exercises.0.weight', '40, 50'],
    ['exercises.0.duration', 30],
    ['exercises.0', { name: 'Press' }],
    ['exercises.0.group', 'Other']
  ])('refuses %s with the path to use instead', (path, value) => {
    const structure = squat()
    expect(() =>
      applyStrengthSummaryPatch(structure, path.split('.'), { op: 'replace', value })
    ).toThrow(/blocks\.0\.steps\.0/)
    expect(loads(structure)).toEqual(['40', '40', '40'])
  })
})

const grouped = {
  blocks: [
    {
      type: 'superset',
      title: 'Superset',
      notes: 'Alternate exercises.\nRest: only after both.',
      steps: [
        { name: 'Squat', setRows: sets('8', '40kg') },
        { name: 'Press', defaultRest: '90s', setRows: sets('8') }
      ]
    },
    { type: 'single_exercise', title: 'Finisher', steps: [{ name: 'Curl', setRows: sets('10') }] }
  ]
}

describe('superset and block notes in the exported text', () => {
  const structure = normalizeStructuredStrengthWorkout(grouped)
  const text = formatStrengthWorkoutText(structure)

  it('names the group, its note and where it ends', () => {
    expect(text.split('\n')[0]).toBe('> Superset')
    expect(text).toContain('> Alternate exercises. Rest: only after both.\n- **Squat**')
    expect(text).toContain('> Block: Finisher\n- **Curl**')
  })

  it('reads back as the same exercises as without them', () => {
    const flat = formatStrengthWorkoutText({ exercises: structure.exercises })
    expect(WorkoutConverter.parseIntervalsGymDescription(text)).toEqual(
      WorkoutConverter.parseIntervalsGymDescription(flat)
    )
  })

  it('keeps the headings out of the description', () => {
    expect(cleanIntervalsDescription(`Leg day\n\n${text}\n\n[CoachWatts]`)).toBe('Leg day')
  })

  it('leaves a workout without groups or notes as it was', () => {
    const plain = squat()
    expect(formatStrengthWorkoutText(plain)).toBe(
      formatStrengthWorkoutText({ exercises: plain.blocks[0]!.steps })
    )
  })
})

describe('decimal commas', () => {
  it('keeps the unit and side of a load, and reads it back whole', () => {
    const text = formatStrengthWorkoutText({
      blocks: [
        {
          steps: [
            {
              name: 'Press',
              loadMode: 'weight_per_side_kg',
              prescriptionMode: 'distance_km',
              setRows: [
                { value: '1,5', loadValue: '12,5' },
                { value: '2', loadValue: '15' }
              ]
            }
          ]
        }
      ]
    })
    expect(text).toContain('Set 1: 1.5 km, 12.5 kg/side')
    expect(WorkoutConverter.parseIntervalsGymDescription(text)[0].setRows[0]).toMatchObject({
      value: '1.5',
      loadValue: '12.5 kg/side'
    })
  })
})

describe('legacy repeated sets', () => {
  const legacy = {
    steps: [{ name: 'Core', reps: 3, steps: [{ name: 'Plank', durationSeconds: 60 }] }]
  }

  it.each([
    ['server', () => normalizeStructuredStrengthBlocks(undefined, undefined, legacy.steps)],
    ['page', () => normalizeStrengthBlocks(legacy)]
  ])('keeps every round on the %s', (_name, convert) => {
    expect(convert()[0]!.steps[0].setRows.map((row: any) => row.value)).toEqual(['60', '60', '60'])
  })
})

describe('replacing an exercise from the library', () => {
  it('uses the rests of the replacement', () => {
    const next = replaceStrengthStep({ id: 'a', showRestColumn: false } as any, {
      id: 'lib',
      title: 'Row',
      setRows: [
        { id: '1', index: 1, restOverride: '30s' },
        { id: '2', index: 2, restOverride: '60s' }
      ]
    })
    expect(next.showRestColumn).toBe(true)
    expect(next.setRows.map((row) => row.restOverride)).toEqual(['30s', '60s'])
  })
})

describe('rowing is not a loaded lift', () => {
  const validate = (name: string) => {
    const structure = {
      blocks: [
        { steps: [{ name, prescriptionMode: 'duration', setRows: [{ value: '300' }] }] as any[] }
      ]
    }
    return validateStrengthStructuredWorkout(structure, structure).valid
  }

  it('allows a warm-up on the rowing machine', () => {
    expect(validate('Rowing machine warmup')).toBe(true)
    expect(validate('Barbell Row')).toBe(false)
    expect(validate('Dumbbell Rows')).toBe(false)
  })
})

describe('quotes in a description', () => {
  const steps = '- **Squat**\n  - 3 sets x 5 reps'

  it("keeps the athlete's own quote and cuts only the heading of a block", () => {
    const own = '> Block: week 3 of 4\nKeep it easy'
    expect(cleanIntervalsDescription(own)).toBe(own)
    expect(cleanIntervalsDescription(`${own}\n\n> Superset: A\n> No rest\n${steps}`)).toBe(own)
  })
})

it('takes the unit of a patched load', () => {
  const weigh = (loadMode: string, value: string) => {
    const structure: any = {
      blocks: [{ steps: [{ name: 'Squat', loadMode, setRows: [{ value: '5', loadValue: '60' }] }] }]
    }
    applyStrengthSummaryPatch(structure, ['blocks', '0', 'steps', '0', 'weight'], {
      op: 'replace',
      value
    })
    return structure.blocks[0].steps[0].loadMode
  }
  expect(weigh('weight_kg', '135 lb')).toBe('weight_lb')
  expect(weigh('weight_kg', '70')).toBe('weight_kg')
  expect(weigh('weight_per_side_kg', '20 kg')).toBe('weight_per_side_kg')
})

it.each([
  ['45s', 45],
  ['2 min', 120],
  ['1,5 min', 90],
  ['1:30', 90],
  ['1 min 30 sec', 90],
  [60, 60]
])('saves a patched duration of %s in seconds', (value, duration) => {
  const structure: any = {
    blocks: [{ steps: [{ name: 'Plank', prescriptionMode: 'duration', setRows: sets('30') }] }]
  }
  const path = ['blocks', '0', 'steps', '0', 'duration']
  applyStrengthSummaryPatch(structure, path, { op: 'replace', value })
  expect(flattenStrengthBlocksToExercises(structure.blocks)[0]!.duration).toBe(duration)
})

it.each([
  ['distance_meters', '100 yards', 61],
  ['distance_meters', '100 feet', 20],
  ['distance_meters', '100 yds', 61],
  ['distance_km', '0,5', 333],
  ['distance_km', '500 m', 333],
  ['distance_meters', '150', 100],
  ['duration', '1m30s', 90],
  ['duration', '1 min 30 sec', 90]
])('estimates a %s set of %s', (prescriptionMode, value, seconds) => {
  const exercise = { prescriptionMode, setRows: [{ value, restOverride: '0s' }] }
  expect(estimateStrengthExerciseDurationSec(exercise)).toBe(seconds)
})

it('exports the time of a warm-up whose exercise has no amount', () => {
  const text = (value: string) =>
    formatStrengthWorkoutText({
      blocks: [
        {
          type: 'warmup',
          title: 'Warm Up',
          durationSec: 300,
          steps: [{ name: 'Bike', prescriptionMode: 'duration', setRows: [{ value }] }]
        }
      ]
    })

  expect(text('')).toContain('> Block: Warm Up | 5 min')
  expect(text('120')).not.toContain('5 min')
})
