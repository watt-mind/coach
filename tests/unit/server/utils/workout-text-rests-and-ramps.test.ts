import { describe, expect, it } from 'vitest'

import { rescaleSteps } from '../../../../app/utils/workout-step-draft'
import { buildCanonicalPlannedWorkoutWriteData } from '../../../../server/utils/canonical-planned-workout-write'
import { serializeCanonicalForIntervals } from '../../../../server/utils/canonical-workout-serializer'
import { normalizeIntervalsPlannedWorkout } from '../../../../server/utils/intervals'
import {
  computeStructuredWorkoutMetrics,
  normalizeStructuredWorkoutForPersistence
} from '../../../../server/utils/structured-workout-persistence'
import { findEditedSessionLoad } from '../../../../server/utils/template-load'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import { scaleStructureToDuration } from '../../../../shared/planned-step-scaling'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'
import { resolveWorkoutTargeting } from '../../../../trigger/utils/workout-targeting'

const sport = { ftp: 250, lthr: 170, maxHr: 190, thresholdPace: 4 }
const swimmer = { ...sport, thresholdPace: 1 }

const parse = (type: string, text: string): any[] =>
  WorkoutParser.parseIntervalsICU(text, { workoutType: type })
const unread = (type: string, text: string) =>
  WorkoutParser.findUnreadIntervalLines(text, { workoutType: type })

/** What the structure route does with the text of the editor. */
function save(type: string, text: string, refs: any = sport, previous: unknown = null) {
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(refs)
  const structure = adaptStructuredWorkout(
    normalizeStructuredWorkoutForPersistence(
      { steps: parse(type, text) },
      { refs, workoutType: type, targetPolicy, targetFormatPolicy, manualEdit: { previous } }
    ),
    {
      source: 'MANUAL_EDIT',
      forceReadapt: true,
      zoneProfileSnapshot: createZoneProfileSnapshot(refs)
    }
  )!
  const metrics = computeStructuredWorkoutMetrics(structure, {
    refs,
    workoutType: type,
    fallbackOrder: targetPolicy.fallbackOrder as any
  })
  return { structure, metrics }
}

const write = (type: string, structure: unknown, exactTargets: boolean, refs: any = sport) =>
  serializeCanonicalForIntervals({
    title: 'x',
    description: '',
    type,
    structure,
    workout: { type } as any,
    liveSportSettings: refs,
    exactTargets
  })

