import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'
import { attachStreamToWorkout } from '../../../../../server/utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { getActualIntervalsForAnalysis } from '../../../../../server/utils/workout-analysis-facts'

vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('h3', () => ({
  defineEventHandler: (fn: any) => fn,
  createError: (err: any) => Object.assign(new Error(err.message), { statusCode: err.statusCode }),
  getRouterParam: (event: any, key: string) => event?.context?.params?.[key],
  getQuery: (event: any) => event?.query ?? {}
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    workout: { findFirst: vi.fn() }
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(), getDefault: vi.fn() }
}))

const getHandler = async () =>
  (await import('../../../../../server/api/workouts/[id]/intervals.get')).default

const FTP = 250

/**
 * A 4 x 3min @ 105% FTP session with 3min recoveries, book-ended by a warmup and a
 * cooldown. Flat (no repeat blocks) because the endpoint hands `structuredWorkout.steps`
 * to the detection engine verbatim.
 */
const PLAN_SEGMENTS: Array<{ type: string; seconds: number; factor: number }> = [
  { type: 'WARMUP', seconds: 600, factor: 0.55 },
  { type: 'WORK', seconds: 180, factor: 1.05 },
  { type: 'RECOVERY', seconds: 180, factor: 0.5 },
  { type: 'WORK', seconds: 180, factor: 1.05 },
  { type: 'RECOVERY', seconds: 180, factor: 0.5 },
  { type: 'WORK', seconds: 180, factor: 1.05 },
  { type: 'RECOVERY', seconds: 180, factor: 0.5 },
  { type: 'WORK', seconds: 180, factor: 1.05 },
  { type: 'RECOVERY', seconds: 180, factor: 0.5 },
  { type: 'COOLDOWN', seconds: 300, factor: 0.5 }
]

const structuredWorkout = {
  steps: PLAN_SEGMENTS.map((segment) => ({
    type: segment.type,
    durationSeconds: segment.seconds,
    power: { value: segment.factor }
  }))
}

/**
 * Build the recorded power stream.
 *
 * `fragmentReps` puts a short coast in the middle of every work rep — the kind of
 * junction/soft-pedal an athlete really does. The engine then segments each rep in two,
 * while the provider's laps (recorded from the athlete's lap button) still describe the
 * four reps the plan asked for.
 */
function buildStream(options: { fragmentReps: boolean }) {
  const time: number[] = []
  const watts: number[] = []
  let clock = 0

  for (const segment of PLAN_SEGMENTS) {
    const target = Math.round(FTP * segment.factor)
    for (let second = 0; second < segment.seconds; second++) {
      const inRepCoast =
        options.fragmentReps &&
        segment.type === 'WORK' &&
        second >= Math.floor(segment.seconds / 2) - 12 &&
        second < Math.floor(segment.seconds / 2) + 12
      time.push(clock)
      watts.push(inRepCoast ? Math.round(FTP * 0.4) : target)
      clock += 1
    }
  }

  return { time, watts }
}

/** Provider laps that describe exactly the planned structure. */
function trueProviderLaps() {
  let start = 0
  return PLAN_SEGMENTS.map((segment) => {
    const lap = {
      type: segment.type === 'WORK' ? 'WORK' : 'RECOVERY',
      start_index: start,
      end_index: start + segment.seconds,
      start_time: start,
      end_time: start + segment.seconds,
      duration: segment.seconds,
      average_watts: Math.round(FTP * segment.factor),
      intensity: Math.round(segment.factor * 100)
    }
    start += segment.seconds
    return lap
  })
}

/** Auto-laps every 5 minutes: no relationship at all to the session's structure. */
function autoLaps(totalSeconds: number) {
  const laps: any[] = []
  for (let start = 0; start < totalSeconds; start += 300) {
    const seconds = Math.min(300, totalSeconds - start)
    laps.push({
      type: 'WORK',
      start_index: start,
      end_index: start + seconds,
      start_time: start,
      end_time: start + seconds,
      duration: seconds,
      average_watts: Math.round(FTP * 0.75),
      intensity: 75
    })
  }
  return laps
}

type Scenario = {
  laps: any[]
  fragmentReps?: boolean
  plan?: boolean
}

