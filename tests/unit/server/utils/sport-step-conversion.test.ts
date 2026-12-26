import { describe, expect, it } from 'vitest'
import {
  buildIntervalsImportPersistenceFields,
  buildTemplateStructureWriteData
} from '../../../../server/utils/canonical-planned-workout-write'
import { serializeCanonicalForProvider } from '../../../../server/utils/canonical-workout-serializer'
import { normalizeIntervalsPlannedWorkout } from '../../../../server/utils/intervals'
import {
  computeStructuredWorkoutMetrics,
  normalizeStructuredWorkoutForPersistence
} from '../../../../server/utils/structured-workout-persistence'
import { compileWorkoutPlanDraftToStructure } from '../../../../server/utils/structured-workout-draft'
import { WorkoutParser } from '../../../../server/utils/workout-parser'
import { resolveWorkoutTargeting } from '../../../../trigger/utils/workout-targeting'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'
import {
  formatStepTargetLabel,
  resolveStepChartIntensity
} from '../../../../shared/workout-render-model'

const runner = {
  lthr: 160,
  thresholdPace: 3.5,
  hrZones: [
    { min: 100, max: 129 },
    { min: 130, max: 142 },
    { min: 143, max: 152 }
  ],
  paceZones: [
    { min: 1.8, max: 2.5 },
    { min: 2.5, max: 3 },
    { min: 3, max: 3.5 }
  ]
}

function importEvent(type: string, steps: any[], sportSettings: any, existingRecord: any = null) {
  const event = {
    id: 1,
    start_date_local: '2026-07-10T00:00:00',
    name: 'A',
    type,
    workout_doc: { steps }
  }
  const normalizedPlanned = normalizeIntervalsPlannedWorkout(
    event as any,
    'user-1',
    createZoneProfileSnapshot(sportSettings)
  )
  return buildIntervalsImportPersistenceFields({
    existingRecord,
    normalizedPlanned,
    sportSettings,
    seenAt: new Date('2026-07-10T12:00:00Z')
  }) as any
}

const send = (destination: any, type: string, structure: unknown, settings: any, extra = {}) =>
  serializeCanonicalForProvider({
    destination,
    type,
    title: 'Session',
    description: '',
    structure,
    zoneProfileSnapshot: createZoneProfileSnapshot(settings),
    liveSportSettings: settings,
    ...extra
  }) as any

describe('imported steps', () => {
  const swim = () => [{ type: 'Active', distance: 1000, pace: { value: 1, units: 'm/s' } }]

  it.each([null, { type: 'Swim', structuredWorkout: null }])(
    'times a swim planned by distance at its own pace (existing: %j)',
    (existing) => {
      const saved = importEvent('Swim', swim(), { thresholdPace: 1 }, existing)
      expect(saved).toMatchObject({ durationSec: 1000, tss: 28 })
    }
  )

  it('does so in templates too', () => {
    const { data } = buildTemplateStructureWriteData({
      structure: { steps: swim() },
      sportSettings: { thresholdPace: 1 },
      workoutType: 'Swim'
    })
    expect(data).toMatchObject({ durationSec: 1000, tss: 28 })
  })

  it('rates a heart rate zone by the limits of the athlete', () => {
    const step = (heartRate: any) => [{ type: 'Active', duration: 3600, heartRate }]
    expect(importEvent('Run', step({ value: 2, units: 'hr_zone' }), runner).tss).toBe(72)
    // 130-152 bpm, whose middle is 141.
    expect(importEvent('Run', step({ start: 2, end: 3, units: 'hr_zone' }), runner).tss).toBe(78)
  })

  it.each([
    [{ value: 3.5, units: 'm/s' }, 'Work', 'Active'],
    [{ value: 5, units: 'mins/km' }, 'Work', 'Active'],
    [{ value: 95, units: '%pace' }, 'Work', 'Active'],
    [{ start: 2, end: 3, units: 'pace_zone' }, 'Work', 'Active'],
    [{ value: 1.4, units: 'm/s' }, 'Walk', 'Rest'],
    [{ value: 50, units: 'Pace' }, 'Easy', 'Rest'],
    [{ value: 2.4, units: 'm/s' }, 'Recovery jog', 'Rest']
  ])('reads a step with the pace %j named %s as %s', (pace, text, type) => {
    const step = () => ({ duration: 180, text, pace: { ...pace } })
    const steps = [step(), { reps: 2, steps: [step()] }]
    const { structuredWorkout } = importEvent('Run', steps, runner)
    expect(structuredWorkout.steps[0].type).toBe(type)
    expect(structuredWorkout.steps[1].steps[0].type).toBe(type)
  })

  it('takes a pace as work without a threshold to compare it with', () => {
    const steps = [{ duration: 180, pace: { value: 1, units: 'm/s' } }]
    expect(importEvent('Swim', steps, {}).structuredWorkout.steps[0].type).toBe('Active')
  })
})

