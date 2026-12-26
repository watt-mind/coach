import { describe, expect, it } from 'vitest'
import {
  flattenStrengthBlocksToExercises,
  formatStrengthWorkoutText,
  normalizeStrengthExerciseLibraryItem,
  normalizeStructuredStrengthExercise,
  normalizeStructuredStrengthBlocks,
  normalizeStructuredStrengthExercises,
  normalizeStructuredStrengthWorkout,
  normalizeYouTubeUrl
} from './strength-exercise-library'

describe('strength exercise library utils', () => {
  it('normalizes supported YouTube URLs', () => {
    expect(normalizeYouTubeUrl('https://youtu.be/abc123XYZ98')).toBe(
      'https://www.youtube.com/watch?v=abc123XYZ98'
    )
    expect(normalizeYouTubeUrl('https://www.youtube.com/watch?v=abc123XYZ98&t=30')).toBe(
      'https://www.youtube.com/watch?v=abc123XYZ98'
    )
  })

  it('rejects unsupported video providers', () => {
    expect(() =>
      normalizeStrengthExerciseLibraryItem({
        title: 'Back Squat',
        videoUrl: 'https://vimeo.com/12345'
      })
    ).toThrow('Only valid YouTube URLs are supported for exercise videos')
  })

  it('normalizes structured strength exercises with references and video URLs', () => {
    const exercise = normalizeStructuredStrengthExercise({
      name: 'Romanian Deadlift',
      group: 'Main Lifts',
      libraryExerciseId: 'lib-1',
      videoUrl: 'https://www.youtube.com/watch?v=abc123XYZ98',
      sets: 4,
      reps: '8',
      rpe: 7.5
    })

    expect(exercise).toMatchObject({
      name: 'Romanian Deadlift',
      group: 'Main Lifts',
      libraryExerciseId: 'lib-1',
      videoUrl: 'https://www.youtube.com/watch?v=abc123XYZ98',
      sets: 4,
      reps: '8',
      rpe: 7.5,
      prescriptionMode: 'reps',
      loadMode: 'none'
    })
    expect(exercise.setRows).toHaveLength(4)
  })

  it('normalizes arrays of structured strength exercises', () => {
    const exercises = normalizeStructuredStrengthExercises([
      {
        name: 'Goblet Squat',
        videoUrl: 'https://youtu.be/abc123XYZ98'
      }
    ])

    expect(exercises).toHaveLength(1)
    expect(exercises[0]).toMatchObject({
      name: 'Goblet Squat',
      videoUrl: 'https://www.youtube.com/watch?v=abc123XYZ98',
      sets: 1,
      prescriptionMode: 'reps',
      loadMode: 'none'
    })
    expect(exercises[0]?.setRows).toHaveLength(1)
  })

  it('preserves target muscle groups on saved and structured strength exercises', () => {
    const normalizedLibraryItem = normalizeStrengthExerciseLibraryItem({
      title: 'Romanian Deadlift',
      targetMuscleGroups: ['hamstrings', 'glutes', 'hamstrings']
    })

    expect(normalizedLibraryItem.targetMuscleGroups).toEqual(['hamstrings', 'glutes'])

    const structured = normalizeStructuredStrengthExercise({
      name: 'Romanian Deadlift',
      targetMuscleGroups: ['hamstrings', 'glutes']
    })

    expect(structured.targetMuscleGroups).toEqual(['hamstrings', 'glutes'])
  })

  it('normalizes aliases and removes duplicates of the title', () => {
    const normalizedLibraryItem = normalizeStrengthExerciseLibraryItem({
      title: 'Romanian Deadlift',
      aliases: ['RDL', 'Romanian Deadlift', 'BB RDL', 'RDL']
    })

    expect(normalizedLibraryItem.aliases).toEqual(['RDL', 'BB RDL'])
  })

  it('normalizes legacy grouped exercises into blocks and back again', () => {
    const blocks = normalizeStructuredStrengthBlocks(undefined, [
      {
        name: 'Foam Roll',
        group: 'Warm Up',
        duration: 60
      },
      {
        name: 'Back Squat',
        group: 'Main Lifts',
        sets: 3,
        reps: '5'
      }
    ])

    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatchObject({
      type: 'warmup',
      title: 'Warm Up'
    })
    expect(blocks[0].steps[0]).toMatchObject({
      name: 'Foam Roll',
      prescriptionMode: 'duration'
    })
    expect(blocks[0].steps[0].setRows).toHaveLength(1)
    expect(blocks[0].steps[0].setRows[0]?.value).toBe('60')

    expect(flattenStrengthBlocksToExercises(blocks)).toEqual([
      {
        id: blocks[0].steps[0].id,
        group: 'Warm Up',
        name: 'Foam Roll',
        prescriptionType: 'duration',
        sets: 1,
        duration: 60
      },
      {
        id: blocks[1].steps[0].id,
        group: 'Main Lifts',
        name: 'Back Squat',
        prescriptionType: 'reps',
        sets: 3,
        reps: '5'
      }
    ])
  })

  it('normalizes structured strength workouts into blocks and exercises', () => {
    const structuredWorkout = normalizeStructuredStrengthWorkout({
      blocks: [
        {
          type: 'superset',
          title: 'Superset',
          steps: [
            {
              name: 'Plank',
              prescriptionMode: 'duration',
              setRows: [{ value: '45' }]
            }
          ]
        }
      ]
    })

    expect(structuredWorkout.blocks).toHaveLength(1)
    expect(structuredWorkout.exercises).toEqual([
      {
        id: structuredWorkout.blocks[0].steps[0].id,
        group: 'Superset',
        name: 'Plank',
        prescriptionType: 'duration',
        sets: 1,
        duration: 45
      }
    ])
  })

  it('converts legacy interval-style strength steps into visible strength blocks', () => {
    const structuredWorkout = normalizeStructuredStrengthWorkout({
      steps: [
        {
          type: 'Warmup',
          name: 'Dynamic Leg Warmup',
          intent: 'warmup',
          rpe: 3,
          durationSeconds: 600
        },
        {
          type: 'Active',
          name: 'Barbell Back Squats',
          intent: 'easy',
          rpe: 7,
          durationSeconds: 900
        }
      ]
    })

    expect(structuredWorkout.blocks).toHaveLength(2)
    expect(structuredWorkout.blocks[0]).toMatchObject({
      type: 'warmup',
      title: 'Dynamic Leg Warmup'
    })
    expect(structuredWorkout.blocks[0].steps[0]).toMatchObject({
      name: 'Dynamic Leg Warmup',
      prescriptionMode: 'duration'
    })
    expect(structuredWorkout.blocks[0].steps[0]?.setRows?.[0]?.value).toBe('600')
    expect(structuredWorkout.blocks[1].steps[0]?.setRows?.[0]?.value).toBe('900')
    expect(structuredWorkout.exercises).toHaveLength(2)
    expect(structuredWorkout.exercises[0]).toMatchObject({
      group: 'Dynamic Leg Warmup',
      name: 'Dynamic Leg Warmup',
      duration: 600
    })
  })
})

