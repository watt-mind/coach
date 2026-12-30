import { describe, expect, it } from 'vitest'
import { serializeCanonicalForIntervals } from '../../../../server/utils/canonical-workout-serializer'
import { buildIntervalsImportPersistenceFields } from '../../../../server/utils/canonical-planned-workout-write'
import { normalizeIntervalsPlannedWorkout } from '../../../../server/utils/intervals'
import {
  formatStrengthWorkoutText,
  normalizeStructuredStrengthWorkout
} from '../../../../server/utils/strength-exercise-library'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'
import { normalizeStrengthBlocks } from '../../../../app/utils/strengthWorkout'

/** Publishes the steps, syncs the event back and returns the stored structure. */
function sync(steps: any[]) {
  const structure = normalizeStructuredStrengthWorkout({
    blocks: [{ type: 'circuit', title: 'Main', steps }]
  })
  const text = serializeCanonicalForIntervals({
    title: 'Gym',
    description: 'Strong legs',
    type: 'WeightTraining',
    structure: { ...structure, steps: [] }
  })
  const normalizedPlanned = normalizeIntervalsPlannedWorkout(
    {
      id: 'event-1',
      type: 'WeightTraining',
      name: 'Gym',
      start_date_local: '2026-07-10T00:00:00',
      description: `${text}\n\n[CoachWatts]`
    } as any,
    'user-1'
  )
  const stored = buildIntervalsImportPersistenceFields({
    existingRecord: {
      structuredWorkout: structure,
      modifiedLocally: false,
      structureHash: 'published'
    },
    normalizedPlanned,
    sportSettings: {},
    seenAt: new Date('2026-07-10T12:00:00Z')
  })
  expect(stored.description).toBe('Strong legs')
  return { text: formatStrengthWorkoutText(structure), stored: stored.structuredWorkout }
}

const rows = (step: any) =>
  step.setRows.map((row: any) => [row.value, row.loadValue, row.restOverride])

describe('strength workouts through Intervals.icu', () => {
  it.each([
    ['equal reps', 'reps', [['5', '80kg', '']]],
    ['rep ranges', 'reps', [['5-7', 'Heavy (RPE 8)', '']]],
    ['free text', 'reps', [['AMRAP', '', '']]],
    ['reps per side', 'reps_per_side', [['8', '20kg', '']]],
    ['seconds', 'duration', [['45', '', '']]],
    ['a range of seconds', 'duration', [['30-45', '10kg', '']]],
    ['metres', 'distance_meters', [['30', '24kg', '']]],
    ['kilometres', 'distance_km', [['1.5', '', '']]],
    ['feet', 'distance_ft', [['50', '', '']]],
    ['yards', 'distance_yd', [['25', '', '']]],
    ['miles', 'distance_miles', [['1', '', '']]],
    [
      'loads that differ',
      'reps',
      [
        ['5', '80kg', '2m'],
        ['5', '90kg', '3m'],
        ['3', '100kg, belt', '']
      ]
    ],
    [
      'reps per side that differ',
      'reps_per_side',
      [
        ['10', '', ''],
        ['8', '12kg', '']
      ]
    ],
    [
      'seconds that differ',
      'duration',
      [
        ['60', '', ''],
        ['45', '5kg', ''],
        ['30-40', '', '']
      ]
    ],
    [
      'metres that differ',
      'distance_meters',
      [
        ['20', '32kg', ''],
        ['40', '24kg', '90s']
      ]
    ],
    [
      'a set without reps',
      'reps',
      [
        ['5', '', ''],
        ['', '80kg', ''],
        ['', '', '']
      ]
    ]
  ])('keeps %s', (_name, prescriptionMode, sets) => {
    const list = sets.length === 1 ? [sets[0]!, sets[0]!, sets[0]!] : sets
    const { text, stored } = sync([
      {
        name: 'Exercise',
        prescriptionMode,
        defaultRest: '60s',
        notes: 'Rest: long\nand slow',
        setRows: list.map(([value, loadValue, restOverride]) => ({
          value,
          loadValue,
          restOverride
        }))
      }
    ])

    const step = normalizeStructuredStrengthWorkout(stored).blocks[0]!.steps[0]
    expect(step).toMatchObject({
      name: 'Exercise',
      prescriptionMode,
      defaultRest: '60s',
      notes: 'Rest: long and slow'
    })
    expect(rows(step)).toEqual(list)
    // The page reads the flat exercises with its own code.
    const shown = normalizeStrengthBlocks(stored)[0]!.steps[0]!
    expect(shown.prescriptionMode).toBe(prescriptionMode)
    expect(rows(shown)).toEqual(list)
    // The next publish writes the same sets; the block is only kept by the import of a whole sync.
    expect(formatStrengthWorkoutText(stored)).toBe(text.replace('> Circuit: Main\n', ''))
  })

  it('keeps the unit of a load that the editor stores as a bare number', () => {
    const load = (loadMode: string) => {
      const { stored } = sync([
        { name: 'Press', loadMode, setRows: [{ value: '5', loadValue: '80' }] }
      ])
      const step = normalizeStructuredStrengthWorkout(stored).blocks[0]!.steps[0]
      return [step.loadMode, step.setRows[0].loadValue]
    }
    expect(load('weight_kg')).toEqual(['weight_kg', '80 kg'])
    expect(load('weight_per_side_lb')).toEqual(['weight_per_side_lb', '80 lb/side'])
  })

  it('keeps a load without repetitions as a load', () => {
    const setRows = [
      { value: '5', loadValue: '80' },
      { value: '', loadValue: '90', restOverride: '60s' },
      { value: '', loadValue: '@RPE8' }
    ]
    const { text, stored } = sync([{ name: 'Press', setRows }])
    expect(text).toContain('Set 2: @ 90, rest 60s')
    const step = normalizeStructuredStrengthWorkout(stored).blocks[0]!.steps[0]
    expect(rows(step)).toEqual([
      ['5', '80', ''],
      ['', '90', '60s'],
      ['', '@RPE8', '']
    ])
  })

  it.each([
    ['1m', '60'],
    ['1.5m', '90'],
    ['1,5 min', '90'],
    ['2 min', '120'],
    ['1:30', '90'],
    ['1m 15s', '75']
  ])('reads a duration typed as %s as %s seconds', (value, seconds) => {
    const { stored } = sync([{ name: 'Plank', prescriptionMode: 'duration', setRows: [{ value }] }])
    const step = normalizeStructuredStrengthWorkout(stored).blocks[0]!.steps[0]
    expect([step.prescriptionMode, step.setRows[0].value]).toEqual(['duration', seconds])
  })
})