describe('a pace across two zones', () => {
  const snapshot = createZoneProfileSnapshot(runner)
  const adapt = (start: number, end: number) =>
    adaptStructuredWorkout(
      {
        steps: [
          {
            type: 'Active',
            durationSeconds: 1200,
            pace: { range: { start, end }, units: 'pace_zone' }
          }
        ]
      },
      { zoneProfileSnapshot: snapshot }
    )!

  it('keeps both, in either order, and a single zone as a zone', () => {
    expect(adapt(2, 3).steps[0].pace.rangeMps).toEqual({ min: 2.5, max: 3.5 })
    expect(adapt(3, 2).steps[0].pace.rangeMps).toEqual({ min: 2.5, max: 3.5 })
    expect(adapt(2, 2).steps[0].pace).toMatchObject({
      kind: 'zone',
      zone: 2,
      rangeMps: { min: 2.5, max: 3 }
    })
  })

  it('reaches Garmin, FIT and Intervals.icu, and comes back from the text', () => {
    const [garmin] = send('garmin', 'Run', adapt(2, 3), runner).segments[0].steps
    expect(garmin).toMatchObject({ targetType: 'PACE', targetValueLow: 2.5, targetValueHigh: 3.5 })

    const bytes = Uint8Array.from(send('fit', 'Run', adapt(2, 3), runner) as Uint8Array)
    const fit = new DataView(bytes.buffer)
    const pairs = Array.from({ length: fit.byteLength - 7 }, (_, i) => [
      fit.getUint32(i, true),
      fit.getUint32(i + 4, true)
    ])
    expect(pairs).toContainEqual([2500, 3500])

    const text = send('intervals', 'Run', adapt(2, 3), runner)
    expect(text).toContain('Z2-3 Pace')
    const again = adaptStructuredWorkout(
      { steps: WorkoutParser.parseIntervalsICU(text, { workoutType: 'Run' }) },
      { zoneProfileSnapshot: snapshot }
    )!
    expect(again.steps[0].pace.rangeMps).toEqual({ min: 2.5, max: 3.5 })
  })

  it('stays as it is when the editor saves it unchanged', () => {
    const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(runner)
    const before = adapt(2, 3)
    const saved = normalizeStructuredWorkoutForPersistence(before, {
      refs: { ftp: 0, maxHr: 0, powerZones: [], ...runner },
      targetPolicy,
      targetFormatPolicy,
      workoutType: 'Run',
      manualEdit: { previous: before }
    })
    expect(saved.steps[0].pace).toEqual(before.steps[0].pace)
  })
})

it('draws heart rate and power targets across zones', () => {
  const snapshot = createZoneProfileSnapshot({
    ...runner,
    powerZones: [
      { min: 0, max: 100 },
      { min: 100, max: 200 },
      { min: 200, max: 300 }
    ]
  })
  const step = {
    heartRate: { range: { start: 2, end: 3 }, units: 'hr_zone' },
    power: { range: { start: 2, end: 3 }, units: 'power_zone' }
  }
  const refs = { ftp: 200, lthr: 160, maxHr: 0, thresholdPace: 0 }
  expect(resolveStepChartIntensity(step, 'hr', refs, snapshot)).toBeCloseTo(141 / 160)
  expect(resolveStepChartIntensity(step, 'power', refs, snapshot)).toBe(1)
  expect(formatStepTargetLabel(step, 'hr', snapshot)).toBe('Z2-3')
})