describe('exercise-only strength routines', () => {
  const convert = (exercise: Record<string, unknown>) =>
    normalizeStructuredStrengthBlocks(undefined, [{ name: 'Back Squat', ...exercise }])[0]!.steps[0]

  it('keeps every set row and the sent load mode without a set count', () => {
    const step = convert({
      loadMode: 'weight_lb',
      setRows: [
        { value: '5', loadValue: '135' },
        { value: '5', loadValue: '155' },
        { value: '3', loadValue: '175' }
      ]
    })

    expect(step.loadMode).toBe('weight_lb')
    expect(step.setRows.map((row: any) => [row.value, row.loadValue])).toEqual([
      ['5', '135'],
      ['5', '155'],
      ['3', '175']
    ])
  })

  it('still expands a summary-only exercise and infers its load mode', () => {
    const step = convert({ sets: 3, reps: '8', weight: '60 kg' })

    expect(step.loadMode).toBe('weight_kg')
    expect(step.setRows).toHaveLength(3)
    expect(step.setRows[2]).toMatchObject({ value: '8', loadValue: '60 kg' })
  })
})

describe('formatStrengthWorkoutText', () => {
  const block = (steps: any[]) =>
    normalizeStructuredStrengthWorkout({ blocks: [{ type: 'circuit', title: 'Main', steps }] })

  it('writes timed and distance exercises with their unit', () => {
    const text = formatStrengthWorkoutText(
      block([
        {
          name: 'Plank',
          prescriptionMode: 'duration',
          setRows: [{ value: '45' }, { value: '45' }]
        },
        { name: 'Carry', prescriptionMode: 'distance_meters', setRows: [{ value: '30' }] },
        {
          name: 'Lunge',
          prescriptionMode: 'reps_per_side',
          defaultRest: '60s',
          notes: 'Slow',
          setRows: [{ value: '8', loadValue: '20kg' }]
        }
      ])
    )

    expect(text).toBe(
      [
        '> Circuit: Main\n- **Plank**\n  - 2 sets x 45 s',
        '- **Carry**\n  - 1 sets x 30 m',
        '- **Lunge**\n  - 1 sets x 8/side reps @ 20kg\n  - Rest: 60s\n  - Note: Slow'
      ].join('\n\n')
    )
  })

  it('lists sets that differ one by one', () => {
    const setRows = [
      { value: '5', loadValue: '80kg' },
      { value: '5', loadValue: '90kg' },
      { value: '3', loadValue: '100kg' }
    ]
    expect(formatStrengthWorkoutText(block([{ name: 'Squat', setRows }]))).toBe(
      '> Circuit: Main\n- **Squat**\n  - 3 sets\n  - Set 1: 5 reps, 80kg\n  - Set 2: 5 reps, 90kg\n  - Set 3: 3 reps, 100kg'
    )
  })

  it('reads workouts that only have the flat exercises', () => {
    const exercises = [
      { name: 'Squat', sets: 3, reps: '5', weight: '80kg', rest: '2m' },
      { name: 'Plank', sets: 2, duration: 45, prescriptionType: 'duration' },
      { name: 'Row', sets: 1, reps: '500', value: '500', prescriptionType: 'distance_meters' }
    ]
    expect(formatStrengthWorkoutText({ exercises })).toBe(
      [
        '- **Squat**\n  - 3 sets x 5 reps @ 80kg\n  - Rest: 2m',
        '- **Plank**\n  - 2 sets x 45 s',
        '- **Row**\n  - 1 sets x 500 m'
      ].join('\n\n')
    )
  })

  it('is what Intervals.icu gets', async () => {
    const { serializeCanonicalForIntervals } = await import('./canonical-workout-serializer')
    const structure = block([
      { name: 'Plank', prescriptionMode: 'duration', setRows: [{ value: '45' }] }
    ])
    expect(
      serializeCanonicalForIntervals({
        title: 'Core',
        description: 'Short core session',
        type: 'WeightTraining',
        structure: { ...structure, steps: [] }
      })
    ).toBe('Short core session\n\n> Circuit: Main\n- **Plank**\n  - 1 sets x 45 s')
  })
})
