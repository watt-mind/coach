import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { findSportProfile } from '../../../../../shared/sport-family'
import { prisma } from '../../../../../server/utils/db'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import {
  DEFAULT_PEAK_DURATIONS,
  findPeakEfforts
} from '../../../../../server/utils/interval-detection'
import { createUserNotification } from '../../../../../server/utils/notifications'
import { queueThresholdUpdateEmail } from '../../../../../server/utils/workout-insight-email'
import {
  corroborateThresholdEffortWithHr,
  corroborateThresholdEffortWithWorkRate,
  THRESHOLD_PACE_PEAK_DURATION_SEC,
  thresholdDetectionService
} from '../../../../../server/utils/services/thresholdDetectionService'

vi.mock('../../../../../server/utils/db', () => {
  const prisma: any = {
    $transaction: (run: any) => run(prisma),
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn() },
    workout: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    metricHistory: {
      create: vi.fn(),
      createMany: vi.fn(),
      deleteMany: vi.fn()
    },
    recommendation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 }))
    }
  }
  return { prisma }
})

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn(),
    getDefault: vi.fn(),
    getByUserId: vi.fn()
  }
}))

// `interval-detection` is deliberately NOT mocked. It used to be, and the stub
// handed the service a synthetic `{ duration: 2400 }` peak bucket that the real
// `findPeakEfforts` never produced — so threshold pace detection was dead code
// for every athlete while the suite stayed green (CW-405). Driving the service
// with real streams through the real implementation is what keeps the bucket
// the service asks for and the bucket the detector emits from drifting apart.

vi.mock('../../../../../server/utils/notifications', () => ({
  createUserNotification: vi.fn()
}))

vi.mock('../../../../../server/utils/workout-insight-email', () => ({
  queueThresholdUpdateEmail: vi.fn()
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: {
    log: vi.fn(),
    warn: vi.fn()
  }
}))

/** A 1Hz stream: `warmupSec` seconds easy, then `effortSec` seconds steady. */
function steadyEffortStream(options: {
  warmupSec: number
  warmupValue: number
  effortSec: number
  effortValue: number
}) {
  const time: number[] = []
  const values: number[] = []
  for (let t = 0; t <= options.warmupSec + options.effortSec; t++) {
    time.push(t)
    values.push(t <= options.warmupSec ? options.warmupValue : options.effortValue)
  }
  return { time, values }
}

it('detects nothing in a hidden duplicate', async () => {
  const time = Array.from({ length: 1500 }, (_, i) => i)
  const ride = {
    id: 'copy',
    userId: 'user-1',
    type: 'Ride',
    durationSec: 3600,
    user: { ftp: 250 },
    streams: { time, watts: time.map(() => 300) }
  }
  const detect = (isDuplicate: boolean) =>
    thresholdDetectionService.detectThresholdIncreases({ ...ride, isDuplicate }, { dryRun: true })

  expect((await detect(false))?.ftp).toMatchObject({ new: 285, detected: true })
  expect(await detect(true)).toBeNull()
})

/** A run whose best sustained 40 minutes average exactly `velocity` m/s. */
function runWithSustained40mEffort(velocity: number) {
  const { time, values } = steadyEffortStream({
    warmupSec: 300,
    warmupValue: 2.5,
    effortSec: THRESHOLD_PACE_PEAK_DURATION_SEC,
    effortValue: velocity
  })
  return { time, velocity: values }
}

/**
 * The same run, with a heart rate stream that holds `effortHr` over exactly the
 * 40 minutes the pace peak is read from.
 */
function runWithSustained40mEffortAndHr(options: {
  velocity: number
  warmupHr: number
  effortHr: number
}) {
  const { time, velocity } = runWithSustained40mEffort(options.velocity)
  const heartrate = time.map((t) => (t <= 300 ? options.warmupHr : options.effortHr))
  return { time, velocity, heartrate }
}

/**
 * A 1Hz session: 5 minutes easy, then exactly 20 minutes steady — so the real
 * `findPeakEfforts` reads its 20 minute bucket off the effort, not the warmup.
 * Only the channels whose values are supplied are attached, which is how the
 * "no corroborating signal at all" cases are built.
 */
function sessionWith20mEffort(options: {
  warmupHr?: number
  effortHr?: number
  warmupWatts?: number
  effortWatts?: number
  warmupVelocity?: number
  effortVelocity?: number
}) {
  const WARMUP_SEC = 300
  const EFFORT_SEC = 1200

  const time: number[] = []
  for (let t = 0; t <= WARMUP_SEC + EFFORT_SEC; t++) time.push(t)

  const channel = (warmup?: number, effort?: number) =>
    warmup === undefined || effort === undefined
      ? undefined
      : time.map((t) => (t <= WARMUP_SEC ? warmup : effort))

  const streams: Record<string, number[]> = { time }
  const heartrate = channel(options.warmupHr, options.effortHr)
  if (heartrate) streams.heartrate = heartrate
  const watts = channel(options.warmupWatts, options.effortWatts)
  if (watts) streams.watts = watts
  const velocity = channel(options.warmupVelocity, options.effortVelocity)
  if (velocity) streams.velocity = velocity

  return streams
}

/** The metrics one run of the service actually recommended, and logged. */
function recommendedMetrics(): unknown[] {
  return vi
    .mocked(prisma.recommendation.create)
    .mock.calls.map((call) => (call[0] as any)?.data?.metric)
}

function loggedMetrics(): unknown[] {
  return vi
    .mocked(prisma.metricHistory.create)
    .mock.calls.map((call) => (call[0] as any)?.data?.type)
}