describe('a rest on the line of its work', () => {
  it('has a distance and a pace of its own in a run', () => {
    const text = '- 4x 400m 4:00/km recovery 200m at 6:00/km'
    const { structure, metrics } = save('Run', text)
    expect(unread('Run', text)).toEqual([])
    expect(metrics).toMatchObject({ durationSec: 672, distanceMeters: 2400 })
    const again = save('Run', write('Run', structure, true), sport, structure)
    expect(again.metrics).toEqual(metrics)
  })

  it.each([
    ['- 4x 4m 110% recovery 3m 55%'],
    ['- 4x 4m 110% with 3m recovery at 55%'],
    ['- 4x 4m 110% (rest 3:00 55%)']
  ])('has a target of its own in a ride: %s', (text) => {
    expect(unread('Ride', text)).toEqual([])
    const [set] = parse('Ride', text)
    expect(set.reps).toBe(4)
    expect(set.steps).toMatchObject([
      { type: 'Active', durationSeconds: 240, power: { value: 1.1 }, name: undefined },
      { type: 'Rest', durationSeconds: 180, power: { value: 0.55 } }
    ])
  })

  it('is a step of its own without a repeat', () => {
    expect(save('Run', '- 400m 5:00/km rest 1m').metrics).toMatchObject({
      durationSec: 180,
      distanceMeters: 400
    })
    expect(parse('Ride', '- 20m 110% recovery 5m 55%')).toMatchObject([
      { durationSeconds: 1200, power: { value: 1.1 } },
      { type: 'Rest', durationSeconds: 300, power: { value: 0.55 } }
    ])
  })

  it.each([
    ['Swim', '- 8x 100m 1:40/100m rest 50m 2:30/100m', { distance: 50, pace: { value: 0.6667 } }],
    ['Rowing', '- 8x 500m 2:00/500m rest 250m', { distance: 250 }],
    ['Run', '- 5x 3m Z4 HR recovery 2m Z1 HR', { durationSeconds: 120, heartRate: { value: 1 } }]
  ])('is read for %s: %s', (type, text, rest) => {
    expect(unread(type, text)).toEqual([])
    expect(parse(type, text)[0].steps[1]).toMatchObject({ type: 'Rest', ...rest })
  })

  it.each([
    ['Run', '- 400m 5:00/km rest 2 min'],
    ['Run', '- 10x 1km 4:00/km rest 30m'],
    ['Ride', '- 4x 4m 110% recovery 3m 200m 55%'],
    ['Ride', '- 10m 110% rest 2m 5m 50%']
  ])('is refused where its length is not clear, %s: %s', (type, text) => {
    expect(unread(type, text)).toEqual([1])
  })

  it.each([
    ['Ride', 'Recovery 5m 55%', { name: 'Recovery', durationSeconds: 300 }],
    ['Ride', 'rest day spin 45m 60%', { name: 'day spin', durationSeconds: 2700 }],
    ['Ride', '1h 30m recovery ride 60%', { name: 'recovery ride', durationSeconds: 5400 }],
    ['Ride', '45m recovery 60%', { name: 'recovery', durationSeconds: 2700 }],
    ['Run', '45m recovery 5:30-6:00/km', { name: 'recovery', durationSeconds: 2700 }],
    ['Run', '45m recovery 5:30 min/km', { name: 'recovery', durationSeconds: 2700 }]
  ])('leaves the words of a name alone, %s: %s', (type, text, step) => {
    expect(unread(type, `- ${text}`)).toEqual([])
    expect(parse(type, `- ${text}`)).toEqual([expect.objectContaining(step)])
  })

  it('gives a target behind the rest to work that has none', () => {
    expect(parse('Run', '- 10x 400m rest 90s 4:00/km')[0].steps).toMatchObject([
      { distance: 400, pace: { value: 4.1667 } },
      { type: 'Rest', durationSeconds: 90 }
    ])
  })

  it.each([
    ['Ride', '- 4x 1h recovery ride 55%', { name: 'recovery ride', durationSeconds: 3600 }],
    ['Run', '- 3x 5km recovery run 6:00/km', { name: 'recovery run', distance: 5000 }],
    ['Run', '- 6x 200m recovery jog', { name: 'recovery jog', distance: 200 }]
  ])('is not made of the name of a repeated recovery, %s: %s', (type, text, step) => {
    expect(unread(type, text)).toEqual([])
    expect(parse(type, text)[0].steps).toEqual([expect.objectContaining(step)])
  })

  it.each([
    ['Ride', '4x 400 rest 90s', { durationSeconds: 1200 }],
    ['Run', '4x 400 rest 1:30', { durationSeconds: 1200 }],
    ['Swim', 'Main set rest 1:00', { distance: 50 }],
    ['Swim', 'Main set 0:45 recovery', { distance: 50 }]
  ])('is not made of a name behind the length, %s: %s', (type, name, length) => {
    const refs = type === 'Swim' ? swimmer : sport
    const text = write(type, { steps: [{ type: 'Active', name, ...length }] }, true, refs)
    expect(unread(type, text)).toEqual([])
    const steps = parse(type, text)
    expect(steps).toEqual([expect.objectContaining(length)])
    expect(steps[0].name).toBe(name.replace('90s', '90 sec'))
    expect(write(type, { steps }, true, refs)).toBe(text)
  })

  it('is not made of a stored name', () => {
    const step = {
      type: 'Active',
      name: '400m rest 1:00',
      distance: 400,
      pace: { value: 4, units: 'm/s' }
    }
    const text = write('Run', { steps: [step] }, true)
    expect(unread('Run', text)).toEqual([])
    expect(parse('Run', text)).toHaveLength(1)
  })
})

