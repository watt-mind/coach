import { beforeEach, describe, expect, it, vi } from 'vitest'
import { serializeCanonicalForProvider } from '../../../../server/utils/canonical-workout-serializer'
import { buildGarminTrainingPayload } from '../../../../server/utils/garmin-push'
import { normalizeStructuredWorkoutForPersistence } from '../../../../server/utils/structured-workout-persistence'
import { resolveWorkoutTargeting } from '../../../../trigger/utils/workout-targeting'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../shared/structured-workout-contract'

const { messages } = vi.hoisted(() => ({ messages: [] as Array<{ name: string; data: any }> }))
vi.mock('@markw65/fit-file-writer', () => ({
  FitWriter: class {
    writeMessage(name: string, data: any) {
      messages.push({ name, data })
    }
    finish() {
      return new DataView(new ArrayBuffer(0))
    }
  }
}))

const settings = {
  ftp: 250,
  lthr: 160,
  maxHr: 190,
  thresholdPace: 4,
  hrZones: [
    { min: 100, max: 130 },
    { min: 131, max: 150 }
  ],
  powerZones: [
    { min: 0, max: 140 },
    { min: 141, max: 190 },
    { min: 191, max: 2000 }
  ],
  paceZones: [
    { min: 2.5, max: 3 },
    { min: 3.01, max: 3.5 }
  ]
}

/** The steps as the save route stores them. */
function save(type: string, steps: any[], previous: any[] = [], sportSettings: any = settings) {
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(sportSettings)
  const normalized = normalizeStructuredWorkoutForPersistence(
    { steps },
    {
      refs: settings,
      targetPolicy,
      targetFormatPolicy,
      workoutType: type,
      manualEdit: { previous: { steps: previous } }
    }
  )
  return adaptStructuredWorkout(normalized, {
    source: 'MANUAL_EDIT',
    forceReadapt: true,
    zoneProfileSnapshot: createZoneProfileSnapshot(settings)
  })!
}

function send(destination: 'fit' | 'garmin' | 'intervals', type: string, structure: unknown) {
  messages.length = 0
  return serializeCanonicalForProvider({
    destination,
    title: 'Edited',
    description: '',
    type,
    structure,
    workout: { type } as any,
    liveSportSettings: settings
  }) as any
}

const fitSteps = () => messages.filter((m) => m.name === 'workout_step').map((m) => m.data)
const garminSteps = (payload: any) => payload.segments[0].steps

const pace = {
  metric: 'pace',
  kind: 'relative',
  rangeMps: { min: 3.6, max: 3.8 },
  range: { start: 3.6, end: 3.8 },
  units: 'm/s'
}

describe('a metric chosen by hand', () => {
  beforeEach(() => {
    messages.length = 0
  })

  // The editor keeps the target of the metric it switched away from.
  const switched = {
    type: 'Active',
    durationSeconds: 270,
    distance: 1000,
    heartRate: { value: 0.8, units: 'LTHR' },
    pace,
    primaryTarget: 'pace'
  }
  const before = [{ ...switched, pace: undefined, primaryTarget: 'heartRate' }]

  it('stays on a run under the default strict policy', () => {
    const [step] = save('Run', [switched], before).steps as any[]

    expect(step.primaryTarget).toBe('pace')
    expect(step.pace).toBeTruthy()
    expect(step.heartRate).toBeUndefined()
  })

  it('gives FIT and Garmin the same length and primary target, and reaches Intervals', () => {
    const saved = save('Run', [switched], before)

    send('fit', 'Run', saved)
    const [fit] = fitSteps()
    const [garmin] = garminSteps(send('garmin', 'Run', saved))

    expect(fit).toMatchObject({
      duration_type: 'distance',
      duration_value: 100000,
      target_type: 'speed',
      custom_target_value_low: 3600,
      custom_target_value_high: 3800
    })
    expect(garmin).toMatchObject({
      durationType: 'DISTANCE',
      durationValue: 1000,
      targetType: 'PACE',
      targetValueLow: 3.6,
      targetValueHigh: 3.8
    })
    const text = send('intervals', 'Run', saved)
    expect(text).toContain('3.60-3.80 m/s')
    expect(text).not.toMatch(/LTHR| HR/)
  })

  it('leaves AI steps to the profile policy, and edits without a switch unchanged', () => {
    const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(settings)
    const generated = normalizeStructuredWorkoutForPersistence(
      { steps: [switched] },
      { refs: settings, targetPolicy, targetFormatPolicy, workoutType: 'Run' }
    )
    expect(generated.steps[0].primaryTarget).toBe('heartRate')
    expect(generated.steps[0].pace).toBeUndefined()

    const unchanged = save('Run', before, before).steps[0] as any
    expect(unchanged.primaryTarget).toBe('heartRate')
    expect(unchanged.heartRate).toEqual(expect.objectContaining({ units: 'LTHR' }))
  })

  const ride = {
    type: 'Active',
    durationSeconds: 600,
    power: { value: 0.8, units: '%' },
    heartRate: { value: 0.85, units: 'LTHR' },
    primaryTarget: 'heartRate'
  }

  it('does not send the old power of a ride as a second Garmin target', () => {
    const previous = [{ ...ride, heartRate: undefined, primaryTarget: 'power' }]
    const [garmin] = garminSteps(send('garmin', 'Ride', save('Ride', [ride], previous)))

    expect(garmin.targetType).toBe('HEART_RATE')
    expect(garmin.secondaryTargetType).toBeUndefined()
  })

  it('keeps both targets of a ride without a switch, or with mixed targets allowed', () => {
    const imported = { ...ride, primaryTarget: undefined }
    expect((save('Ride', [imported], [imported]).steps[0] as any).power).toBeTruthy()

    const mixed = { targetPolicy: { strictPrimary: false, allowMixedTargetsPerStep: true } }
    const previous = [{ ...ride, heartRate: undefined, primaryTarget: 'power' }]
    const step = save('Ride', [ride], previous, mixed).steps[0] as any
    expect(step.power).toBeTruthy()
    const [garmin] = garminSteps(send('garmin', 'Ride', save('Ride', [ride], previous, mixed)))
    expect(garmin.targetType).toBe('HEART_RATE')
    expect(garmin.secondaryTargetType).toBe('POWER')
  })
})

describe('zone targets sent to Garmin', () => {
  const step = (target: Record<string, unknown>) =>
    garminSteps(
      buildGarminTrainingPayload(
        { title: 'Zones', type: 'Ride', steps: [{ durationSeconds: 60, ...target }] },
        settings
      )
    )[0]

  it('resolves power zones to watts, limiting the open last zone', () => {
    expect(step({ power: { value: 2, units: 'power_zone' } })).toMatchObject({
      targetType: 'POWER',
      targetValueLow: 141,
      targetValueHigh: 190
    })
    expect(
      step({ power: { range: { start: 2, end: 3 }, units: 'power_zone' } }).targetValueHigh
    ).toBe(229)
  })

  it('resolves pace zones to speeds', () => {
    expect(step({ pace: { value: 2, units: 'pace_zone' } })).toMatchObject({
      targetType: 'PACE',
      targetValueLow: 3.01,
      targetValueHigh: 3.5
    })
  })

  it('gets the power zones through the publish path', () => {
    const [garmin] = garminSteps(
      send('garmin', 'Ride', {
        steps: [{ durationSeconds: 60, power: { value: 2, units: 'power_zone' } }]
      })
    )
    expect(garmin).toMatchObject({ targetValueLow: 141, targetValueHigh: 190 })
  })
})