function mockWorkout(scenario: Scenario) {
  const streams = buildStream({ fragmentReps: Boolean(scenario.fragmentReps) })
  const workout = {
    id: 'workout-1',
    userId: 'user-1',
    type: 'Ride',
    ftp: null,
    maxHr: null,
    decoupling: null,
    rawJson: { icu_intervals: scenario.laps },
    plannedWorkout:
      scenario.plan === false ? null : { id: 'plan-1', title: '4x3', structuredWorkout }
  }

  vi.mocked(prisma.workout.findFirst).mockResolvedValue(workout as any)
  vi.mocked(attachStreamToWorkout).mockResolvedValue({
    ...workout,
    streams: {
      time: streams.time,
      watts: streams.watts,
      heartrate: null,
      cadence: null,
      velocity: null
    }
  } as any)

  return { workout, streams }
}

const event = (query: Record<string, unknown> = {}) => ({
  context: { params: { id: 'workout-1' } },
  query
})

const totalPlannedSeconds = PLAN_SEGMENTS.reduce((sum, segment) => sum + segment.seconds, 0)

describe('GET /api/workouts/[id]/intervals interval source arbitration (CW-430)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { email: 'a@b.c' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      ftp: FTP,
      maxHr: 190,
      lthr: 165,
      email: 'a@b.c'
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      ftp: FTP,
      lthr: 165,
      maxHr: 190,
      thresholdPace: 0,
      hrZones: [],
      powerZones: [],
      paceZones: []
    } as any)
  })

  it('reads only the sensors and power gaps used to detect and describe intervals', async () => {
    const { workout } = mockWorkout({ laps: [] })
    const handler = await getHandler()
    await handler(event() as any)
    expect(attachStreamToWorkout).toHaveBeenCalledWith(workout, {
      series: ['time', 'watts', 'heartrate', 'cadence', 'velocity', 'extrasMeta']
    })
  })

  it('omits full advanced arrays only by request and preserves the chart', async () => {
    const { workout, streams } = mockWorkout({ laps: [] })
    vi.mocked(attachStreamToWorkout).mockResolvedValue({
      ...workout,
      streams: { ...streams, heartrate: streams.time.map(() => 140) }
    } as any)
    const handler = await getHandler()
    const full = JSON.parse(JSON.stringify(await handler(event() as any)))
    const slim = JSON.parse(JSON.stringify(await handler(event({ includeSeries: 'false' }) as any)))
    expect(full.advanced.wPrime.wPrimeBalance).toHaveLength(streams.time.length)
    expect(full.advanced.efDecay.efStream).toBeDefined()
    delete full.advanced.wPrime.wPrimeBalance
    delete full.advanced.efDecay.efStream
    expect(slim).toEqual(full)
  })
  it('keeps the provider laps when they describe the plan better than our engine does', async () => {
    // The recorded reps contain a mid-rep coast, so the engine splits each of the four reps
    // in two while the provider's laps still match the plan.
    mockWorkout({ laps: trueProviderLaps(), fragmentReps: true })

    const result = await (await getHandler())(event({ debug: 'true' }) as any)

    expect(result.detectionMetric).toBe('intervals.icu')
    expect(result.intervals).toHaveLength(PLAN_SEGMENTS.length)
    expect(result.audit!.intervalSource).toMatchObject({
      chosen: 'raw',
      arbitrated: 'raw',
      planAvailable: true,
      detectionMetric: 'intervals.icu'
    })
    expect(result.audit!.intervalSource.syncedCount).toBe(PLAN_SEGMENTS.length)
    expect(result.audit!.intervalSource.detectedCount).toBeGreaterThan(0)
  })

  it('switches the chart to the engine segmentation when the provider laps do not match the plan', async () => {
    // Auto-laps every 5 minutes: the athlete rode the session cleanly, but the provider's
    // laps describe none of it. Before CW-430 these won unconditionally.
    mockWorkout({ laps: autoLaps(totalPlannedSeconds) })

    const result = await (await getHandler())(event({ debug: 'true' }) as any)

    expect(result.detectionMetric).toBe('power')
    expect(result.audit!.intervalSource).toMatchObject({
      chosen: 'detected',
      arbitrated: 'detected',
      planAvailable: true,
      detectionMetric: 'power'
    })
    expect(result.intervals.length).toBe(result.audit!.intervalSource.detectedCount)
    // The chart no longer renders the provider's 5-minute blocks.
    expect(result.intervals.length).not.toBe(result.audit!.intervalSource.syncedCount)
  })

  it('falls back to the provider laps when no plan is linked (nothing to arbitrate against)', async () => {
    mockWorkout({ laps: autoLaps(totalPlannedSeconds), plan: false })

    const result = await (await getHandler())(event({ debug: 'true' }) as any)

    expect(result.detectionMetric).toBe('intervals.icu')
    expect(result.audit!.intervalSource).toMatchObject({
      chosen: 'raw',
      arbitrated: 'raw',
      planAvailable: false,
      plannedStepCount: 0
    })
  })

  it('shows the slow climbs of a ride without a power meter as work (CW-577)', async () => {
    const speeds = [7.5, 3.6, 12.5, 3.6, 12.5, 3.6, 12.5, 3.6, 7.8]
    const laps = autoLaps(speeds.length * 300).map((lap, index) => ({
      ...lap,
      average_watts: null,
      intensity: null,
      average_speed: speeds[index]
    }))
    mockWorkout({ laps, plan: false })

    const result = await (await getHandler())(event() as any)

    expect(result.intervals.map((interval: any) => interval.type)).toEqual(laps.map(() => 'WORK'))
  })

  it('uses the engine segmentation when the provider sent no laps at all', async () => {
    mockWorkout({ laps: [] })

    const result = await (await getHandler())(event({ debug: 'true' }) as any)

    expect(result.detectionMetric).toBe('power')
    expect(result.audit!.intervalSource).toMatchObject({
      chosen: 'detected',
      // Nothing to arbitrate: only one candidate existed.
      arbitrated: null,
      syncedCount: 0
    })
  })

  it('draws the smoothed power in step with the recorded power (CW-451)', async () => {
    mockWorkout({ laps: trueProviderLaps() })

    const { chartData, sampleRate } = await (await getHandler())(event() as any)

    // First rep: 263 W from 600 to 780 s, between a 138 W warmup and a 125 W recovery
    const above = chartData!.time.filter(
      (time: number, index: number) => time < 960 && chartData!.smoothedPower[index]! > 200
    )
    expect(Math.abs(above[0]! - 600)).toBeLessThanOrEqual(sampleRate!)
    expect(Math.abs(above.at(-1)! - 780)).toBeLessThanOrEqual(sampleRate!)
  })

  it('never exposes the interval provenance outside the debug audit block', async () => {
    mockWorkout({ laps: autoLaps(totalPlannedSeconds) })

    const result = await (await getHandler())(event() as any)

    expect(result.audit).toBeNull()
    expect(JSON.stringify(result)).not.toContain('intervalSource')
  })
})