describe('texts written by athletes', () => {
  const parse = (...lines: string[]) =>
    WorkoutConverter.parseIntervalsGymDescription(['- **Lift**', ...lines].join('\n'))[0]

  it('reads sets that were published before a load alone had a marker', () => {
    const { setRows } = parse(
      '- 4 sets',
      '- Set 1: 90',
      '- Set 2: 90 kg',
      '- Set 3: Heavy',
      '- Set 4: @RPE8'
    )
    expect(setRows.map((row: any) => [row.value, row.loadValue])).toEqual([
      ['90', ''],
      ['', '90 kg'],
      ['', 'Heavy'],
      ['', '@RPE8']
    ])
  })

  it('reads what it always read', () => {
    expect(parse('- 3 sets x 5-7 reps @ Heavy (RPE 8)', '- Rest: 120s', '- Note: Slow')).toEqual({
      name: 'Lift',
      sets: 3,
      reps: '5-7',
      weight: 'Heavy (RPE 8)',
      rest: '120s',
      notes: 'Slow'
    })
    expect(parse('- 3 sets of 2 x 8 reps')).toMatchObject({ sets: 3, reps: '8' })
    expect(parse('- 4 sets x 10 reps each leg @ 20kg')).toMatchObject({
      reps: '10',
      weight: '20kg'
    })
    expect(parse('Rest: 2 min', 'Note: Easy')).toMatchObject({ rest: '2 min', notes: 'Easy' })
    expect(parse('- 3 sets', 'Any other text')).toEqual({ name: 'Lift', sets: 3 })
  })

  it('reads short forms', () => {
    expect(parse('- 1 set x 60s')).toMatchObject({ sets: 1, duration: 60 })
    expect(parse('- 3 sets x 10 @ 50kg')).toMatchObject({ reps: '10', weight: '50kg' })
    expect(parse('- 3 sets x 10 reps @ 50kg', '- Set 3: 5 reps').setRows).toMatchObject([
      { value: '10', loadValue: '50kg' },
      { value: '10', loadValue: '50kg' },
      { value: '5', loadValue: '50kg' }
    ])
    expect(parse('- Set 1: 10', '- Set 2: AMRAP').setRows).toMatchObject([
      { value: '10', loadValue: '' },
      { value: 'AMRAP', loadValue: '' }
    ])
    expect(parse('- Set 1: 10 reps @ 50kg', '- Set 2: 8 reps @ 60kg')).toMatchObject({
      sets: 2,
      reps: '10, 8',
      weight: '50kg, 60kg'
    })
  })

  it('does not build a huge list from a typed set number', () => {
    expect(parse('- 5 sets', '- Set 99999999: 5 reps')).toEqual({ name: 'Lift', sets: 5 })
  })
})