describe('swims', () => {
  const swimmer = { thresholdPace: 1 }
  const metrics = (structure: any, thresholdPace = 1) =>
    computeStructuredWorkoutMetrics(structure, {
      refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace },
      fallbackOrder: ['power', 'heartRate', 'pace', 'rpe'],
      workoutType: 'Swim'
    })
  const part = (extra: any) => ({ type: 'Active' as const, name: 'Swim', ...extra })

  describe('the send-off of a set with several swims', () => {
    const set = (steps: any[], extra = {}) =>
      compileWorkoutPlanDraftToStructure({
        coachInstructions: '',
        steps: [{ type: 'Active', name: 'Set', reps: 4, sendoffSeconds: 120, steps, ...extra }]
      })

    it('leaves the rest of each repetition', () => {
      const structure = set([part({ durationSeconds: 45 }), part({ durationSeconds: 45 })])
      expect(metrics(structure).durationSec).toBe(480)
      expect(send('intervals', 'Swim', structure, swimmer)).toContain('- Rest 30s')
      const [repeat] = send('garmin', 'Swim', structure, swimmer).segments[0].steps
      expect(repeat.steps[2]).toMatchObject({ intensity: 'REST', durationValue: 30 })
    })

    it('shortens swims whose time is only assumed', () => {
      const structure = set([part({ distanceMeters: 50 }), part({ distanceMeters: 50 })])
      expect(metrics(structure, 0).durationSec).toBe(480)
    })

    it('adds none when the swims fill it, end in a rest or have a rest of their own', () => {
      const work = part({ durationSeconds: 60 })
      expect(metrics(set([work, work])).durationSec).toBe(480)
      const rest = { type: 'Rest', name: 'Rest', durationSeconds: 10 }
      expect(metrics(set([part({ durationSeconds: 45 }), rest])).durationSec).toBe(220)
      expect(metrics(set([work, work], { restSeconds: 20 })).durationSec).toBe(560)
    })
  })

  describe('a CSS percentage', () => {
    const step = {
      type: 'Active',
      name: 'Main',
      distance: 100,
      cssPercent: 1,
      stroke: 'Back',
      equipment: ['Fins']
    }

    it('gives the time and the load', () => {
      expect(metrics({ steps: [step] })).toMatchObject({ durationSec: 100, tss: 3 })
      expect(metrics({ steps: [{ ...step, cssPercent: 80 }] }).durationSec).toBe(125)
      const paced = { ...step, pace: { value: 0.5, units: 'm/s' } }
      expect(metrics({ steps: [paced] }).durationSec).toBe(200)
    })

    it('reaches the watch and Intervals.icu with the stroke and the equipment', () => {
      const describeOnWatch = (sent: any) =>
        send('garmin', 'Swim', { steps: [sent] }, swimmer).segments[0].steps[0].description
      expect(describeOnWatch(step)).toBe('Main, Back, Fins - 1:40/100m')
      expect(describeOnWatch({ ...step, name: 'Backstroke with fins' })).toBe(
        'Backstroke with fins - 1:40/100m'
      )
      const text = send('intervals', 'Swim', { steps: [step] }, swimmer)
      expect(text).toContain('Main, Back, Fins')
      expect(text).toContain('100% Pace')
    })

    it('leaves the name alone in the text of the editor', () => {
      const text = send('intervals', 'Swim', { steps: [step] }, swimmer, { exactTargets: true })
      expect(text).toMatch(/^- 100mtr Main 100% Pace \[stroke: Back\] \[equipment: Fins\]$/)
    })

    const save = (next: any, previous?: any) => {
      const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(swimmer)
      const zones = { hrZones: [], powerZones: [], paceZones: [] }
      return normalizeStructuredWorkoutForPersistence(
        { steps: [next] },
        {
          refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 1, ...zones },
          targetPolicy,
          targetFormatPolicy,
          workoutType: 'Swim',
          ...(previous && { manualEdit: { previous: { steps: [previous] } } })
        }
      ).steps[0]
    }

    it('becomes a pace target when generated, and stays as it is when saved by hand', () => {
      const generated = save(step)
      expect(generated).toMatchObject({ primaryTarget: 'pace', cssPercent: 1 })
      expect(metrics({ steps: [generated] }).durationSec).toBe(100)
      expect(save(step, step)).not.toHaveProperty('pace')
      expect(save(step, step).cssPercent).toBe(1)
      expect(save(generated, generated).cssPercent).toBe(1)
    })

    it('goes once the athlete changes or removes the pace', () => {
      const generated = save(step)
      const changed = { ...generated, pace: { value: 0.8, units: 'm/s' } }
      expect(save(changed, generated)).not.toHaveProperty('cssPercent')
      const { pace: _pace, primaryTarget: _primary, ...open } = generated
      expect(save(open, generated)).not.toHaveProperty('cssPercent')
    })
  })
})