/* -------------------------------------------------------------------------- */
/* CW-434: one detected-interval candidate for the chart and the arbitration    */
/* -------------------------------------------------------------------------- */

const THRESHOLD_PACE = 3.5 // m/s
const LTHR = 165
const MAX_HR = 190

/** A 3 x 4min run session, expressed in the metric a run is actually prescribed in. */
const RUN_SEGMENTS: Array<{ type: string; seconds: number; paceFactor: number }> = [
  { type: 'WARMUP', seconds: 600, paceFactor: 0.7 },
  { type: 'WORK', seconds: 240, paceFactor: 1.05 },
  { type: 'RECOVERY', seconds: 180, paceFactor: 0.6 },
  { type: 'WORK', seconds: 240, paceFactor: 1.05 },
  { type: 'RECOVERY', seconds: 180, paceFactor: 0.6 },
  { type: 'WORK', seconds: 240, paceFactor: 1.05 },
  { type: 'COOLDOWN', seconds: 300, paceFactor: 0.6 }
]

/**
 * A run recorded by a device that also reports running power — velocity and watts both
 * present, both full length, both describing the same session.
 */
function buildRunStreams() {
  const time: number[] = []
  const velocity: number[] = []
  const watts: number[] = []
  let clock = 0

  for (const segment of RUN_SEGMENTS) {
    for (let second = 0; second < segment.seconds; second++) {
      time.push(clock)
      velocity.push(Number((THRESHOLD_PACE * segment.paceFactor).toFixed(3)))
      watts.push(Math.round(FTP * segment.paceFactor))
      clock += 1
    }
  }

  return { time, velocity, watts }
}

/**
 * Mount a workout on the mocked repositories and hand back the object the endpoint will
 * see, so a test can run the facts layer over exactly the same input.
 */
