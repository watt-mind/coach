import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildGarminCoursePayload,
  buildGarminTrainingPayload,
  mapCourseActivityToGarmin,
  mapSportToGarmin,
  countGarminWorkoutSteps,
  countStepsInGarminWorkoutResponse,
  createGarminWorkout,
  createGarminWorkoutSchedule,
  extractGarminScheduleId,
  toGarminOwnerId,
  toGarminWorkoutId,
  toGarminWorkoutSourceId
} from '../../../../server/utils/garmin-push'

const { ensureValidGarminToken } = vi.hoisted(() => ({
  ensureValidGarminToken: vi.fn()
}))

vi.mock('../../../../server/utils/garmin', () => ({
  ensureValidGarminToken
}))

beforeEach(() => {
  ensureValidGarminToken.mockReset()
  vi.restoreAllMocks()
})

describe('garmin push helpers', () => {
  it('uses the latest token for workout and schedule calls made with the same expired object', async () => {
    const expiredIntegration = {
      id: 'integration-training-expired',
      accessToken: 'expired-token',
      refreshToken: 'old-refresh-token',
      expiresAt: new Date(Date.now() - 1000)
    } as any
    const refreshedIntegration = {
      ...expiredIntegration,
      accessToken: 'fresh-token',
      refreshToken: 'fresh-refresh-token',
      expiresAt: new Date(Date.now() + 86_400_000)
    }
    ensureValidGarminToken.mockResolvedValue(refreshedIntegration)

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          workoutId: 123,
          segments: [{ steps: [{ type: 'WorkoutStep' }] }]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ scheduleId: 456 })
      })
    vi.stubGlobal('fetch', fetchMock as any)

    await createGarminWorkout(expiredIntegration, { workoutName: 'Intervals' })
    await createGarminWorkoutSchedule(expiredIntegration, {
      workoutId: 123,
      date: '2026-07-23'
    })

    expect(ensureValidGarminToken).toHaveBeenCalledTimes(2)
    expect(ensureValidGarminToken).toHaveBeenNthCalledWith(1, expiredIntegration)
    expect(ensureValidGarminToken).toHaveBeenNthCalledWith(2, expiredIntegration)
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer fresh-token'
    })
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer fresh-token'
    })
  })

  it('builds a V2 segmented payload with absolute power as primary target', () => {
    const payload = buildGarminTrainingPayload(
      {
        title: 'Test Ride',
        type: 'Ride',
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { value: 0.95, units: '%' },
            heartRate: { value: 0.85, units: '%' }
          }
        ]
      },
      { ftp: 200, lthr: 150 }
    )

    expect(payload.sport).toBe('CYCLING')
    expect(payload.workoutProvider).toBe('COACH_WATTZ')
    expect(payload.workoutSourceId).toBe('COACH_WATTZ')
    expect(payload.isSessionTransitionEnabled).toBe(false)
    expect(payload.segments).toHaveLength(1)
    expect(payload.segments[0]).toMatchObject({
      segmentOrder: 1,
      sport: 'CYCLING'
    })

    const step = payload.segments[0]!.steps[0] as Record<string, unknown>
    expect(step.type).toBe('WorkoutStep')
    expect(step.targetType).toBe('POWER')
    // Garmin reads targetValue as the number of a zone, so values go out as a range.
    expect(step.targetValue).toBeUndefined()
    expect([step.targetValueLow, step.targetValueHigh]).toEqual([180, 200])
    expect(step.secondaryTargetType).toBe('HEART_RATE')
    expect([step.secondaryTargetValueLow, step.secondaryTargetValueHigh]).toEqual([125, 131])
    expect(payload).not.toHaveProperty('steps')
  })

  it('derives a unique workoutSourceId from the planned workout id', () => {
    const plannedId = 'aa09f554-5c2c-402e-b181-3fc6440320c4'
    expect(toGarminWorkoutSourceId(plannedId)).toBe('aa09f5545c2c402eb181')
    expect(toGarminWorkoutSourceId(plannedId).length).toBeLessThanOrEqual(20)
    expect(toGarminWorkoutSourceId('')).toBe('COACH_WATTZ')

    const fromWorkout = buildGarminTrainingPayload({
      id: plannedId,
      title: 'Source Id',
      type: 'Ride',
      steps: [{ type: 'Active', durationSeconds: 60 }]
    })
    expect(fromWorkout.workoutSourceId).toBe('aa09f5545c2c402eb181')

    const fromOptions = buildGarminTrainingPayload(
      {
        title: 'Source Id',
        type: 'Ride',
        steps: [{ type: 'Active', durationSeconds: 60 }]
      },
      {},
      { sourceId: plannedId }
    )
    expect(fromOptions.workoutSourceId).toBe('aa09f5545c2c402eb181')
  })

  it('prefers pace as primary for running and maps trail run to RUNNING', () => {
    const payload = buildGarminTrainingPayload(
      {
        title: 'Tempo Run',
        type: 'TrailRun',
        steps: [
          {
            type: 'Active',
            distance: 1600,
            pace: { range: { start: 3.3, end: 3.5 }, units: 'm/s' },
            heartRate: { range: { start: 0.85, end: 0.9 }, units: '%' },
            cadence: 180
          }
        ]
      },
      { lthr: 160 }
    )

    expect(payload.sport).toBe('RUNNING')
    const step = payload.segments[0]!.steps[0] as Record<string, unknown>
    expect(step.durationType).toBe('DISTANCE')
    expect(step.durationValue).toBe(1600)
    expect(step.durationValueType).toBe('METER')
    expect(step.targetType).toBe('PACE')
    expect(step.targetValueLow).toBe(3.3)
    expect(step.targetValueHigh).toBe(3.5)
    // V2 docs only guarantee secondary targets for cycling/swim — omit for run.
    expect(step.secondaryTargetType).toBeUndefined()
  })

  it('preserves WorkoutRepeatStep instead of unrolling repeats', () => {
    const payload = buildGarminTrainingPayload(
      {
        title: 'Intervals',
        type: 'Ride',
        steps: [
          { type: 'Warmup', durationSeconds: 600, power: { value: 0.55, units: '%' } },
          {
            type: 'Repeat',
            reps: 4,
            steps: [
              {
                type: 'Interval',
                durationSeconds: 180,
                power: { range: { start: 1.05, end: 1.1 }, units: '%' },
                cadence: 95
              },
              { type: 'Recovery', durationSeconds: 120, power: { value: 0.5, units: '%' } }
            ]
          },
          { type: 'Cooldown', durationSeconds: 300, power: { value: 0.5, units: '%' } }
        ]
      },
      { ftp: 250 }
    )

    const steps = payload.segments[0]!.steps
    expect(steps).toHaveLength(3)
    expect(steps[0]).toMatchObject({
      type: 'WorkoutStep',
      stepOrder: 1,
      intensity: 'WARMUP'
    })
    expect(steps[1]).toMatchObject({
      type: 'WorkoutRepeatStep',
      stepOrder: 2,
      repeatType: 'REPEAT_UNTIL_STEPS_CMPLT',
      repeatValue: 4
    })
    const repeatChildren = (steps[1] as any).steps
    expect(repeatChildren).toHaveLength(2)
    expect(repeatChildren[0]).toMatchObject({
      type: 'WorkoutStep',
      stepOrder: 3,
      intensity: 'INTERVAL',
      targetType: 'POWER',
      secondaryTargetType: 'CADENCE',
      secondaryTargetValueLow: 90,
      secondaryTargetValueHigh: 100
    })
    expect(repeatChildren[1]).toMatchObject({
      type: 'WorkoutStep',
      stepOrder: 4,
      intensity: 'RECOVERY'
    })
    expect(steps[2]).toMatchObject({
      type: 'WorkoutStep',
      stepOrder: 5,
      intensity: 'COOLDOWN'
    })
    expect(countGarminWorkoutSteps(steps)).toBe(4)
  })

  it('wraps leaf steps with reps into WorkoutRepeatStep', () => {
    const payload = buildGarminTrainingPayload({
      title: 'Strides',
      type: 'Run',
      steps: [
        {
          type: 'Active',
          reps: 6,
          durationSeconds: 30,
          pace: { value: 4.5, units: 'm/s' }
        }
      ]
    })

    const step = payload.segments[0]!.steps[0] as Record<string, unknown>
    expect(step).toMatchObject({
      type: 'WorkoutRepeatStep',
      stepOrder: 1,
      repeatType: 'REPEAT_UNTIL_STEPS_CMPLT',
      repeatValue: 6
    })
    expect((step.steps as any[])[0]).toMatchObject({
      type: 'WorkoutStep',
      stepOrder: 2,
      targetType: 'PACE',
      targetValueLow: 4.41,
      targetValueHigh: 4.59
    })
  })

  it('does not create a second workout when the first one cannot be read back', async () => {
    ensureValidGarminToken.mockImplementation(async (integration: any) => integration)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ workoutId: 5 }))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createGarminWorkout({ accessToken: 'a' } as any, {})).resolves.toMatchObject({
      workoutId: 5
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('takes an empty workout back before it tries the other address', async () => {
    ensureValidGarminToken.mockImplementation(async (integration: any) => integration)
    const fetchMock = vi.fn(async (_url: string, init: any = {}) => {
      if (init.method === 'DELETE') return new Response(null, { status: 204 })
      return Response.json({ workoutId: 5, segments: [] })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(createGarminWorkout({ accessToken: 'a' } as any, {})).rejects.toThrow(
      'has no steps'
    )
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual([
      'POST',
      'GET',
      'DELETE',
      'POST',
      'GET',
      'DELETE'
    ])
  })

  it('extracts schedule ids from Garmin API responses', () => {
    expect(extractGarminScheduleId({ scheduleId: 42 })).toBe('42')
    expect(extractGarminScheduleId({ id: 'abc' })).toBe('abc')
    expect(extractGarminScheduleId('123')).toBe('123')
    expect(extractGarminScheduleId({})).toBe('')
  })

  it('maps extended sport types to V2 enums', () => {
    const payload = buildGarminTrainingPayload({
      title: 'Virtual Ride',
      type: 'VirtualRide',
      steps: [{ type: 'Active', durationSeconds: 300 }]
    })

    expect(payload.sport).toBe('CYCLING')
    expect(payload.segments[0]!.sport).toBe('CYCLING')
  })

  it('includes numeric ownerId and rejects wellness UUID ownerIds', () => {
    const withNumeric = buildGarminTrainingPayload(
      {
        title: 'Owned',
        type: 'Ride',
        steps: [{ type: 'Active', durationSeconds: 60 }]
      },
      {},
      { ownerId: '998877' }
    )
    expect(withNumeric.ownerId).toBe(998877)

    const withUuid = buildGarminTrainingPayload(
      {
        title: 'Owned',
        type: 'Ride',
        steps: [{ type: 'Active', durationSeconds: 60 }]
      },
      {},
      { ownerId: '0db20509-029f-4a45-ada0-fc230913f3b3' }
    )
    expect(withUuid.ownerId).toBeUndefined()
    expect(toGarminOwnerId('0db20509-029f-4a45-ada0-fc230913f3b3')).toBeUndefined()
    expect(toGarminOwnerId('12345')).toBe(12345)
    expect(toGarminWorkoutId('1633580475')).toBe(1633580475)
  })

  it('builds Tempo Power Builder ride steps with repeat + power targets', () => {
    const payload = buildGarminTrainingPayload(
      {
        title: 'Tempo Power Builder',
        type: 'Ride',
        durationSec: 5400,
        steps: [
          {
            name: 'Progressive Warmup',
            type: 'Warmup',
            power: { range: { end: 0.6, start: 0.5 }, units: '%ftp' },
            cadence: 85,
            durationSeconds: 1200
          },
          {
            name: '3x',
            reps: 3,
            type: 'Active',
            distance: 0,
            steps: [
              {
                name: 'Tempo Effort',
                type: 'Active',
                power: { range: { end: 0.88, start: 0.8 }, units: '%ftp' },
                cadence: 90,
                durationSeconds: 900
              }
            ]
          },
          {
            name: 'Sweet Spot Interval',
            type: 'Active',
            power: { range: { end: 0.94, start: 0.9 }, units: '%ftp' },
            cadence: 85,
            durationSeconds: 900
          },
          {
            name: 'Cooldown',
            type: 'Cooldown',
            power: { range: { end: 0.4, start: 0.5 }, units: '%ftp' },
            cadence: 80,
            durationSeconds: 600
          }
        ]
      },
      { ftp: 229 }
    )

    const steps = payload.segments[0]!.steps
    expect(steps).toHaveLength(4)
    expect(steps[0]).toMatchObject({
      type: 'WorkoutStep',
      intensity: 'WARMUP',
      durationType: 'TIME',
      durationValue: 1200,
      targetType: 'POWER',
      targetValueLow: 115,
      targetValueHigh: 137,
      secondaryTargetType: 'CADENCE',
      secondaryTargetValueLow: 80,
      secondaryTargetValueHigh: 90
    })
    expect(steps[1]).toMatchObject({
      type: 'WorkoutRepeatStep',
      repeatType: 'REPEAT_UNTIL_STEPS_CMPLT',
      repeatValue: 3
    })
    expect((steps[1] as any).steps[0]).toMatchObject({
      type: 'WorkoutStep',
      targetType: 'POWER',
      targetValueLow: 183,
      targetValueHigh: 202,
      secondaryTargetType: 'CADENCE',
      secondaryTargetValueLow: 85,
      secondaryTargetValueHigh: 95
    })
    expect(countGarminWorkoutSteps(steps)).toBe(4)
    expect(
      countStepsInGarminWorkoutResponse({
        workoutId: 1633580475,
        segments: payload.segments
      })
    ).toBe(4)
  })
  it('maps course activity types to Garmin course activity types correctly', () => {
    expect(mapCourseActivityToGarmin('TrailRun')).toBe('TRAIL_RUNNING')
    expect(mapCourseActivityToGarmin('trail_run')).toBe('TRAIL_RUNNING')
    expect(mapCourseActivityToGarmin('Trail')).toBe('TRAIL_RUNNING')
    expect(mapCourseActivityToGarmin('Run')).toBe('RUNNING')
    expect(mapCourseActivityToGarmin('road_run')).toBe('RUNNING')
    expect(mapCourseActivityToGarmin('Hike')).toBe('HIKING')
    expect(mapCourseActivityToGarmin('MountainBike')).toBe('MOUNTAIN_BIKING')
    expect(mapCourseActivityToGarmin('GravelRide')).toBe('GRAVEL_CYCLING')
    expect(mapCourseActivityToGarmin('Ride')).toBe('ROAD_CYCLING')
    expect(mapCourseActivityToGarmin('Unknown')).toBe('OTHER')
  })

  it('builds Garmin course payload with TRAIL_RUNNING activityType for trail run workouts', () => {
    const payload = buildGarminCoursePayload({
      title: 'Mountain Trail Run',
      type: 'TrailRun',
      distanceMeters: 10000,
      elevationGain: 500,
      elevationLoss: 480,
      geoPoints: [
        { lat: 45.0, lng: 6.0, elevation: 1000 },
        { lat: 45.1, lng: 6.1, elevation: 1500 }
      ]
    })

    expect(payload.activityType).toBe('TRAIL_RUNNING')
    expect(payload.courseName).toBe('Mountain Trail Run')
    expect(payload.distance).toBe(10000)
  })

  it('resolves hr_zone targets to BPM when hrZones are available and omits them when missing', () => {
    const hrZones = [
      { name: 'Z1', min: 110, max: 129 },
      { name: 'Z2', min: 130, max: 145 },
      { name: 'Z3', min: 146, max: 160 }
    ]

    const resolved = buildGarminTrainingPayload(
      {
        title: 'Zone Run',
        type: 'Run',
        steps: [
          { type: 'Active', durationSeconds: 600, heartRate: { value: 2, units: 'hr_zone' } },
          {
            type: 'Active',
            durationSeconds: 300,
            heartRate: { range: { start: 2, end: 3 }, units: 'hr_zone' }
          }
        ]
      },
      { hrZones }
    )

    expect(resolved.segments[0]!.steps[0]).toMatchObject({
      targetType: 'HEART_RATE',
      targetValueLow: 130,
      targetValueHigh: 145
    })
    expect(resolved.segments[0]!.steps[1]).toMatchObject({
      targetType: 'HEART_RATE',
      targetValueLow: 130,
      targetValueHigh: 160
    })

    // Without hrZones, never send raw zone number "2" as 2 bpm
    const unresolved = buildGarminTrainingPayload({
      title: 'Zone Run No Zones',
      type: 'Run',
      steps: [{ type: 'Active', durationSeconds: 600, heartRate: { value: 2, units: 'hr_zone' } }]
    })
    const step = unresolved.segments[0]!.steps[0] as Record<string, unknown>
    expect(step.targetType).toBe('OPEN')
    expect(step.targetValue).toBeUndefined()
  })

  it.each([
    ['HR', 0.8, { maxHr: 200, lthr: 170 }, 160],
    ['%HR', 0.8, { maxHr: 200, lthr: 170 }, 160],
    ['% hr', 0.8, { maxHr: 200, lthr: 170 }, 160],
    ['hrmax', 0.8, { maxHr: 200, lthr: 170 }, 160],
    ['%hrmax', 80, { maxHr: 200, lthr: 170 }, 160],
    ['maxHr', 0.8, { maxHr: 200, lthr: 170 }, 160],
    ['LTHR', 0.8, { maxHr: 200, lthr: 170 }, 136]
  ])(
    'converts relative heart rate unit %s (%s) using the matching threshold',
    (units, value, thresholds, expectedBpm) => {
      const payload = buildGarminTrainingPayload(
        {
          title: 'HR Target Run',
          type: 'Run',
          steps: [{ type: 'Active', durationSeconds: 600, heartRate: { value, units } }]
        },
        thresholds
      )

      expect(payload.segments[0]!.steps[0]).toMatchObject({
        targetType: 'HEART_RATE',
        targetValueLow: Math.round(expectedBpm * 0.98),
        targetValueHigh: Math.round(expectedBpm * 1.02)
      })
    }
  )

  it('converts % max HR targets with units="HR" using maxHr instead of raw 1 bpm', () => {
    const payload = buildGarminTrainingPayload(
      {
        title: 'Max HR Run',
        type: 'Run',
        steps: [{ type: 'Active', durationSeconds: 600, heartRate: { value: 0.85, units: 'HR' } }]
      },
      { maxHr: 190 }
    )

    expect(payload.segments[0]!.steps[0]).toMatchObject({
      targetType: 'HEART_RATE',
      targetValueLow: 159,
      targetValueHigh: 165
    })
  })

  it('sends a warm-up limited in bpm as bpm although its unit says share of the maximum', () => {
    const payload = buildGarminTrainingPayload(
      {
        title: 'Easy run',
        type: 'Run',
        steps: [
          { type: 'Warmup', durationSeconds: 600, heartRate: { value: 118, units: 'HR' } },
          { type: 'Warmup', durationSeconds: 600, heartRate: { value: 118, units: 'LTHR' } }
        ]
      },
      { maxHr: 190, lthr: 170 }
    )
    expect(
      payload.segments[0]!.steps.map((step: any) => [step.targetValueLow, step.targetValueHigh])
    ).toEqual([
      [116, 120],
      [116, 120]
    ])
  })

  it('orders targetValueLow <= targetValueHigh for descending cooldown ramps', () => {
    const payload = buildGarminTrainingPayload(
      {
        title: 'Cooldown Ramp',
        type: 'Ride',
        steps: [
          {
            type: 'Cooldown',
            durationSeconds: 600,
            power: { range: { start: 0.6, end: 0.45 }, units: '%', ramp: true }
          },
          {
            type: 'Cooldown',
            durationSeconds: 300,
            heartRate: { range: { start: 155, end: 120 }, units: 'bpm', ramp: true }
          }
        ]
      },
      { ftp: 250 }
    )

    expect(payload.segments[0]!.steps[0]).toMatchObject({
      targetType: 'POWER',
      targetValueLow: 113,
      targetValueHigh: 150
    })
    expect(payload.segments[0]!.steps[1]).toMatchObject({
      targetType: 'HEART_RATE',
      targetValueLow: 120,
      targetValueHigh: 155
    })
  })
})

it.each([
  ['VirtualSki', 'GENERIC'],
  ['VirtualRide', 'CYCLING'],
  ['Cycling', 'CYCLING'],
  ['Treadmill', 'RUNNING'],
  ['Walk', 'GENERIC'],
  ['Nordic Walking', 'GENERIC'],
  ['Hiking', 'GENERIC'],
  ['Triathlon', 'GENERIC'],
  ['Aquabike', 'GENERIC']
])('sends a planned %s to Garmin as %s', (type, sport) => {
  expect(mapSportToGarmin(type)).toBe(sport)
})