describe('thresholdDetectionService', () => {
  // Only recent activities send messages, so the clock stands before the dates of these.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-01-10T00:00:00Z') })
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.recommendation.findMany).mockResolvedValue([])
    vi.mocked(prisma.workout.findFirst).mockResolvedValue({ type: null } as any)
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([])
    vi.mocked(prisma.recommendation.create).mockResolvedValue({ id: 'rec-1' } as any)
    vi.mocked(prisma.metricHistory.create).mockResolvedValue({ id: 'mh-1' } as any)
    vi.mocked(prisma.metricHistory.createMany).mockResolvedValue({ count: 0 } as any)
  })

  it('asks for a pace bucket the real findPeakEfforts actually produces', () => {
    const { time, velocity } = runWithSustained40mEffort(4)

    // The bucket the service requests is real...
    const requested = findPeakEfforts(time, velocity, 'pace', [
      { sec: THRESHOLD_PACE_PEAK_DURATION_SEC, label: '40m' }
    ])
    expect(requested.find((p) => p.duration === THRESHOLD_PACE_PEAK_DURATION_SEC)?.value).toBe(4)

    // ...and it stays off the shared default list, so no POWER_40M personal-best
    // type and no extra "40m" row in the UI peaks table appear as a side effect.
    expect(DEFAULT_PEAK_DURATIONS.map((d) => d.sec)).not.toContain(THRESHOLD_PACE_PEAK_DURATION_SEC)
    expect(
      findPeakEfforts(time, velocity, 'pace').find(
        (p) => p.duration === THRESHOLD_PACE_PEAK_DURATION_SEC
      )
    ).toBeUndefined()
  })

  it.each([
    ['writes nothing when the athlete raised the FTP past it meanwhile', 285, null],
    ['compares with the value the athlete has by now', 260, 260]
  ])('%s', async (_name, stored, oldValue) => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ ftp: stored } as any)

    await thresholdDetectionService.createThresholdRecommendation(
      'user-1',
      'workout-1',
      'FTP',
      250,
      266,
      280,
      null,
      new Date('2026-03-01T10:00:00Z'),
      undefined,
      true
    )

    const written = vi.mocked(prisma.recommendation.create).mock.calls
    if (oldValue === null) {
      expect(written).toHaveLength(0)
      expect(prisma.metricHistory.create).not.toHaveBeenCalled()
    } else {
      expect((written[0]![0] as any).data.history).toMatchObject({ oldValue, newValue: 266 })
    }
  })

  it.each([false, true])(
    'targets the cycling FTP profile with reversed rows %s',
    async (reverse) => {
      const rows = [
        { id: 'a', types: ['Ride'], thresholdPace: 3.2 },
        { id: 'b', types: ['Ride'], ftp: 250 }
      ]
      if (reverse) rows.reverse()
      vi.mocked(sportSettingsRepository.getForActivityType).mockImplementationOnce(
        async (_, type) => findSportProfile(rows, type)
      )
      const { time, values } = steadyEffortStream({
        warmupSec: 300,
        warmupValue: 150,
        effortSec: 1200,
        effortValue: 280
      })
      await thresholdDetectionService.detectThresholdIncreases({
        id: 'ride',
        userId: 'user-1',
        type: 'Ride',
        title: 'Threshold Builder',
        durationSec: 3600,
        date: new Date('2025-02-05T10:00:00Z'),
        streams: { watts: values, time },
        user: { ftp: 250 }
      })
      expect(vi.mocked(prisma.recommendation.create).mock.calls[0]?.[0].data.history).toMatchObject(
        {
          sportProfileId: 'b',
          oldValue: 250,
          newValue: 266
        }
      )
    }
  )

  it('logs FTP history on the triggering workout date and stores the sport profile', async () => {
    const workoutDate = new Date('2025-02-05T10:00:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Cycling',
      ftp: 250
    } as any)

    const { time, values } = steadyEffortStream({
      warmupSec: 300,
      warmupValue: 150,
      effortSec: 1200,
      effortValue: 280
    })

    await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-1',
      userId: 'user-1',
      type: 'Ride',
      title: 'Threshold Builder',
      durationSec: 3600,
      date: workoutDate,
      streams: {
        watts: values,
        time
      },
      user: {
        ftp: 250
      }
    })

    expect(prisma.metricHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'FTP',
        value: 266,
        oldValue: 250,
        date: workoutDate,
        sportProfileName: 'Cycling'
      })
    })
    expect(createUserNotification).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        title: 'New Cycling FTP Detected',
        message: expect.stringContaining('Cycling profile FTP increased')
      })
    )
    expect(queueThresholdUpdateEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: 'FTP',
        sportProfileName: 'Cycling'
      })
    )
  })

  it.each(['Triathlon', 'Duathlon', 'Multisport', 'Swimrun', 'Aquabike'])(
    'does not nominate FTP from a whole %s even with its own profile',
    async (type) => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        types: [type],
        ftp: 200
      } as any)
      const time = Array.from({ length: 1500 }, (_, i) => i)
      const result = await thresholdDetectionService.detectThresholdIncreases(
        {
          id: 'race',
          userId: 'u',
          type,
          durationSec: 1500,
          streams: { time, watts: time.map(() => 300) },
          user: { ftp: 200 }
        },
        { dryRun: true }
      )
      expect(result?.ftp).toBeNull()
    }
  )

  it('does not use a swimrun to set the default threshold pace', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      isDefault: true,
      thresholdPace: 1000 / 300
    } as any)
    const result = await thresholdDetectionService.detectThresholdIncreases(
      {
        id: 'race',
        userId: 'u',
        type: 'Swimrun',
        durationSec: 2700,
        streams: runWithSustained40mEffort(4),
        user: {}
      },
      { dryRun: true }
    )
    expect(result?.thresholdPace).toBeNull()
  })

  it.each([
    ['Swimrun', true],
    ['Aquabike', true],
    ['Treadmill', false],
    ['Cycling', false]
  ] as const)(
    'checks the heart rate duration of a 35-minute %s by sport family',
    async (type, expected) => {
      const result = await thresholdDetectionService.detectThresholdIncreases(
        {
          id: 'session',
          userId: 'u',
          type,
          durationSec: 2100,
          streams: sessionWith20mEffort({ warmupHr: 115, effortHr: 168 }),
          user: { lthr: 165 }
        },
        { dryRun: true }
      )
      expect(result?.minDurationMet).toBe(expected)
    }
  )

  it('nominates the Run profile for a pace inherited by TrailRun', async () => {
    const settings = findSportProfile(
      [
        { id: 'trail', name: 'Trail', types: ['TrailRun'], lthr: 165 },
        { id: 'run', name: 'Road', types: ['Run'], thresholdPace: 1000 / 300 }
      ],
      'TrailRun'
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce(settings)
    await thresholdDetectionService.detectThresholdIncreases({
      id: 'trail-1',
      userId: 'user-1',
      type: 'TrailRun',
      title: 'Trail run',
      durationSec: 2700,
      date: new Date('2025-01-10T07:30:00Z'),
      streams: runWithSustained40mEffort(4),
      user: {}
    })
    expect(prisma.recommendation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metric: 'THRESHOLD_PACE',
        history: expect.objectContaining({
          sportProfileId: 'run',
          sportName: 'Road',
          oldValue: 300
        })
      })
    })
  })

  it('detects a threshold pace improvement from a real 40 minute effort', async () => {
    const workoutDate = new Date('2025-01-10T07:30:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Running',
      thresholdPace: 1000 / 300
    } as any)

    const results = await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-2a',
      userId: 'user-1',
      type: 'Run',
      title: 'Threshold Run',
      durationSec: 2700,
      date: workoutDate,
      streams: runWithSustained40mEffort(4),
      user: {}
    })

    // 4 m/s sustained for 40 minutes is 250 s/km, comfortably faster than the
    // athlete's stored 300 s/km threshold pace.
    expect(results?.thresholdPace?.detected).toBe(true)
    expect(results?.thresholdPace?.old).toBe(300)
    expect(results?.thresholdPace?.new).toBeCloseTo(250, 5)
    expect(prisma.recommendation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ metric: 'THRESHOLD_PACE' })
    })
  })

  it('does not detect a threshold pace when no 40 minute effort exists', async () => {
    const workoutDate = new Date('2025-01-11T07:30:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Running',
      thresholdPace: 1000 / 300
    } as any)

    // A brisk 35 minute run: fast enough to beat the stored threshold pace, but
    // too short to hold a 40 minute effort.
    const { time, values } = steadyEffortStream({
      warmupSec: 300,
      warmupValue: 2.5,
      effortSec: 1800,
      effortValue: 4.5
    })

    const results = await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-2b',
      userId: 'user-1',
      type: 'Run',
      title: 'Short Tempo',
      durationSec: 2100,
      date: workoutDate,
      streams: { time, velocity: values },
      user: {}
    })

    expect(results?.thresholdPace).toBeNull()
    expect(prisma.recommendation.create).not.toHaveBeenCalled()
    expect(prisma.metricHistory.create).not.toHaveBeenCalled()
  })

  it('reports no improvement when the 40 minute effort is slower than the stored pace', async () => {
    const workoutDate = new Date('2025-01-12T07:30:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Running',
      thresholdPace: 1000 / 240
    } as any)

    // 3.2 m/s over 40 minutes is 312.5 s/km, slower than the stored 240 s/km.
    const results = await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-2c',
      userId: 'user-1',
      type: 'Run',
      title: 'Easy Long Run',
      durationSec: 2700,
      date: workoutDate,
      streams: runWithSustained40mEffort(3.2),
      user: {}
    })

    expect(results?.thresholdPace?.detected).toBe(false)
    expect(prisma.recommendation.create).not.toHaveBeenCalled()
  })

  // The athlete with no stored threshold pace has nothing for the 2 s/km
  // improvement test to compare against, so before CW-413 any 40 minute stretch
  // — including the steady middle of a long easy run — nominated a threshold
  // pace. That value then feeds interval detection's pace work bar
  // (0.8 x thresholdPace), so a too-slow nomination pushes recovery jogs back
  // into WORK. The first nomination now has to be corroborated by heart rate.
  describe('first threshold pace nomination (athlete has none)', () => {
    it('does not nominate one from a long easy run', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Running',
        lthr: 170
      } as any)

      // 3 m/s for 40 minutes is 333 s/km at 132 bpm — 78% of LTHR, an easy
      // aerobic heart rate nowhere near the Z4 band floor (159 bpm).
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-6',
        userId: 'user-1',
        type: 'Run',
        title: 'Long Easy Run',
        durationSec: 5400,
        date: new Date('2025-03-01T07:30:00Z'),
        streams: runWithSustained40mEffortAndHr({ velocity: 3, warmupHr: 110, effortHr: 132 }),
        user: {}
      })

      expect(results?.thresholdPace?.detected).toBe(false)
      expect(results?.thresholdPace?.old).toBe(0)
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
      expect(prisma.metricHistory.create).not.toHaveBeenCalled()
    })

    it('nominates one from a sustained 40 minute effort at threshold heart rate', async () => {
      const workoutDate = new Date('2025-03-02T07:30:00Z')

      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Running',
        lthr: 170
      } as any)

      // 4 m/s for 40 minutes is 250 s/km at 168 bpm — 99% of LTHR, comfortably
      // inside the Z4 threshold band.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-7',
        userId: 'user-1',
        type: 'Run',
        title: 'Threshold Test',
        durationSec: 3000,
        date: workoutDate,
        streams: runWithSustained40mEffortAndHr({ velocity: 4, warmupHr: 120, effortHr: 168 }),
        user: {}
      })

      expect(results?.thresholdPace?.detected).toBe(true)
      expect(results?.thresholdPace?.new).toBeCloseTo(250, 5)
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ metric: 'THRESHOLD_PACE' })
      })
    })

    it('does not nominate one when the run carries no heart rate stream', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Running',
        lthr: 170
      } as any)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-8',
        userId: 'user-1',
        type: 'Run',
        title: 'Unstrapped Run',
        durationSec: 3000,
        date: new Date('2025-03-03T07:30:00Z'),
        streams: runWithSustained40mEffort(4),
        user: {}
      })

      expect(results?.thresholdPace?.detected).toBe(false)
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
    })

    it('does not nominate one when the athlete has no LTHR or max HR reference', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Running'
      } as any)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-9',
        userId: 'user-1',
        type: 'Run',
        title: 'Hard Run, No Profile',
        durationSec: 3000,
        date: new Date('2025-03-04T07:30:00Z'),
        streams: runWithSustained40mEffortAndHr({ velocity: 4, warmupHr: 120, effortHr: 168 }),
        user: {}
      })

      expect(results?.thresholdPace?.detected).toBe(false)
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
    })

    it('leaves the improvement path ungated for an athlete who already has a pace', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Running',
        lthr: 170,
        thresholdPace: 1000 / 300
      } as any)

      // Easy heart rate, but 250 s/km beats the stored 300 s/km by far more than
      // 2 s/km. Holding 40 minutes faster than a known threshold pace is its own
      // evidence, so the HR gate deliberately does not apply here.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-10',
        userId: 'user-1',
        type: 'Run',
        title: 'Steady Run',
        durationSec: 3000,
        date: new Date('2025-03-05T07:30:00Z'),
        streams: runWithSustained40mEffortAndHr({ velocity: 4, warmupHr: 110, effortHr: 130 }),
        user: {}
      })

      expect(results?.thresholdPace?.detected).toBe(true)
      expect(results?.thresholdPace?.old).toBe(300)
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ metric: 'THRESHOLD_PACE' })
      })
    })
  })

  // Before CW-420 both branches required the athlete's CURRENT value to be
  // truthy, so an athlete who had never configured an FTP or an LTHR got no
  // first detection, ever — silently. Enabling it naively would have been the
  // CW-413 bug inverted: the 0.95 coefficient cannot tell a maximal 20 minutes
  // from the strongest 20 minutes of an easy session, and a first nomination has
  // nothing to beat. Each metric now needs corroboration on an axis it is not
  // itself derived from.
  it.each([
    ['nothing without a profile of its own', { isDefault: true, ftp: 200, lthr: 170 }, null],
    ['nothing in a profile that rides share', { types: ['Ride', 'Run'], ftp: 200 }, null],
    ['its own profile', { name: 'Running', ftp: 260, lthr: 170 }, { old: 260, new: 266 }],
    ['its own profile without an FTP', { name: 'Running', lthr: 170 }, { old: 0, new: 266 }]
  ])('compares the power of a run with %s (CW-1406)', async (_name, profile, expected) => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(profile as any)
    const results = await thresholdDetectionService.detectThresholdIncreases({
      id: 'run-with-power',
      userId: 'user-1',
      type: 'Run',
      title: 'Run',
      durationSec: 3600,
      date: new Date('2025-04-01T06:00:00Z'),
      streams: sessionWith20mEffort({
        warmupHr: 115,
        effortHr: 168,
        warmupWatts: 150,
        effortWatts: 280
      }),
      user: { ftp: 200 }
    })
    if (expected) expect(results?.ftp).toMatchObject({ ...expected, detected: true })
    else expect(results?.ftp).toBeNull()
  })

  describe('first FTP nomination (athlete has none)', () => {
    it('nominates one from a 20 minute effort held in the threshold heart rate band', async () => {
      const workoutDate = new Date('2025-04-01T06:00:00Z')

      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        lthr: 170
      } as any)

      // 280W held for 20 minutes at 168 bpm — 99% of LTHR, well inside the Z4
      // band (floor 159 bpm).
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-ftp-first',
        userId: 'user-1',
        type: 'Ride',
        title: 'FTP Test',
        durationSec: 3600,
        date: workoutDate,
        streams: sessionWith20mEffort({
          warmupHr: 115,
          effortHr: 168,
          warmupWatts: 150,
          effortWatts: 280
        }),
        user: {}
      })

      expect(results?.ftp).toMatchObject({ old: 0, new: 266, detected: true })
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          metric: 'FTP',
          description: 'We detected your Cycling FTP: 266W.'
        })
      })
      expect(createUserNotification).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          message: 'We detected your Cycling profile FTP: 266W, based on "FTP Test".'
        })
      )
    })

    it('does not nominate one from an easy 20 minute segment', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        lthr: 170
      } as any)

      // The same 280W block, but at 130 bpm — 76% of LTHR, an easy aerobic heart
      // rate nowhere near the Z4 floor. Nothing about this was maximal.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-ftp-easy',
        userId: 'user-1',
        type: 'Ride',
        title: 'Endurance Ride',
        durationSec: 3600,
        date: new Date('2025-04-02T06:00:00Z'),
        streams: sessionWith20mEffort({
          warmupHr: 105,
          effortHr: 130,
          warmupWatts: 150,
          effortWatts: 280
        }),
        user: {}
      })

      expect(results?.ftp).toMatchObject({ old: 0, new: 266, detected: false })
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
      expect(prisma.metricHistory.create).not.toHaveBeenCalled()
    })

    it('does not nominate one when the ride carries no heart rate stream', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        lthr: 170
      } as any)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-ftp-nostrap',
        userId: 'user-1',
        type: 'Ride',
        title: 'Unstrapped Ride',
        durationSec: 3600,
        date: new Date('2025-04-03T06:00:00Z'),
        streams: sessionWith20mEffort({ warmupWatts: 150, effortWatts: 280 }),
        user: {}
      })

      expect(results?.ftp?.detected).toBe(false)
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
    })

    it('does not nominate one when the athlete has no LTHR or max HR reference', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-ftp-noref',
        userId: 'user-1',
        type: 'Ride',
        title: 'Hard Ride, No Profile',
        durationSec: 3600,
        date: new Date('2025-04-04T06:00:00Z'),
        streams: sessionWith20mEffort({
          warmupHr: 115,
          effortHr: 168,
          warmupWatts: 150,
          effortWatts: 280
        }),
        user: {}
      })

      expect(results?.ftp?.detected).toBe(false)
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
    })

    it('leaves the improvement path ungated for an athlete who already has an FTP', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 250,
        lthr: 170
      } as any)

      // Easy heart rate, but 266W beats the stored 250W. Twenty minutes above a
      // known FTP is its own evidence, so the HR gate deliberately does not apply.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-ftp-improve',
        userId: 'user-1',
        type: 'Ride',
        title: 'Steady Ride',
        durationSec: 3600,
        date: new Date('2025-04-05T06:00:00Z'),
        streams: sessionWith20mEffort({
          warmupHr: 105,
          effortHr: 130,
          warmupWatts: 150,
          effortWatts: 280
        }),
        user: {}
      })

      expect(results?.ftp).toMatchObject({ old: 250, new: 266, detected: true })
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          metric: 'FTP',
          description: 'Your Cycling FTP has increased from 250W to 266W.'
        })
      })
      expect(createUserNotification).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          message: expect.stringContaining('Cycling profile FTP increased to 266W (previous: 250W)')
        })
      )
    })
  })

  // LTHR cannot be corroborated by heart rate — the window would be both the
  // claim and its own evidence — so it is corroborated on a work-rate axis
  // instead: power against the stored FTP, or pace against the stored threshold
  // pace. With neither, there is no nomination.
  describe('first LTHR nomination (athlete has none)', () => {
    it('nominates one when the 20 minute peak coincides with threshold power', async () => {
      const workoutDate = new Date('2025-05-01T06:00:00Z')

      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 250
      } as any)

      // 260W over the same 20 minutes is above the Z4 power floor (226W), so the
      // 180 bpm was earned. 260W is below the stored FTP, so this test isolates
      // the LTHR branch.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-first',
        userId: 'user-1',
        type: 'Ride',
        title: 'Threshold Intervals',
        durationSec: 3600,
        date: workoutDate,
        streams: sessionWith20mEffort({
          warmupHr: 115,
          effortHr: 180,
          warmupWatts: 150,
          effortWatts: 260
        }),
        user: {}
      })

      expect(results?.lthr).toMatchObject({ old: 0, new: 171, detected: true })
      expect(results?.ftp?.detected).toBe(false)
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          metric: 'LTHR',
          description: 'We detected your Cycling LTHR: 171 bpm.'
        })
      })
      expect(createUserNotification).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          message:
            'We detected your Cycling profile threshold heart rate: 171 bpm, based on "Threshold Intervals".'
        })
      )
    })

    it('does not nominate one from artifact-flagged heart rate telemetry', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 250
      } as any)

      const streams = sessionWith20mEffort({
        warmupHr: 115,
        effortHr: 180,
        warmupWatts: 150,
        effortWatts: 260
      })
      streams.heartrate!.fill(250, 100, 200)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-artifact',
        userId: 'user-1',
        type: 'Ride',
        title: 'Noisy Strap',
        durationSec: 3600,
        date: new Date('2025-05-01T06:00:00Z'),
        streams,
        user: {}
      })

      expect(results?.lthr?.detected).toBe(false)
      expect(recommendedMetrics()).not.toContain('LTHR')
    })

    it('nominates one when the 20 minute peak coincides with threshold pace', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Running',
        thresholdPace: 1000 / 300
      } as any)

      // 4 m/s clears the Z4 pace floor (0.95 x 3.33 m/s threshold speed). The
      // effort is only 20 minutes, so no 40 minute pace bucket exists and the
      // threshold-pace branch stays out of this.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-pace',
        userId: 'user-1',
        type: 'Run',
        title: 'Tempo Run',
        durationSec: 3000,
        date: new Date('2025-05-02T06:00:00Z'),
        streams: sessionWith20mEffort({
          warmupHr: 115,
          effortHr: 172,
          warmupVelocity: 2.5,
          effortVelocity: 4
        }),
        user: {}
      })

      expect(results?.lthr).toMatchObject({ old: 0, new: 163, detected: true })
      expect(results?.thresholdPace).toBeNull()
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ metric: 'LTHR' })
      })
    })

    it('does not nominate one from an easy 20 minute segment', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 250
      } as any)

      // 150W is Z2 endurance for a 250W athlete — the highest 20 minutes of an
      // easy ride, and nothing the 142 bpm can be read as a threshold from.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-easy',
        userId: 'user-1',
        type: 'Ride',
        title: 'Recovery Spin',
        durationSec: 3600,
        date: new Date('2025-05-03T06:00:00Z'),
        streams: sessionWith20mEffort({
          warmupHr: 105,
          effortHr: 142,
          warmupWatts: 120,
          effortWatts: 150
        }),
        user: {}
      })

      expect(results?.lthr).toMatchObject({ old: 0, detected: false })
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
      expect(prisma.metricHistory.create).not.toHaveBeenCalled()
    })

    it('does not nominate one when there is no power or pace axis to corroborate with', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      // Heart rate only, and no stored FTP or threshold pace to measure any work
      // rate against. Prefer no recommendation over a weak one.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-noaxis',
        userId: 'user-1',
        type: 'Ride',
        title: 'Strap Only',
        durationSec: 3600,
        date: new Date('2025-05-04T06:00:00Z'),
        streams: sessionWith20mEffort({ warmupHr: 115, effortHr: 180 }),
        user: {}
      })

      expect(results?.lthr).toMatchObject({ old: 0, new: 171, detected: false })
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
    })

    it('does not nominate one when the athlete has a stored FTP but the ride has no power', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 250
      } as any)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-nopower',
        userId: 'user-1',
        type: 'Ride',
        title: 'No Power Meter',
        durationSec: 3600,
        date: new Date('2025-05-05T06:00:00Z'),
        streams: sessionWith20mEffort({ warmupHr: 115, effortHr: 180 }),
        user: {}
      })

      expect(results?.lthr?.detected).toBe(false)
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
    })

    it('leaves the improvement path ungated for an athlete who already has an LTHR', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        lthr: 160
      } as any)

      // No power and no pace at all, so the work-rate gate could not pass if it
      // applied. Beating a known LTHR over 20 minutes is its own evidence.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-improve',
        userId: 'user-1',
        type: 'Ride',
        title: 'Hard Group Ride',
        durationSec: 3600,
        date: new Date('2025-05-06T06:00:00Z'),
        streams: sessionWith20mEffort({ warmupHr: 115, effortHr: 180 }),
        user: {}
      })

      expect(results?.lthr).toMatchObject({ old: 160, new: 171, detected: true })
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          metric: 'LTHR',
          description: 'Your Cycling LTHR has increased from 160 to 171 bpm.'
        })
      })
      expect(createUserNotification).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          message: expect.stringContaining(
            'threshold heart rate increased to 171 bpm (previous: 160 bpm)'
          )
        })
      )
    })

    it('still respects the minimum workout duration on a first nomination', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 250
      } as any)

      // Corroborated by power, but a 40 minute ride is under the 50 minute bar
      // the LTHR branch has always applied.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-short',
        userId: 'user-1',
        type: 'Ride',
        title: 'Short Session',
        durationSec: 2400,
        date: new Date('2025-05-07T06:00:00Z'),
        streams: sessionWith20mEffort({
          warmupHr: 115,
          effortHr: 180,
          warmupWatts: 150,
          effortWatts: 260
        }),
        user: {}
      })

      expect(results?.minDurationMet).toBe(false)
      expect(results?.lthr?.detected).toBe(false)
      expect(prisma.recommendation.create).not.toHaveBeenCalled()
    })
  })

  // Max HR was the third branch guarded by `currentMaxHr &&`, so an athlete with
  // no stored max HR never received a first detection (CW-446). It is fixed
  // without the effort *corroboration* LTHR and FTP needed — a max HR is
  // observed, not inferred — but a first nomination still has to clear two
  // gates: the telemetry has to be trustworthy (CW-395), and the session peak
  // has to be near-maximal, because what a stream observes is the maximum of one
  // session and only a near-maximal session makes that the athlete's maximum.
  //
  // A 40 year old's age-predicted max is 180 bpm, so the floor these fixtures
  // are measured against is 162 bpm.
  describe('first max HR nomination (athlete has none)', () => {
    /** A flat 1Hz heart rate stream, with artifacts spliced in by timestamp. */
    function flatHrSession(options: {
      sec: number
      bpm: number
      artifacts?: Record<number, number>
    }) {
      const time: number[] = []
      const heartrate: number[] = []
      for (let t = 0; t <= options.sec; t++) {
        time.push(t)
        heartrate.push(options.artifacts?.[t] ?? options.bpm)
      }
      return { time, heartrate }
    }

    /**
     * A date of birth that makes the athlete exactly `years` old today. Derived
     * from the clock rather than hard-coded, because `calculateAge` reads the
     * current date and a fixed date of birth would drift into a different age —
     * and a different floor — as the suite ages.
     */
    function dobForAge(years: number) {
      const dob = new Date()
      dob.setFullYear(dob.getFullYear() - years)
      // A day clear of the birthday, so a leap year cannot round the age down.
      dob.setDate(dob.getDate() - 1)
      return dob
    }

    it('nominates one from a clean, near-maximal heart rate stream', async () => {
      const workoutDate = new Date('2025-06-01T06:00:00Z')

      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      // The 115 -> 178 bpm step into the effort is far faster than any real
      // heart rate ramps, but it is then *held*, so it is a hard interval and
      // not an artifact. 178 also clears the 162 bpm floor comfortably, which is
      // what makes it evidence of a maximum rather than of one hard session.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-first',
        userId: 'user-1',
        type: 'Ride',
        title: 'Hill Repeats',
        durationSec: 1800,
        date: workoutDate,
        streams: sessionWith20mEffort({ warmupHr: 115, effortHr: 178 }),
        user: { dob: dobForAge(40) }
      })

      expect(results?.maxHr).toMatchObject({ old: 0, new: 178, detected: true })
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          metric: 'MAX_HR',
          description: 'We detected your max heart rate: 178 bpm.'
        })
      })
      expect(createUserNotification).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          title: 'New Max Heart Rate Detected (Cycling)',
          message:
            'We detected your Cycling profile max heart rate: 178 bpm, based on "Hill Repeats".'
        })
      )
      // Nothing is written to the athlete's profile or sport settings; the
      // recommendation is theirs to confirm.
      expect(prisma.metricHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ type: 'MAX_HR', value: 178, oldValue: 0 })
      })
    })

    it('does not nominate one from artifact-flagged heart rate telemetry', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      // 100 of 1801 samples read 250 bpm — dry-electrode strap static. That is
      // 5.5% of the stream, past CW-395's unusable ratio, so `getHrStats` marks
      // the telemetry untrustworthy and no max HR is nominated at all: not the
      // 250, and not the 165 the rest of the stream held either.
      const artifacts: Record<number, number> = {}
      for (let t = 100; t < 200; t++) artifacts[t] = 250

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-artifact',
        userId: 'user-1',
        type: 'Ride',
        title: 'Noisy Strap',
        durationSec: 1800,
        date: new Date('2025-06-02T06:00:00Z'),
        streams: flatHrSession({ sec: 1800, bpm: 165, artifacts }),
        user: { dob: dobForAge(40) }
      })

      expect(results?.maxHr).toBeNull()
      expect(recommendedMetrics()).not.toContain('MAX_HR')
      expect(loggedMetrics()).not.toContain('MAX_HR')
    })

    it('does not nominate an out-of-band spike the stream is otherwise clean around', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      // One 240 bpm sample in half an hour moves no ratio in `getHrStats` past
      // its threshold, so the stream stays usable — which is exactly why the
      // nominated value cannot be the raw `Math.max`.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-spike',
        userId: 'user-1',
        type: 'Ride',
        title: 'One Bad Sample',
        durationSec: 1800,
        date: new Date('2025-06-03T06:00:00Z'),
        streams: flatHrSession({ sec: 1800, bpm: 165, artifacts: { 900: 240 } }),
        user: { dob: dobForAge(40) }
      })

      expect(results?.maxHr).toMatchObject({ old: 0, new: 165, detected: true })
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          metric: 'MAX_HR',
          description: 'We detected your max heart rate: 165 bpm.'
        })
      })
    })

    it('does not nominate an isolated in-band spike either', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      // 205 bpm is inside the plausible band, so the band alone would take it.
      // The stream jumps to it and straight back off it at 40 bpm/s, which is
      // the rate-of-change rule CW-395 already counts corruption by.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-inband-spike',
        userId: 'user-1',
        type: 'Ride',
        title: 'Cadence Lock-On',
        durationSec: 1800,
        date: new Date('2025-06-04T06:00:00Z'),
        streams: flatHrSession({ sec: 1800, bpm: 165, artifacts: { 900: 205 } }),
        user: { dob: dobForAge(40) }
      })

      expect(results?.maxHr).toMatchObject({ old: 0, new: 165, detected: true })
    })

    // The case this gate exists for. Before it, a recovery spin's peak was
    // nominated and the copy asserted it as "your max heart rate" — an athlete
    // with no reason to doubt it would confirm zones computed from 142 bpm, and
    // since CW-383 that number also sets interval detection's work bar.
    it('does not nominate a peak that never came near a maximal effort', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      // Clean telemetry, nothing artifact-flagged, nothing spiky — the stream is
      // beyond reproach. It is the *session* that is not evidence: 142 bpm is
      // 79% of a 40 year old's age-predicted maximum, an easy aerobic ride.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-easy',
        userId: 'user-1',
        type: 'Ride',
        title: 'Recovery Spin',
        durationSec: 1800,
        date: new Date('2025-06-05T06:00:00Z'),
        streams: flatHrSession({ sec: 1800, bpm: 142 }),
        user: { dob: dobForAge(40) }
      })

      expect(results?.maxHr).toBeNull()
      expect(recommendedMetrics()).not.toContain('MAX_HR')
      expect(loggedMetrics()).not.toContain('MAX_HR')
      expect(createUserNotification).not.toHaveBeenCalled()
    })

    it('does not nominate one when the athlete has no date of birth', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling'
      } as any)

      // The same session that nominates 178 bpm for a 40 year old. Without a
      // date of birth there is no reference the floor can be built from that is
      // not derived from the athlete's own heart rate — and a reference derived
      // from their heart rate would be vouching for the number with itself. No
      // reference, no nomination.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-no-dob',
        userId: 'user-1',
        type: 'Ride',
        title: 'Hill Repeats',
        durationSec: 1800,
        date: new Date('2025-06-06T06:00:00Z'),
        streams: sessionWith20mEffort({ warmupHr: 115, effortHr: 178 }),
        user: {}
      })

      expect(results?.maxHr).toBeNull()
      expect(recommendedMetrics()).not.toContain('MAX_HR')
    })

    it('raises a stored max HR on a genuine higher sustained maximum', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        maxHr: 180
      } as any)

      // No date of birth: the near-maximal floor applies to first nominations
      // only, because here there is a stored value to beat.
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-improve',
        userId: 'user-1',
        type: 'Ride',
        title: 'Race Day',
        durationSec: 1800,
        date: new Date('2025-06-05T06:00:00Z'),
        streams: flatHrSession({ sec: 1800, bpm: 191 }),
        user: { maxHr: 180 }
      })

      expect(results?.maxHr).toMatchObject({ old: 180, new: 191, detected: true })
      expect(prisma.recommendation.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          metric: 'MAX_HR',
          description: 'We detected a new max heart rate of 191 bpm (previous: 180 bpm).'
        })
      })
      expect(createUserNotification).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          message:
            'We detected a new peak heart rate of 191 bpm for your Cycling profile during "Race Day".'
        })
      )
    })

    it('still reports no improvement when the session did not beat the stored max HR', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        maxHr: 190
      } as any)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-no-improve',
        userId: 'user-1',
        type: 'Ride',
        title: 'Endurance Ride',
        durationSec: 1800,
        date: new Date('2025-06-06T06:00:00Z'),
        streams: flatHrSession({ sec: 1800, bpm: 165 }),
        user: { maxHr: 190 }
      })

      expect(results?.maxHr).toBeNull()
      expect(recommendedMetrics()).not.toContain('MAX_HR')
    })

    const strapStatic = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [600 + i, 250]))

    it.each([
      ['artifact-flagged telemetry', strapStatic],
      ['an out-of-band spike', { 900: 240 }],
      ['an isolated in-band spike', { 900: 225 }]
    ])('does not raise a stored max HR from %s', async (_label, artifacts) => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        maxHr: 180
      } as any)

      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-maxhr-spike',
        userId: 'user-1',
        type: 'Ride',
        title: 'Noisy Strap',
        durationSec: 1800,
        date: new Date('2025-06-07T06:00:00Z'),
        maxHr: 240,
        streams: flatHrSession({ sec: 1800, bpm: 165, artifacts }),
        user: {}
      })

      expect(results?.maxHr).toBeNull()
      expect(recommendedMetrics()).not.toContain('MAX_HR')
    })

    it('does not raise a stored LTHR from artifact-flagged telemetry', async () => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        lthr: 170
      } as any)

      // Spread out, so that 20 minutes remain without the static: 185 * 0.95 is above the stored 170
      const scattered = Object.fromEntries(Array.from({ length: 180 }, (_, n) => [n * 10, 250]))
      const results = await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-lthr-artifact',
        userId: 'user-1',
        type: 'Ride',
        title: 'Noisy Strap',
        durationSec: 3600,
        date: new Date('2025-06-08T06:00:00Z'),
        streams: flatHrSession({ sec: 1800, bpm: 185, artifacts: scattered }),
        user: {}
      })

      expect(results?.lthr).toMatchObject({ old: 170, detected: false })
      expect(recommendedMetrics()).not.toContain('LTHR')
    })
  })

  describe('corroborateThresholdEffortWithWorkRate', () => {
    const times = Array.from({ length: 601 }, (_, i) => i)

    it('accepts a window ridden above the Z4 power floor', () => {
      expect(
        corroborateThresholdEffortWithWorkRate({
          times,
          watts: times.map(() => 240),
          startSec: 0,
          endSec: 600,
          ftp: 250
        })
      ).toMatchObject({ corroborated: true, reason: 'in_threshold_band', axis: 'power' })
    })

    it('rejects a window ridden below the Z4 power floor', () => {
      expect(
        corroborateThresholdEffortWithWorkRate({
          times,
          watts: times.map(() => 180),
          startSec: 0,
          endSec: 600,
          ftp: 250
        })
      ).toMatchObject({ corroborated: false, reason: 'below_threshold_band', axis: 'power' })
    })

    it('falls back to the pace axis when there is no power to read', () => {
      expect(
        corroborateThresholdEffortWithWorkRate({
          times,
          velocity: times.map(() => 4),
          startSec: 0,
          endSec: 600,
          thresholdPaceSecPerKm: 300
        })
      ).toMatchObject({ corroborated: true, reason: 'in_threshold_band', axis: 'pace' })
    })

    it('reports no axis when neither a stored FTP nor a stored threshold pace exists', () => {
      expect(
        corroborateThresholdEffortWithWorkRate({
          times,
          watts: times.map(() => 300),
          velocity: times.map(() => 5),
          startSec: 0,
          endSec: 600
        })
      ).toMatchObject({ corroborated: false, reason: 'no_corroborating_axis' })
    })

    it('rejects a window whose power mostly dropped out', () => {
      expect(
        corroborateThresholdEffortWithWorkRate({
          times,
          watts: times.map((t) => (t > 480 ? 300 : Number.NaN)),
          startSec: 0,
          endSec: 600,
          ftp: 250
        })
      ).toMatchObject({ corroborated: false, reason: 'insufficient_coverage', axis: 'power' })
    })
  })

  describe('corroborateThresholdEffortWithHr', () => {
    const times = Array.from({ length: 601 }, (_, i) => i)

    it.each([
      { heartrate: times.map(() => 250) },
      { heartrate: times.map((t) => (t % 2 ? 140 : 200)) }
    ])('rejects corrupt threshold evidence', ({ heartrate }) => {
      expect(
        corroborateThresholdEffortWithHr({ times, heartrate, startSec: 0, endSec: 600, lthr: 170 })
          .corroborated
      ).toBe(false)
    })

    it('accepts a clean effort even when the strap failed outside the window', () => {
      const heartrate = times.map((t) => (t >= 100 && t <= 500 ? 165 : 250))
      expect(
        corroborateThresholdEffortWithHr({
          times,
          heartrate,
          startSec: 100,
          endSec: 500,
          lthr: 170
        })
      ).toMatchObject({ corroborated: true, avgHr: 165 })
    })

    it('rejects artifacts concentrated in the effort even when the whole stream looks clean', () => {
      const heartrate = times.map((t) => (t >= 200 && t < 210 ? 250 : 165))
      expect(
        corroborateThresholdEffortWithHr({
          times,
          heartrate,
          startSec: 100,
          endSec: 500,
          lthr: 170
        })
      ).toMatchObject({ corroborated: false, reason: 'hr_artifacts' })
    })

    it('accepts a sustained 20 minute effort recorded every 30 seconds', () => {
      const times = Array.from({ length: 41 }, (_, i) => i * 30)
      const heartrate = times.map((_, i) => (i % 2 ? 155 : 180))
      expect(
        corroborateThresholdEffortWithHr({ times, heartrate, startSec: 0, endSec: 1200, lthr: 170 })
      ).toMatchObject({ corroborated: true })
    })

    it('still rejects artifacts in a sparse effort', () => {
      const times = Array.from({ length: 41 }, (_, i) => i * 30)
      const heartrate = times.map((_, i) => (i === 20 ? 250 : 165))
      expect(
        corroborateThresholdEffortWithHr({ times, heartrate, startSec: 0, endSec: 1200, lthr: 170 })
      ).toMatchObject({ corroborated: false, reason: 'hr_artifacts' })
    })

    it('rejects isolated readings that do not cover the effort', () => {
      expect(
        corroborateThresholdEffortWithHr({
          times: [0, 1200],
          heartrate: [165, 165],
          startSec: 0,
          endSec: 1200,
          lthr: 170
        })
      ).toMatchObject({ corroborated: false })
    })

    it('rejects a window whose heart rate mostly dropped out', () => {
      // 160 bpm where it recorded — but only over a fifth of the window.
      const heartrate = times.map((t) => (t > 480 ? 160 : 0))

      expect(
        corroborateThresholdEffortWithHr({
          times,
          heartrate,
          startSec: 0,
          endSec: 600,
          lthr: 170
        })
      ).toMatchObject({ corroborated: false, reason: 'insufficient_hr_coverage' })
    })

    it('falls back to the max HR band when no LTHR is known', () => {
      const maxHr = 190

      // Z4 for a max-HR athlete starts at 0.8 x max HR (153 bpm).
      expect(
        corroborateThresholdEffortWithHr({
          times,
          heartrate: times.map(() => 165),
          startSec: 0,
          endSec: 600,
          maxHr
        })
      ).toMatchObject({ corroborated: true, reason: 'in_threshold_band' })

      expect(
        corroborateThresholdEffortWithHr({
          times,
          heartrate: times.map(() => 140),
          startSec: 0,
          endSec: 600,
          maxHr
        })
      ).toMatchObject({ corroborated: false, reason: 'below_threshold_band' })
    })
  })

  it('logs running threshold pace history on the workout date', async () => {
    const workoutDate = new Date('2025-01-10T07:30:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Running',
      thresholdPace: 1000 / 260
    } as any)

    await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-2',
      userId: 'user-1',
      type: 'Run',
      title: 'Tempo Run',
      durationSec: 3600,
      date: workoutDate,
      streams: runWithSustained40mEffort(4),
      user: {}
    })

    expect(prisma.metricHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'THRESHOLD_PACE',
        date: workoutDate,
        sportProfileName: 'Running'
      })
    })
  })

  it('formats the threshold pace recommendation in km when the athlete prefers Kilometers', async () => {
    const workoutDate = new Date('2025-01-10T07:30:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Running',
      thresholdPace: 1000 / 260
    } as any)

    await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-3',
      userId: 'user-1',
      type: 'Run',
      title: 'Tempo Run',
      durationSec: 3600,
      date: workoutDate,
      streams: runWithSustained40mEffort(4),
      user: { distanceUnits: 'Kilometers' }
    })

    expect(prisma.recommendation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metric: 'THRESHOLD_PACE',
        description: expect.stringContaining('4:10/km')
      })
    })
  })

  it('formats the threshold pace recommendation in km when distanceUnits is not provided', async () => {
    const workoutDate = new Date('2025-01-10T07:30:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Running',
      thresholdPace: 1000 / 260
    } as any)

    await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-4',
      userId: 'user-1',
      type: 'Run',
      title: 'Tempo Run',
      durationSec: 3600,
      date: workoutDate,
      streams: runWithSustained40mEffort(4),
      user: {}
    })

    expect(prisma.recommendation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metric: 'THRESHOLD_PACE',
        description: expect.stringContaining('4:10/km')
      })
    })
  })

  it('formats the threshold pace recommendation in miles when the athlete prefers Miles', async () => {
    const workoutDate = new Date('2025-01-10T07:30:00Z')

    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      name: 'Running',
      thresholdPace: 1000 / 260
    } as any)

    await thresholdDetectionService.detectThresholdIncreases({
      id: 'workout-5',
      userId: 'user-1',
      type: 'Run',
      title: 'Tempo Run',
      durationSec: 3600,
      date: workoutDate,
      streams: runWithSustained40mEffort(4),
      user: { distanceUnits: 'Miles' }
    })

    expect(prisma.recommendation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        metric: 'THRESHOLD_PACE',
        description: expect.stringContaining('6:42/mi')
      })
    })
  })

  it.each([
    [false, 0],
    [true, 1]
  ])(
    'tells about a new maximum heart rate only when it is recommended: %s (CW-1338)',
    async (isRecommended, notifications) => {
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        id: 'ride',
        name: 'Ride',
        maxHr: 180
      } as any)
      const create = vi
        .spyOn(thresholdDetectionService, 'createThresholdRecommendation')
        .mockResolvedValue(isRecommended)
      const time = Array.from({ length: 600 }, (_, second) => second)

      await thresholdDetectionService.detectThresholdIncreases({
        id: 'workout-1',
        userId: 'user-1',
        type: 'Ride',
        date: new Date('2026-03-01T06:00:00Z'),
        user: {},
        streams: { time, heartrate: time.map(() => 185) }
      })

      expect(create).toHaveBeenCalledWith(
        ...['user-1', 'workout-1', 'MAX_HR', 180, 185],
        ...Array(8).fill(expect.toSatisfy(() => true))
      )
      create.mockRestore()
      expect(createUserNotification).toHaveBeenCalledTimes(notifications)
    }
  )

  it('reads no running pace from a wheelchair recording', async () => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      id: 'default',
      isDefault: true,
      thresholdPace: 3
    } as any)
    const detect = (type: string) =>
      thresholdDetectionService.detectThresholdIncreases(
        {
          id: 'w',
          userId: 'user-1',
          type,
          durationSec: 2700,
          user: {},
          streams: runWithSustained40mEffort(4)
        },
        { dryRun: true }
      )

    expect((await detect('TrailRun'))?.thresholdPace).toMatchObject({ detected: true })
    expect((await detect('WheelchairRun'))?.thresholdPace).toBeNull()
  })

  it('ignores a stronger open one whose activity has another sport by now', async () => {
    const run = { id: 'run', name: 'Run', types: ['Run'] }
    vi.mocked(prisma.recommendation.findMany).mockResolvedValue([
      {
        id: 'open',
        history: { newValue: 200, oldValue: 300, workoutId: 'retagged', sportProfileId: 'run' }
      }
    ] as any)
    vi.mocked(prisma.workout.findFirst).mockImplementation((async ({ where }: any) => ({
      type: where.id === 'retagged' ? 'Wheelchair' : 'Run',
      date: new Date('2026-03-10')
    })) as any)
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([run] as any)

    await expect(
      thresholdDetectionService.createThresholdRecommendation(
        'user-1',
        'run-1',
        'THRESHOLD_PACE',
        300,
        280,
        280,
        'Run',
        new Date('2026-03-01'),
        undefined,
        true,
        undefined,
        'run'
      )
    ).resolves.toBe(true)
  })

  describe('createThresholdRecommendation with one already open', () => {
    const profiles = [
      { id: 'default', name: 'Default', isDefault: true, types: [] },
      { id: 'ride', name: 'Ride', types: ['Ride', 'VirtualRide'] },
      { id: 'run', name: 'Run', types: ['Run'] }
    ]
    const open = {
      ride: { id: 'rec-ride', history: { sportProfileId: 'ride', sportName: 'Ride' } },
      run: { id: 'rec-run', history: { sportProfileId: 'run', sportName: 'Run' } },
      // Stored before the profile id was recorded
      oldRun: { id: 'rec-old-run', history: { sportName: 'Run' } }
    }

    it.each([
      ['a run next to an open ride', 'LTHR', 'run', [open.ride], null],
      ['a ride next to an open run', 'LTHR', 'ride', [open.run], null],
      ['a second run', 'LTHR', 'run', [open.ride, open.run], 'rec-run'],
      ['a run after an older one without a profile id', 'FTP', 'run', [open.oldRun], 'rec-old-run'],
      ['the general value from another profile', 'FTP', 'default', [open.ride], 'rec-ride'],
      ['a maximum heart rate of another sport', 'MAX_HR', 'ride', [open.run], null],
      ['a second maximum heart rate of a run', 'MAX_HR', 'run', [open.ride, open.run], 'rec-run']
    ] as const)('handles %s (CW-1327)', async (_case, metric, profileId, active, updatedId) => {
      vi.mocked(prisma.recommendation.findMany).mockResolvedValue([...active] as any)
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(profiles[0] as any)
      vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue(profiles as any)

      await thresholdDetectionService.createThresholdRecommendation(
        'user-1',
        'workout-1',
        metric,
        160,
        172,
        180,
        profiles.find((profile) => profile.id === profileId)!.name,
        new Date('2026-03-01T06:00:00Z'),
        undefined,
        true,
        undefined,
        profileId
      )

      if (updatedId) {
        expect(prisma.recommendation.create).not.toHaveBeenCalled()
        expect(vi.mocked(prisma.recommendation.updateMany).mock.calls[0]![0].where!.id).toBe(
          updatedId
        )
      } else {
        expect(prisma.recommendation.updateMany).not.toHaveBeenCalled()
        expect(prisma.recommendation.create).toHaveBeenCalledTimes(1)
      }
    })
  })

  describe('repeated and outdated detections (CW-1482)', () => {
    const profile = { id: 'ride', name: 'Ride', isDefault: true, types: ['Ride'], ftp: 200 }
    const time = Array.from({ length: 1500 }, (_, i) => i)
    const detect = (watts = 250) =>
      thresholdDetectionService.detectThresholdIncreases({
        id: 'ride-1',
        userId: 'user-1',
        type: 'Ride',
        date: new Date('2026-03-01T06:00:00Z'),
        durationSec: 3600,
        user: {},
        streams: { time, watts: time.map(() => watts) }
      })

    beforeEach(() => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({ type: 'Ride' } as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(profile as any)
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(profile as any)
      vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([profile] as any)
    })

    it('keeps the version of an unchanged recommendation and sends nothing again', async () => {
      await detect()
      const { data } = vi.mocked(prisma.recommendation.create).mock.calls[0]![0]
      const stored = { id: 'open', ...JSON.parse(JSON.stringify(data)) }
      vi.mocked(prisma.recommendation.findMany).mockResolvedValue([stored])
      vi.mocked(createUserNotification).mockClear()
      vi.mocked(queueThresholdUpdateEmail).mockClear()

      await detect()
      expect(prisma.recommendation.updateMany).not.toHaveBeenCalled()
      expect(createUserNotification).not.toHaveBeenCalled()
      expect(queueThresholdUpdateEmail).not.toHaveBeenCalled()

      await detect(260)
      expect(prisma.recommendation.updateMany).toHaveBeenCalledTimes(1)
      expect(createUserNotification).toHaveBeenCalledTimes(1)
    })

    it('recommends a value of an older import without sending a message', async () => {
      vi.setSystemTime(new Date('2026-03-08T06:00:00Z'))
      try {
        await detect()
      } finally {
        vi.setSystemTime(new Date('2025-01-10T00:00:00Z'))
      }

      expect(recommendedMetrics()).toEqual(['FTP'])
      expect(createUserNotification).not.toHaveBeenCalled()
      expect(queueThresholdUpdateEmail).not.toHaveBeenCalled()
    })

    it.each([
      ['COMPLETED', 1, 1],
      ['OUTDATED', 1, 1],
      ['PROCESSING', 1, 0],
      ['NOT_STARTED', 1, 0],
      ['COMPLETED', 700, 0]
    ])('checks a late recording: analysis %s, %i days old', async (status, days, checks) => {
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
        aiAnalysisStatus: status,
        date: new Date(Date.now() - days * 24 * 60 * 60 * 1000)
      } as any)
      const run = vi
        .spyOn(thresholdDetectionService, 'detectThresholdIncreases')
        .mockResolvedValue(null)

      await thresholdDetectionService.detectFromLateStreams('ride-1')

      expect(run).toHaveBeenCalledTimes(checks)
      run.mockRestore()
    })

    it('drops a value when the workout got another sport after it was read', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({ type: 'Run' } as any)

      await detect()

      expect(recommendedMetrics()).toEqual([])
      expect(loggedMetrics()).toEqual([])
      expect(createUserNotification).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['Ride', false],
    ['Cycling', false],
    ['indoor_cycling', false],
    ['MTB', false],
    ['Handcycle', true],
    ['Rowing', true]
  ])('finds an LTHR in 35 minutes of %s: %s (CW-1482)', async (type, detected) => {
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      id: 'default',
      isDefault: true,
      lthr: 150,
      maxHr: 200
    } as any)
    const time = Array.from({ length: 2100 }, (_, second) => second)

    const results = await thresholdDetectionService.detectThresholdIncreases(
      {
        id: 'w',
        userId: 'user-1',
        type,
        durationSec: 2100,
        user: {},
        streams: { time, heartrate: time.map(() => 175) }
      },
      { dryRun: true }
    )

    expect(results?.lthr).toMatchObject({ new: 166, detected })
  })

  describe('analyzing an old workout again (CW-1455)', () => {
    const profile = { id: 'ride', name: 'Ride', isDefault: true, types: ['Ride'] }

    it.each([
      ['keeps a newer and stronger FTP', 'FTP', 228, 209, '2026-03-10', false],
      ['keeps a newer and faster threshold pace', 'THRESHOLD_PACE', 270, 290, '2026-03-10', false],
      ['replaces a newer and weaker one', 'FTP', 205, 209, '2026-03-10', true],
      ['replaces an older and stronger one', 'FTP', 228, 209, '2025-11-01', true]
    ] as const)('%s', async (_case, metric, pending, detected, pendingDate, isRecommended) => {
      vi.mocked(prisma.recommendation.findMany).mockResolvedValue([
        {
          id: 'open',
          history: { newValue: pending, oldValue: 200, workoutId: 'newer', sportProfileId: 'ride' }
        }
      ] as any)
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({ date: new Date(pendingDate) } as any)
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(profile as any)
      vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([profile] as any)

      await expect(
        thresholdDetectionService.createThresholdRecommendation(
          'user-1',
          'old',
          metric,
          200,
          detected,
          detected,
          'Ride',
          new Date('2025-12-10'),
          undefined,
          true,
          undefined,
          'ride'
        )
      ).resolves.toBe(isRecommended)
      expect(prisma.recommendation.updateMany).toHaveBeenCalledTimes(isRecommended ? 1 : 0)
    })
  })

  describe('recommendations of merged copies', () => {
    const profile = { id: 'ride', name: 'Ride', isDefault: true, types: ['Ride'], ftp: 200 }
    const time = Array.from({ length: 1500 }, (_, i) => i)

    it.each([
      ['replaces it with the effort of the visible copy', 300, 'copy', 1],
      ['leaves it alone when the visible copy shows no improvement', 150, 'copy', 0],
      ['ignores recommendations of other workouts', 300, 'other', 0]
    ])('%s', async (_case, watts, workoutId, updates) => {
      vi.mocked(prisma.recommendation.findMany).mockResolvedValue([
        {
          id: 'open',
          metric: 'FTP',
          history: { newValue: 400, oldValue: 200, workoutId, sportProfileId: 'ride' }
        }
      ] as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue(
        workoutId === 'copy' ? ([{ id: 'copy' }] as any) : []
      )
      // The hidden source is not found among visible workouts
      vi.mocked(prisma.workout.findFirst).mockImplementation((async ({ where }: any) =>
        where.id === 'visible' || !('isDuplicate' in where)
          ? {
              id: 'visible',
              userId: 'user-1',
              type: 'Ride',
              date: new Date('2026-03-01'),
              durationSec: 3600,
              user: {},
              streams: { time, watts: time.map(() => watts) }
            }
          : null) as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(profile as any)
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(profile as any)
      vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValue([profile] as any)

      await thresholdDetectionService.replaceHiddenRecommendations('user-1', 'visible')

      expect(prisma.recommendation.updateMany).toHaveBeenCalledTimes(updates)
      if (updates) {
        expect(vi.mocked(prisma.recommendation.updateMany).mock.calls[0]![0]).toMatchObject({
          where: { id: 'open' },
          data: { history: { workoutId: 'visible', newValue: 285 } }
        })
      }
      expect(queueThresholdUpdateEmail).not.toHaveBeenCalled()
      expect(createUserNotification).not.toHaveBeenCalled()
    })
  })

  describe('createThresholdRecommendation copy', () => {
    const workoutDate = new Date('2025-03-01T06:00:00Z')

    // The copy compares with the stored value: none here, so the passed one stands.
    beforeEach(() => {
      vi.mocked(sportSettingsRepository.getDefault).mockReset()
    })

    /** Runs the recommendation and returns the `{ title, description }` written. */
    async function recommendationCopy(options: {
      metric: 'LTHR' | 'FTP' | 'MAX_HR' | 'THRESHOLD_PACE'
      oldValue: number
      newValue: number
      sportName?: string | null
    }) {
      await thresholdDetectionService.createThresholdRecommendation(
        'user-1',
        'workout-copy',
        options.metric,
        options.oldValue,
        options.newValue,
        options.newValue,
        options.sportName ?? null,
        workoutDate,
        undefined,
        true,
        'Kilometers'
      )

      const { data } = vi.mocked(prisma.recommendation.create).mock.calls.at(-1)![0] as any
      return { title: data.title as string, description: data.description as string }
    }

    // A first detection arrives with oldValue 0 — the copy must not imply there
    // was a previous value to improve on (CW-421).
    it('does not frame a first LTHR detection as an increase from zero', async () => {
      const { title, description } = await recommendationCopy({
        metric: 'LTHR',
        oldValue: 0,
        newValue: 158
      })

      expect(description).toBe('We detected your LTHR: 158 bpm.')
      expect(description).not.toContain('increased')
      expect(description).not.toContain('0')
      expect(title).toBe('New LTHR Detected')
    })

    it('still frames an LTHR improvement over an existing value as an increase', async () => {
      const { description } = await recommendationCopy({
        metric: 'LTHR',
        oldValue: 152,
        newValue: 158
      })

      expect(description).toBe('Your LTHR has increased from 152 to 158 bpm.')
    })

    it('does not frame a first FTP detection as an increase from zero', async () => {
      const { title, description } = await recommendationCopy({
        metric: 'FTP',
        oldValue: 0,
        newValue: 265
      })

      expect(description).toBe('We detected your FTP: 265W.')
      expect(description).not.toContain('increased')
      expect(description).not.toContain('0W')
      expect(title).toBe('New FTP Detected')
    })

    it('still frames an FTP improvement over an existing value as an increase', async () => {
      const { description } = await recommendationCopy({
        metric: 'FTP',
        oldValue: 250,
        newValue: 265
      })

      expect(description).toBe('Your FTP has increased from 250W to 265W.')
    })

    it('does not report a previous max heart rate of zero on a first detection', async () => {
      const { title, description } = await recommendationCopy({
        metric: 'MAX_HR',
        oldValue: 0,
        newValue: 191
      })

      expect(description).toBe('We detected your max heart rate: 191 bpm.')
      expect(description).not.toContain('previous')
      expect(title).toBe('New Max Heart Rate Detected')
    })

    it('still reports the previous max heart rate when there was one', async () => {
      const { description } = await recommendationCopy({
        metric: 'MAX_HR',
        oldValue: 186,
        newValue: 191
      })

      expect(description).toBe('We detected a new max heart rate of 191 bpm (previous: 186 bpm).')
    })

    it('does not frame a first threshold pace detection as an improvement', async () => {
      const { title, description } = await recommendationCopy({
        metric: 'THRESHOLD_PACE',
        oldValue: 0,
        newValue: 250
      })

      expect(description).toBe('We detected your threshold pace: 4:10/km.')
      expect(description).not.toContain('improved')
      expect(title).toBe('New Threshold Pace Detected')
    })

    it('still frames a threshold pace improvement over an existing pace as an improvement', async () => {
      const { description } = await recommendationCopy({
        metric: 'THRESHOLD_PACE',
        oldValue: 260,
        newValue: 250
      })

      expect(description).toBe('Your threshold pace has improved to 4:10/km.')
    })

    it('keeps the sport profile name in both the first-detection and improvement copy', async () => {
      const first = await recommendationCopy({
        metric: 'THRESHOLD_PACE',
        oldValue: 0,
        newValue: 250,
        sportName: 'Running'
      })
      expect(first.description).toBe('We detected your Running threshold pace: 4:10/km.')
      expect(first.title).toBe('New Threshold Pace Detected (Running)')

      const improved = await recommendationCopy({
        metric: 'FTP',
        oldValue: 250,
        newValue: 265,
        sportName: 'Cycling'
      })
      expect(improved.description).toBe('Your Cycling FTP has increased from 250W to 265W.')
    })

    it('treats a non-finite previous value as no previous value', async () => {
      const { description } = await recommendationCopy({
        metric: 'FTP',
        oldValue: Number.NaN,
        newValue: 265
      })

      expect(description).toBe('We detected your FTP: 265W.')
    })
  })

  describe('metricHistory idempotency on re-analysis', () => {
    it('replaces the automatic rows it writes again', async () => {
      const { time, values: watts } = steadyEffortStream({
        warmupSec: 300,
        warmupValue: 180,
        effortSec: 1200,
        effortValue: 300
      })

      const workout = {
        id: 'w-reanalyze',
        userId: 'u-1',
        title: 'FTP Test',
        type: 'Ride',
        date: new Date('2026-06-15T08:00:00Z'),
        durationSec: 1500,
        user: { id: 'u-1', ftp: 250, lthr: 170, maxHr: 190 },
        streams: { time, watts }
      }

      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 250,
        lthr: 170,
        maxHr: 190
      } as any)

      await thresholdDetectionService.detectThresholdIncreases(workout, { noNotify: true })

      const deleted = vi
        .mocked(prisma.metricHistory.deleteMany)
        .mock.calls.flatMap(([args]) => (args!.where!.type as { in: string[] }).in)
      const created = [
        ...vi.mocked(prisma.metricHistory.create).mock.calls.map(([args]) => args.data.type),
        ...vi
          .mocked(prisma.metricHistory.createMany)
          .mock.calls.flatMap(([args]) => (args!.data as { type: string }[]).map((d) => d.type))
      ]
      expect(created).toContain('FTP')
      expect(deleted.sort()).toEqual(created.sort())
      expect(prisma.metricHistory.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: 'u-1',
          workoutId: 'w-reanalyze',
          source: 'AUTOMATIC',
          type: { in: ['FTP'] }
        }
      })
    })

    it('keeps the row of a threshold the athlete accepted since', async () => {
      const { time, values: watts } = steadyEffortStream({
        warmupSec: 300,
        warmupValue: 180,
        effortSec: 1200,
        effortValue: 300
      })
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        name: 'Cycling',
        ftp: 285,
        lthr: 170,
        maxHr: 190
      } as any)

      await thresholdDetectionService.detectThresholdIncreases(
        {
          id: 'w-accepted',
          userId: 'u-1',
          title: 'FTP Test',
          type: 'Ride',
          date: new Date('2026-06-15T08:00:00Z'),
          durationSec: 1500,
          user: { id: 'u-1', ftp: 285, lthr: 170, maxHr: 190 },
          streams: { time, watts }
        },
        { noNotify: true }
      )

      const deleted = vi
        .mocked(prisma.metricHistory.deleteMany)
        .mock.calls.flatMap(([args]) => (args!.where!.type as { in: string[] }).in)
      expect(deleted).not.toContain('FTP')
    })

    it('does not delete metricHistory rows during dryRun', async () => {
      const { time, values: watts } = steadyEffortStream({
        warmupSec: 300,
        warmupValue: 180,
        effortSec: 1200,
        effortValue: 300
      })

      await thresholdDetectionService.detectThresholdIncreases(
        {
          id: 'w-dry',
          userId: 'u-1',
          title: 'Dry Run',
          type: 'Ride',
          date: new Date('2026-06-15T08:00:00Z'),
          durationSec: 1500,
          user: { id: 'u-1', ftp: 250, lthr: 170, maxHr: 190 },
          streams: { time, watts }
        },
        { dryRun: true, noNotify: true }
      )

      expect(prisma.metricHistory.deleteMany).not.toHaveBeenCalled()
    })
  })
})