function mountWorkout(options: {
  type: string
  streams: Record<string, number[] | null>
  laps?: any[]
  structuredWorkout?: any
  thresholdPace?: number
}) {
  const workout = {
    id: 'workout-1',
    userId: 'user-1',
    type: options.type,
    ftp: null,
    maxHr: null,
    decoupling: null,
    rawJson: { icu_intervals: options.laps ?? [] },
    plannedWorkout: options.structuredWorkout
      ? { id: 'plan-1', title: 'session', structuredWorkout: options.structuredWorkout }
      : null
  }
  const withStreams = {
    ...workout,
    streams: {
      time: null,
      watts: null,
      heartrate: null,
      cadence: null,
      velocity: null,
      ...options.streams
    }
  }

  vi.mocked(prisma.workout.findFirst).mockResolvedValue(workout as any)
  vi.mocked(attachStreamToWorkout).mockResolvedValue(withStreams as any)
  vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
    ftp: FTP,
    lthr: LTHR,
    maxHr: MAX_HR,
    thresholdPace: options.thresholdPace ?? 0,
    hrZones: [],
    powerZones: [],
    paceZones: []
  } as any)

  return withStreams
}

/** The reference values the endpoint derives from the same mocked sport settings. */
const analysisRefs = (thresholdPace = 0) => ({
  ftp: FTP,
  lthr: LTHR,
  maxHr: MAX_HR,
  thresholdPace,
  hrZones: [],
  powerZones: [],
  paceZones: []
})

describe('GET /api/workouts/[id]/intervals shared detection candidate (CW-434)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { email: 'a@b.c' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user-1',
      ftp: FTP,
      maxHr: MAX_HR,
      lthr: LTHR,
      email: 'a@b.c'
    } as any)
  })

  it('keeps unavailable metrics absent on short recordings with out-of-bounds laps', async () => {
    const time = Array.from({ length: 120 }, (_, i) => i)
    mountWorkout({
      type: 'Ride',
      streams: {
        time,
        watts: time.map((t) => (t < 30 ? 0 : 180)),
        heartrate: time.map(() => 130),
        cadence: [85],
        velocity: [5]
      },
      laps: [{ type: 'WORK', start_index: 150, end_index: 200, duration: 50 }]
    })
    const result: any = await (await getHandler())(event() as any)
    expect.soft(result.advanced.decoupling).toBeNull()
    for (const key of ['avg_power', 'max_power', 'avg_pace', 'avg_cadence'])
      expect.soft(result.intervals[0][key]).toBeUndefined()
  })

  it('segments a power-metered run on pace, and renders exactly what the arbitration scores', async () => {
    // Both streams are present and full length. The endpoint used to take watts first
    // regardless of sport, so the chart showed a power-detected segmentation while the
    // facts layer arbitrated over a pace-detected one — a verdict about intervals the
    // athlete never saw.
    const { time, velocity, watts } = buildRunStreams()
    const withStreams = mountWorkout({
      type: 'Run',
      streams: { time, velocity, watts },
      thresholdPace: THRESHOLD_PACE
    })

    const result = await (await getHandler())(event({ debug: 'true' }) as any)

    expect(result.detectionMetric).toBe('pace')
    expect(result.audit!.autoDetectionMetric).toBe('pace')
    expect(result.intervals.filter((i: any) => i.type === 'WORK')).toHaveLength(3)

    // The facts layer, given the same workout, builds the same candidate — same count,
    // same sample boundaries. This is the property CW-430's arbitration depends on.
    const factsCandidate = getActualIntervalsForAnalysis(
      withStreams,
      null,
      analysisRefs(THRESHOLD_PACE)
    )
    expect(factsCandidate).toHaveLength(result.intervals.length)
    expect(factsCandidate.map((i) => [i.startIndex, i.endIndex])).toEqual(
      result.intervals.map((i: any) => [i.start_index, i.end_index])
    )
  })

  it.each(['VirtualRun', 'TrailRun', 'Treadmill'])(
    'resolves %s through getWorkoutFamily and segments it as a run',
    async (type) => {
      const { time, velocity, watts } = buildRunStreams()
      mountWorkout({
        type,
        streams: { time, velocity, watts },
        thresholdPace: THRESHOLD_PACE
      })

      const result = await (await getHandler())(event() as any)

      // The endpoint's old `type === 'Run' || type === 'Swim'` string match reached none
      // of these, so they fell through to watts.
      expect(result.detectionMetric).toBe('pace')
    }
  )

  it('skips a ragged stream instead of attempting it, and falls through to the next metric', async () => {
    // A watts stream five samples shorter than the time stream. `detectIntervals` rejects
    // mismatched arrays outright, so the endpoint used to report `detectionMetric: 'power'`
    // with zero intervals while the facts layer skipped watts and detected on HR.
    const time: number[] = []
    const hr: number[] = []
    for (const segment of RUN_SEGMENTS) {
      for (let second = 0; second < segment.seconds; second++) {
        time.push(time.length)
        hr.push(segment.type === 'WORK' ? 168 : 118)
      }
    }
    const watts = new Array(time.length - 5).fill(200)

    const withStreams = mountWorkout({ type: 'Ride', streams: { time, watts, heartrate: hr } })

    const result = await (await getHandler())(event({ debug: 'true' }) as any)

    expect(result.detectionMetric).toBe('heartrate')
    expect(result.intervals.length).toBeGreaterThan(0)

    const factsCandidate = getActualIntervalsForAnalysis(withStreams, null, analysisRefs())
    expect(factsCandidate).toHaveLength(result.intervals.length)
    expect(factsCandidate.map((i) => [i.startIndex, i.endIndex])).toEqual(
      result.intervals.map((i: any) => [i.start_index, i.end_index])
    )
  })

  it('runs the plan through toDetectionPlannedSteps: duration_s aliases and the RECOVERY -> WORK promotion (CW-435)', async () => {
    // The endpoint used to hand `structuredWorkout.steps` to the engine raw. The engine
    // reads only `durationSeconds`/`duration`, so a plan written with `duration_s` gave it
    // no usable durations at all and plan-guided segmentation never fired; and a RECOVERY
    // step prescribed at 240 W against a 250 W FTP stayed labelled RECOVERY instead of
    // being promoted to WORK (CW-402).
    const PLAN = [
      { type: 'WARMUP', duration_s: 600, power: { value: 140, units: 'w' } },
      { type: 'WORK', duration_s: 300, power: { value: 265, units: 'w' } },
      { type: 'RECOVERY', duration_s: 300, power: { value: 240, units: 'w' } },
      { type: 'WORK', duration_s: 300, power: { value: 265, units: 'w' } },
      { type: 'COOLDOWN', duration_s: 300, power: { value: 120, units: 'w' } }
    ]

    const time: number[] = []
    const watts: number[] = []
    for (const step of PLAN) {
      for (let second = 0; second < step.duration_s; second++) {
        time.push(time.length)
        watts.push(step.power.value)
      }
    }

    mountWorkout({
      type: 'Ride',
      streams: { time, watts },
      structuredWorkout: { steps: PLAN }
    })

    const result = await (await getHandler())(event({ debug: 'true' }) as any)

    // Plan-guided segmentation fired: one segment per planned step.
    expect(result.intervals).toHaveLength(PLAN.length)
    // ...and the 240 W "recovery" is segmented as work, on the chart as well as in the facts.
    expect(result.intervals[2].type).toBe('WORK')
  })
})