describe('the send-off of a swim', () => {
  it('stays in the text of the editor, and is written out as a rest for Intervals.icu', () => {
    const { structure, metrics } = save('Swim', '- 4x 100m 1:40/100m on 2:00', swimmer)
    expect(metrics.durationSec).toBe(480)
    const text = write('Swim', structure, true, swimmer)
    expect(text).toContain('1:40/100m Pace on 2:00')
    expect(write('Swim', structure, false, swimmer)).toContain('- Rest 20s')

    const faster = save('Swim', text.replace('1:40', '1:30'), swimmer, structure)
    expect(faster.metrics.durationSec).toBe(480)
    expect(write('Swim', faster.structure, false, swimmer)).toContain('- Rest 30s')
  })

  it.each([
    [{ sendoffSeconds: 120, stroke: 'Kick', equipment: ['Fins'], name: 'Easy on 1:00' }],
    [{ sendoffSeconds: 120, name: 'Free rest 0:20' }]
  ])('comes back from the text: %j', (fields) => {
    const swim = { type: 'Active', distance: 100, pace: { value: 1, units: 'm/s' }, ...fields }
    const time = (steps: any[]) =>
      computeStructuredWorkoutMetrics(
        { steps },
        { refs: swimmer, workoutType: 'Swim', fallbackOrder: ['pace'] }
      ).durationSec
    const steps = parse(
      'Swim',
      write('Swim', { steps: [{ reps: 4, steps: [swim] }] }, true, swimmer)
    )
    expect(steps[0].steps[0]).toMatchObject({ name: swim.name, distance: 100 })
    expect(time(steps)).toBe(480)
  })

  it('is read in front of a rest too', () => {
    expect(parse('Swim', '- 100m 1:40/100m on 2:00 rest 10s')).toMatchObject([
      { distance: 100, sendoffSeconds: 120 },
      { type: 'Rest', durationSeconds: 10 }
    ])
  })

  it('takes the time of a swim from the pace of its set', () => {
    const structure = {
      steps: [
        {
          reps: 4,
          pace: { value: 1, units: 'm/s' },
          steps: [{ type: 'Active', distance: 100, sendoffSeconds: 120 }]
        }
      ]
    }
    expect(write('Swim', structure, false, swimmer)).toContain('- Rest 20s')
  })
})

describe('ramps', () => {
  it.each([
    ['Run', '- 10m ramp 3-4 m/s', 'ramp 5:33-4:10/km Pace'],
    ['Run', '- 10m ramp 4:30-5:30/km', 'ramp 4:30-5:30/km Pace'],
    ['Run', '- 20m ramp 60-90% Pace', 'ramp 60-90% Pace'],
    ['Ride', '- 10m ramp 70-90% LTHR', 'ramp 70-90% LTHR'],
    ['Swim', '- 400m ramp 2:00-1:40/100m', 'ramp 2:00-1:40/100m Pace']
  ])('stay ramps in both texts, %s: %s', (type, text, target) => {
    const refs = type === 'Swim' ? swimmer : sport
    const { structure } = save(type, text, refs)
    const written = write(type, structure, true, refs)
    expect(written).toContain(target)
    expect(write(type, structure, false, refs)).toContain(target)
    const again = save(type, written, refs, structure).structure
    expect(write(type, again, true, refs)).toBe(written)
  })

  it('writes one in bpm as a share of the threshold for Intervals.icu', () => {
    const { structure } = save('Ride', '- 10m ramp 119-153bpm')
    expect(write('Ride', structure, true)).toContain('ramp 119-153bpm')
    expect(write('Ride', structure, false)).toContain('ramp 70-90% LTHR')
  })

  it('leaves a steady range steady, also in a warm-up', () => {
    const { structure } = save('Run', 'Warmup\n- 10m 4:30-5:30/km')
    expect(write('Run', structure, true)).not.toContain('ramp')
    expect(write('Run', structure, false)).not.toContain('ramp')
  })

  it('come back from Intervals.icu as ramps', () => {
    const { structuredWorkout } = normalizeIntervalsPlannedWorkout(
      {
        id: 1,
        start_date_local: '2030-01-01T08:00:00',
        name: 'x',
        type: 'Run',
        workout_doc: {
          steps: [
            { duration: 600, hr: { start: 70, end: 90, units: '%lthr' }, ramp: true },
            { duration: 600, pace: { start: 60, end: 90, units: '%pace' }, ramp: true }
          ]
        }
      } as any,
      'user',
      createZoneProfileSnapshot(sport)
    )
    const text = write('Run', structuredWorkout, false)
    expect(text).toContain('ramp 70-90%')
    expect(text).toContain('ramp 60-90% Pace')
  })
})