describe('GET /api/workouts/[id]/intervals measurements', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { email: 'a@b.c' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'user-1', ftp: FTP } as any)
  })
  const load = async (query = {}) => (await (await getHandler())(event(query) as any)) as any

  it('shows how long a lap took without its pauses, as the analysis counts it', async () => {
    const time = Array.from({ length: 721 }, (_, i) => i)
    const lap = { type: 'WORK', average_speed: 3 }
    const workout = mountWorkout({
      type: 'TrailRun',
      streams: { time, velocity: time.map(() => 3) },
      laps: [
        { ...lap, start_index: 0, end_index: 361, start_time: 0, end_time: 360, moving_time: 300 },
        { ...lap, start_index: 361, end_index: 721, start_time: 361, end_time: 720 }
      ]
    })

    const { intervals, detectionMetric } = await load()

    expect(detectionMetric).toBe('intervals.icu')
    expect(intervals[0]).toMatchObject({ duration: 360, moving_duration: 300 })
    expect(intervals[1]).not.toHaveProperty('moving_duration')
    expect(getActualIntervalsForAnalysis(workout, null, analysisRefs())[0]!.durationSeconds).toBe(
      300
    )
  })

  it('lists the planned steps in watts and at the samples that recorded them', async () => {
    const time = Array.from({ length: 121 }, (_, i) => i * 5)
    mountWorkout({
      type: 'Ride',
      streams: { time, watts: time.map(() => 200) },
      structuredWorkout: {
        steps: [
          { type: 'Warmup', durationSeconds: 60 },
          {
            reps: 2,
            steps: [
              { type: 'Active', durationSeconds: 60, power: { value: 200, units: 'watts' } },
              { type: 'Rest', durationSeconds: 60, power: { range: { start: 0.4, end: 0.6 } } }
            ]
          },
          { type: 'Active', durationSeconds: 60, power: { value: 90, units: '%' } },
          { type: 'Cooldown', durationSeconds: 3600, power: { value: 0.5 } },
          { type: 'Rest', durationSeconds: 60 }
        ]
      }
    })

    const { audit, chartData } = await load({ debug: 'true' })

    expect(audit.planned.map((step: any) => step.avg_power)).toEqual([
      undefined,
      200,
      125,
      200,
      125,
      225,
      125,
      undefined
    ])
    expect(audit.planned[1]).toMatchObject({
      start_time: 60,
      end_time: 120,
      start_index: 12,
      end_index: 23
    })
    expect(audit.planned.at(-1)).toMatchObject({ start_index: null, end_index: null })
    expect(chartData.plannedPower.slice(10, 14)).toEqual([null, null, 200, 200])
  })

  it('counts the depletion from the reserve of the workout', async () => {
    const time = Array.from({ length: 600 }, (_, i) => i)
    const streams = { time, watts: time.map(() => 150) }
    const workout = mountWorkout({ type: 'Ride', streams })
    vi.mocked(attachStreamToWorkout).mockResolvedValue({ ...workout, wPrime: 15000 } as any)

    expect((await load()).advanced.wPrime).toMatchObject({ capacity: 15000, maxDepletion: 0 })
  })

  it('draws the average of the samples between two points', async () => {
    const time = Array.from({ length: 1000 }, (_, i) => i)
    mountWorkout({
      type: 'Ride',
      streams: { time, watts: time.map((t) => (t % 2 ? 300 : 100)) }
    })

    expect(new Set((await load()).chartData.power)).toEqual(new Set([200]))
  })

  it.each([
    ['is empty', () => []],
    ['holds only zeros', (time: number[]) => time.map(() => 0)]
  ])('leaves the pace chart empty when the speed stream %s', async (_name, velocity) => {
    const time = Array.from({ length: 1000 }, (_, i) => i)
    mountWorkout({
      type: 'Ride',
      streams: { time, heartrate: time.map(() => 140), velocity: velocity(time) }
    })

    const { chartData } = await load()
    expect(chartData.pace).toEqual([])
    expect(chartData.heartrate).toHaveLength(500)
  })

  it('keeps an effort of a 12-hour ride at its time', async () => {
    const time = Array.from({ length: 43_200 }, (_, i) => i)
    const start = 20_000
    mountWorkout({
      type: 'Ride',
      streams: { time, watts: time.map((t) => (t >= start ? 300 : 100)) }
    })

    const { chartData, sampleRate } = await load()
    const above = chartData.power.findIndex((watts: number) => watts > 100)
    const [low, high] = [chartData.power[above - 1], chartData.power[above]]
    // Where the drawn line passes 200 W
    const crossing = chartData.time[above - 1] + ((200 - low) / (high - low)) * sampleRate
    expect(Math.abs(crossing - start)).toBeLessThan(sampleRate / 4)
  })
})

describe('GET /api/workouts/[id]/intervals threshold of runs (CW-1406)', () => {
  const read = async (workout: object, profile: object) => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { email: 'a@b.c' } } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'user-1', ftp: FTP } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(profile as any)
    vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({ ftp: FTP } as any)
    const time = Array.from({ length: 1200 }, (_, second) => second)
    const record = { id: 'workout-1', userId: 'user-1', date: new Date(), ftp: null, ...workout }
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(record as any)
    vi.mocked(attachStreamToWorkout).mockResolvedValue({
      ...record,
      // Above the cycling threshold all the time, and an easy run all the same
      streams: { time, watts: time.map(() => 320), cadence: time.map(() => 85) }
    } as any)
    return (await getHandler())(event() as any)
  }
  const general = { ftp: FTP, isDefault: true, types: [] }

  it('leaves out what needs a threshold when a run has none of its own', async () => {
    const { advanced } = await read({ type: 'Run' }, general)
    expect(advanced).toMatchObject({ ftpUsed: null, wPrime: null, quadrants: null, surges: [] })
  })

  it('uses the threshold of a running profile', async () => {
    const own = { ftp: 380, isDefault: false, types: ['Run'], source: 'intervals' }
    const { advanced } = await read({ type: 'Run' }, own)
    expect(advanced!.ftpUsed).toBe(380)
    expect(advanced!.wPrime).not.toBeNull()
  })

  it('keeps the general threshold for rides', async () => {
    const { advanced } = await read({ type: 'Ride' }, general)
    expect(advanced!.ftpUsed).toBe(FTP)
  })
})