describe('figures', () => {
  const context = {
    refs: sport,
    workoutType: 'Ride',
    fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'] as any
  }

  it('rate a step by the target of its set, but not a rest', () => {
    const set = (child: object, rest = {}) => ({
      steps: [
        {
          reps: 4,
          power: { value: 1.1, units: '%' },
          steps: [
            { type: 'Active', durationSeconds: 300, ...child },
            { type: 'Rest', durationSeconds: 60, ...rest }
          ]
        }
      ]
    })
    const easy = { power: { value: 0.5, units: '%' } }
    const inherited = computeStructuredWorkoutMetrics(set({}, easy), context)
    expect(inherited).toMatchObject({ tss: 42, workIntensity: 1.02 })
    const own = { power: { value: 1.1, units: '%' } }
    expect(computeStructuredWorkoutMetrics(set({}), context)).toEqual(
      computeStructuredWorkoutMetrics(
        { steps: [{ ...set(own).steps[0], power: undefined }] },
        context
      )
    )
  })

  it('takes a load that an earlier release calculated for no entered one', () => {
    const repeats = {
      reps: 4,
      power: { value: 1.1, units: '%' },
      steps: [
        { type: 'Active', durationSeconds: 300 },
        { type: 'Rest', durationSeconds: 60, power: { value: 0.5, units: '%' } }
      ]
    }
    const edited = (session: any) => findEditedSessionLoad(session, {}, context, 'keep')
    expect(
      edited({ tss: 20, workIntensity: 0.71, structuredWorkout: { steps: [repeats] } })
    ).toBeNull()

    // 0.73 is the intensity of the rounded load of ten minutes at 75%.
    const short = { steps: [{ durationSeconds: 600, power: { value: 0.75, units: '%' } }] }
    expect(edited({ tss: 25, workIntensity: 0.73, structuredWorkout: short })).toBe(25)
  })

  it('has an intensity where the load rounds to nothing', () => {
    const { data } = buildCanonicalPlannedWorkoutWriteData({
      ...context,
      source: 'MANUAL_EDIT',
      structure: save('Ride', '- 2m 35%').structure
    })
    expect(data).toMatchObject({ tss: null, workIntensity: 0.35 })
  })

  it('clears the intensity when the new steps have none', () => {
    const { data } = buildCanonicalPlannedWorkoutWriteData({
      ...context,
      source: 'MANUAL_EDIT',
      structure: { steps: [] }
    })
    expect(data.workIntensity).toBeNull()
  })
})

describe('scaling a swim', () => {
  const swim = (distance: number) => ({
    steps: [{ reps: 12, steps: [{ type: 'Active', distance, pace: { value: 1, units: 'm/s' } }] }]
  })
  const scaled = (distance: number, factor: number, type = 'Swim') =>
    scaleStructureToDuration(swim(distance), 300, 300 * factor, type)!.steps[0].steps[0].distance

  it.each([
    [22.86, 2, 45.72],
    [91.44, 1.3, 114.3],
    [75, 1.3, 100],
    [100, 1.3, 150],
    [25, 0.4, 25]
  ])('keeps whole lengths of the pool: %d m times %d', (distance, factor, expected) => {
    expect(scaled(distance, factor)).toBe(expected)
    const [set] = rescaleSteps(swim(distance).steps, 1, factor, 'Swim')
    expect(set!.steps[0].distance).toBe(expected)
  })

  it('scales other distances as before', () => {
    expect(scaled(91, 1.1)).toBe(100)
    expect(scaled(400, 1.1, 'Run')).toBe(440)
  })

  it('comes back to the same steps in the editor', () => {
    const { steps } = swim(22.86)
    const longer = rescaleSteps(steps, 1, 1.35, 'Swim')
    const back = rescaleSteps(rescaleSteps(longer, 1.35, 2.2, 'Swim'), 2.2, 1, 'Swim')
    expect(back[0]!.steps[0].distance).toBe(22.86)
  })

  it('does not take a distance without a time for no time at all', () => {
    const run = {
      steps: [
        { type: 'Warmup', durationSeconds: 600 },
        { type: 'Active', distance: 1000, primaryTarget: 'pace', pace: { value: 5, units: 'm/s' } }
      ]
    }
    expect(scaleStructureToDuration(run, 800, 1600, 'Run')!.steps).toMatchObject([
      { durationSeconds: 1200 },
      { distance: 2000 }
    ])
  })
})
