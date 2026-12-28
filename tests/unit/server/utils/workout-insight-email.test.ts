import { describe, expect, it, vi } from 'vitest'
import {
  buildWorkoutReceivedActivityFingerprint,
  buildInterestingCopy,
  evaluateWorkoutReceivedEligibility,
  normalizeSubjectSpacing,
  formatEmailDistance
} from '../../../../server/utils/workout-insight-email'

describe('workout insight email subject formatting', () => {
  it('adds missing spacing after punctuation around interpolated values', () => {
    const subject = 'Great shift, Anderd93.66.7 km in the books.'
    expect(normalizeSubjectSpacing(subject)).toBe('Great shift, Anderd93. 66.7 km in the books.')
  })

  it('preserves numeric punctuation for distances and thousands', () => {
    const subject = 'Great shift, Alex. 66.7 km logged with 1,000 kJ.'
    expect(normalizeSubjectSpacing(subject)).toBe(
      'Great shift, Alex. 66.7 km logged with 1,000 kJ.'
    )
  })
})

describe('workout received copy variant rotation', () => {
  it('avoids recently used variant ids per slot when alternatives exist', () => {
    const recentVariantIds = {
      heroTitle: new Set(['hero_distance_1']),
      introLine: new Set(['intro_2']),
      ctaLabel: new Set(['cta_3']),
      nextStepMessage: new Set(['next_1']),
      subject: new Set(['subject_distance_2'])
    }

    const copy = buildInterestingCopy({
      workoutId: 'workout-1',
      sportCategory: 'run',
      workoutTitle: 'Morning Run',
      firstName: 'Alex',
      distanceLabel: '10.0 km',
      recentVariantIds
    })

    expect(copy.copyVariantIds.heroTitle).not.toBe('hero_distance_1')
    expect(copy.copyVariantIds.introLine).not.toBe('intro_2')
    expect(copy.copyVariantIds.ctaLabel).not.toBe('cta_3')
    expect(copy.copyVariantIds.nextStepMessage).not.toBe('next_1')
    expect(copy.copyVariantIds.subject).not.toBe('subject_distance_2')
  })

  it('falls back to full pool when all variants for a slot were recently used', () => {
    const recentVariantIds = {
      heroTitle: new Set(['hero_distance_1', 'hero_distance_2', 'hero_distance_3']),
      introLine: new Set<string>(),
      ctaLabel: new Set<string>(),
      nextStepMessage: new Set<string>(),
      subject: new Set<string>()
    }

    const copy = buildInterestingCopy({
      workoutId: 'workout-2',
      sportCategory: 'run',
      workoutTitle: 'Evening Run',
      firstName: 'Taylor',
      distanceLabel: '6.0 km',
      recentVariantIds
    })

    expect(['hero_distance_1', 'hero_distance_2', 'hero_distance_3']).toContain(
      copy.copyVariantIds.heroTitle
    )
  })
})

describe('workout received dedupe fingerprint', () => {
  it('produces the same fingerprint for equivalent activities across sources', () => {
    const first = buildWorkoutReceivedActivityFingerprint({
      userId: 'user-1',
      workoutType: 'Run',
      workoutDate: new Date('2026-02-27T10:02:30.000Z'),
      durationSec: 1825,
      distanceKm: 10.04
    })
    const second = buildWorkoutReceivedActivityFingerprint({
      userId: 'user-1',
      workoutType: 'run',
      workoutDate: new Date('2026-02-27T10:04:59.000Z'),
      durationSec: 1799,
      distanceKm: 10.0
    })

    expect(first).toBe(second)
  })
})

describe('workout received email distance formatting', () => {
  it('formats distance in kilometers when the athlete prefers Kilometers', () => {
    expect(formatEmailDistance(10040, 'Kilometers')).toEqual({
      value: 10,
      unitLabel: 'km',
      label: '10.0 km'
    })
  })

  it('formats distance in kilometers when distanceUnits is not provided', () => {
    expect(formatEmailDistance(10040)).toEqual({
      value: 10,
      unitLabel: 'km',
      label: '10.0 km'
    })
  })

  it('formats distance in miles when the athlete prefers Miles', () => {
    expect(formatEmailDistance(10040, 'Miles')).toEqual({
      value: 6.2,
      unitLabel: 'mi',
      label: '6.2 mi'
    })
  })

  it('returns null when there is no distance to display', () => {
    expect(formatEmailDistance(undefined, 'Miles')).toBeNull()
    expect(formatEmailDistance(0, 'Kilometers')).toBeNull()
  })
})

describe('workout received eligibility rules', () => {
  it('skips workouts shorter than 10 minutes', () => {
    const result = evaluateWorkoutReceivedEligibility({
      durationSec: 599,
      workoutDate: new Date('2026-02-27T09:55:00.000Z'),
      now: new Date('2026-02-27T10:00:00.000Z')
    })

    expect(result).toEqual({ eligible: false, reason: 'duration_below_10_minutes' })
  })

  it('skips workouts that ended more than 24 hours ago', () => {
    const result = evaluateWorkoutReceivedEligibility({
      durationSec: 1200,
      workoutDate: new Date('2026-02-26T09:39:59.000Z'),
      now: new Date('2026-02-27T10:00:00.000Z')
    })

    expect(result).toEqual({ eligible: false, reason: 'workout_older_than_24_hours' })
  })

  it('skips workouts that started more than 24 hours ago, however long they took', () => {
    const result = evaluateWorkoutReceivedEligibility({
      durationSec: 30 * 3600,
      workoutDate: new Date('2026-02-26T09:00:00.000Z'),
      now: new Date('2026-02-27T10:00:00.000Z')
    })

    expect(result).toEqual({ eligible: false, reason: 'workout_older_than_24_hours' })
  })

  it('allows workouts that pass duration and recency checks', () => {
    const result = evaluateWorkoutReceivedEligibility({
      durationSec: 600,
      workoutDate: new Date('2026-02-27T09:59:59.000Z'),
      now: new Date('2026-02-27T10:00:00.000Z')
    })

    expect(result).toEqual({ eligible: true })
  })
})

vi.mock('../../../../server/utils/email-service', () => ({ queueEmail: vi.fn() }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findUnique: vi.fn(),
      count: vi.fn().mockResolvedValue(1),
      findMany: vi.fn().mockResolvedValue([])
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user', timezone: 'UTC' }) },
    emailPreference: { findUnique: vi.fn().mockResolvedValue({ workoutAnalysis: true }) },
    emailDelivery: { findMany: vi.fn().mockResolvedValue([]) },
    workoutStreamV2: { findMany: vi.fn() },
    workoutStream: { findMany: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(), getDefault: vi.fn() }
}))
vi.mock('../../../../server/utils/workout-email-stream-insights', () => ({
  buildWorkoutStreamInsights: vi.fn(() => {
    throw new Error('chart projection reached')
  })
}))

describe('email chart stream projection', () => {
  it.each(['v2', 'v1', 'absent'])('passes %s streams to chart builder', async (storage) => {
    const { prisma } = await import('../../../../server/utils/db')
    const { queueWorkoutInsightEmail } =
      await import('../../../../server/utils/workout-insight-email')
    const { buildWorkoutStreamInsights } =
      await import('../../../../server/utils/workout-email-stream-insights')
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      id: 'ride',
      userId: 'user',
      type: 'Ride',
      date: new Date(),
      durationSec: 3600
    } as any)
    const series = {
      time: [0, 1],
      watts: [200, 210],
      heartrate: [140, 141],
      cadence: [80, 81],
      distance: [0, 10],
      grade: [1, 2],
      moving: [true, true],
      surges: []
    }
    const rows = [{ id: 'stream', workoutId: 'ride', ...series }]
    vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValue(
      storage === 'v2' ? (rows as any) : []
    )
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue(
      storage === 'v1' ? (rows as any) : []
    )
    await expect(
      queueWorkoutInsightEmail({ workoutId: 'ride', triggerType: 'on-analysis-ready' })
    ).rejects.toThrow('chart projection reached')
    expect(buildWorkoutStreamInsights).toHaveBeenLastCalledWith(
      expect.objectContaining({
        streams: storage === 'absent' ? undefined : series
      })
    )
    expect(prisma.workoutStreamV2.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          time: true,
          watts: true,
          heartrate: true,
          cadence: true,
          distance: true,
          grade: true,
          moving: true,
          surges: true
        })
      })
    )
  })
})

describe('threshold in the activity email (CW-1406)', () => {
  it.each([
    ['Ride', null, 250],
    ['Ride', 200, 200],
    ['Run', null, undefined]
  ])('measures a %s recorded with an FTP of %s against %s', async (type, recorded, ftp) => {
    const { prisma } = await import('../../../../server/utils/db')
    const { sportSettingsRepository } =
      await import('../../../../server/utils/repositories/sportSettingsRepository')
    const { queueWorkoutInsightEmail } =
      await import('../../../../server/utils/workout-insight-email')
    const { buildWorkoutStreamInsights } =
      await import('../../../../server/utils/workout-email-stream-insights')
    const general = { ftp: 250, isDefault: true }
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce(general as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce(general as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
      id: 'w',
      userId: 'user',
      type,
      ftp: recorded,
      source: 'garmin',
      date: new Date(),
      durationSec: 3600
    } as any)
    vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValueOnce([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValueOnce([])

    await expect(
      queueWorkoutInsightEmail({ workoutId: 'w', triggerType: 'on-analysis-ready' })
    ).rejects.toThrow('chart projection reached')
    expect(vi.mocked(buildWorkoutStreamInsights).mock.lastCall![0].ftp).toBe(ftp)
    expect(prisma.workout.findUnique).toHaveBeenLastCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ ftp: true, source: true }) })
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockReset()
  })
})

vi.mock('../../../../server/utils/email-service', () => ({ queueEmail: vi.fn() }))
it('passes entered zero TSS to the analysis email', async () => {
  const { prisma } = await import('../../../../server/utils/db')
  const { queueEmail } = await import('../../../../server/utils/email-service')
  const { queueWorkoutInsightEmail } =
    await import('../../../../server/utils/workout-insight-email')
  const { buildWorkoutStreamInsights } =
    await import('../../../../server/utils/workout-email-stream-insights')
  vi.mocked(buildWorkoutStreamInsights).mockReturnValueOnce({ bullets: [] } as any)
  vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
    id: 'user',
    timezone: 'UTC',
    aiAutoAnalyzeWorkouts: true
  } as any)
  vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
    id: 'ride',
    type: 'Ride',
    userId: 'user',
    date: new Date(),
    durationSec: 3600,
    tss: 0,
    manuallyEditedFields: ['tss'],
    trainingLoad: 55
  } as any)
  vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValueOnce([])
  vi.mocked(prisma.workoutStream.findMany).mockResolvedValueOnce([])
  await queueWorkoutInsightEmail({ workoutId: 'ride', triggerType: 'on-analysis-ready' })
  expect(queueEmail).toHaveBeenCalledWith(
    expect.objectContaining({ props: expect.objectContaining({ tss: 0 }) })
  )
})
describe('analysis emails that must not be sent', () => {
  const day = 24 * 60 * 60 * 1000

  it.each([
    ['on-analysis-ready', { isDuplicate: true, date: new Date() }, 'duplicate_workout'],
    ['on-analysis-ready', { date: new Date(Date.now() - 15 * day) }, 'workout_older_than_24_hours'],
    [
      'on-adherence-ready',
      { date: new Date(Date.now() - 15 * day) },
      'workout_older_than_24_hours'
    ],
    [
      'on-analysis-ready',
      { date: new Date(Date.now() - 1.2 * day), durationSec: day / 1000 },
      'workout_older_than_24_hours'
    ]
  ] as const)('%s: %o', async (triggerType, overrides, reason) => {
    await expectSkipped(triggerType, overrides, { workoutAnalysis: true }, reason)
  })

  it.each(['on-analysis-ready', 'on-adherence-ready'] as const)(
    'sends no analysis email while no preferences are stored (%s)',
    async (triggerType) => {
      await expectSkipped(triggerType, { date: new Date() }, null, 'email_preference_disabled')
    }
  )

  it('skips workout insight and threshold emails when the user is deactivated', async () => {
    const { prisma } = await import('../../../../server/utils/db')
    const { queueWorkoutInsightEmail, queueThresholdUpdateEmail } =
      await import('../../../../server/utils/workout-insight-email')

    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'user',
      timezone: 'UTC',
      deactivatedAt: new Date('2026-01-01T00:00:00Z')
    } as any)
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValueOnce({
      workoutAnalysis: true
    } as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
      id: 'ride',
      userId: 'user',
      type: 'Ride',
      date: new Date(),
      durationSec: 3600
    } as any)
    vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValueOnce([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValueOnce([])

    await expect(
      queueWorkoutInsightEmail({ workoutId: 'ride', triggerType: 'on-analysis-ready' })
    ).resolves.toEqual({ queued: false, reason: 'user_deactivated' })

    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({ title: 'Threshold Ride' } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      name: 'Athlete',
      deactivatedAt: new Date('2026-01-01T00:00:00Z')
    } as any)
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValueOnce({
      thresholdUpdates: true
    } as any)

    await expect(
      queueThresholdUpdateEmail({
        userId: 'user',
        workoutId: 'ride',
        metric: 'FTP',
        oldValue: 250,
        newValue: 265,
        unit: 'W',
        peakValue: 265
      })
    ).resolves.toEqual({ queued: false, reason: 'user_deactivated' })
  })

  async function expectSkipped(
    triggerType: 'on-analysis-ready' | 'on-adherence-ready',
    overrides: object,
    preference: object | null,
    reason: string
  ) {
    const { prisma } = await import('../../../../server/utils/db')
    const { queueWorkoutInsightEmail } =
      await import('../../../../server/utils/workout-insight-email')
    const { buildWorkoutStreamInsights } =
      await import('../../../../server/utils/workout-email-stream-insights')
    vi.mocked(buildWorkoutStreamInsights).mockReturnValue({ bullets: [] } as any)
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValue(preference as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      id: 'ride',
      userId: 'user',
      type: 'Ride',
      durationSec: 3600,
      ...overrides
    } as any)
    vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValue([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([])

    await expect(queueWorkoutInsightEmail({ workoutId: 'ride', triggerType })).resolves.toEqual({
      queued: false,
      reason
    })
  }
})

describe('workout summary in the language of the athlete', () => {
  it('writes the activity summary of the email in German', async () => {
    const { prisma } = await import('../../../../server/utils/db')
    const { queueEmail } = await import('../../../../server/utils/email-service')
    const { queueWorkoutInsightEmail } =
      await import('../../../../server/utils/workout-insight-email')
    vi.mocked(queueEmail).mockClear()
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValueOnce({
      workoutAnalysis: true
    } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'user',
      timezone: 'UTC',
      uiLanguage: 'de',
      aiAutoAnalyzeWorkouts: true
    } as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
      id: 'german',
      userId: 'user',
      type: 'Ride',
      date: new Date(),
      durationSec: 3600,
      averageWatts: 150,
      ftp: 250
    } as any)
    vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValueOnce([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValueOnce([])

    await queueWorkoutInsightEmail({ workoutId: 'german', triggerType: 'on-analysis-ready' })

    const { props } = vi.mocked(queueEmail).mock.lastCall![0] as any
    expect(props.sportLensBody).toMatch(/^Die Durchschnittsleistung lag bei etwa \d+ % der FTP/)
    expect(props.quickTakeBody).toContain('Regelmäßigkeit')
    expect(props.loadContextBody).toContain('Belastungsrichtwert')
  })
})

describe('recorded zero load in the activity email', () => {
  it('shows a TSS of 0 and compares a week of zeros with the training before', async () => {
    const { prisma } = await import('../../../../server/utils/db')
    const { queueEmail } = await import('../../../../server/utils/email-service')
    const { queueWorkoutInsightEmail } =
      await import('../../../../server/utils/workout-insight-email')
    vi.mocked(queueEmail).mockClear()
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValueOnce({
      workoutAnalysis: true
    } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'user',
      timezone: 'UTC',
      aiAutoAnalyzeWorkouts: true
    } as any)
    const today = { id: 'walk', userId: 'user', type: 'Ride', date: new Date(), tss: 0 }
    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
      ...today,
      durationSec: 3600
    } as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValueOnce([
      today,
      { date: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000), tss: 200 }
    ] as any)
    vi.mocked(prisma.workoutStreamV2.findMany).mockResolvedValueOnce([])
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValueOnce([])

    await queueWorkoutInsightEmail({ workoutId: 'walk', triggerType: 'on-analysis-ready' })

    const { props } = vi.mocked(queueEmail).mock.lastCall![0] as any
    expect(props).toMatchObject({ tss: 0, tss7d: 0, loadDeltaPct: -100 })
  })
})

describe('threshold email', () => {
  const hour = 60 * 60 * 1000
  const queueFor = async (options: object, date = new Date(Date.now() - 2 * hour), user = {}) => {
    const { prisma } = await import('../../../../server/utils/db')
    const { queueEmail } = await import('../../../../server/utils/email-service')
    const { queueThresholdUpdateEmail } =
      await import('../../../../server/utils/workout-insight-email')
    vi.mocked(queueEmail).mockClear()
    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
      title: 'Long Run',
      date,
      durationSec: 3600
    } as any)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ name: 'Athlete', ...user } as any)
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValueOnce(null)
    await queueThresholdUpdateEmail({
      userId: 'user',
      workoutId: 'run',
      metric: 'THRESHOLD_PACE',
      oldValue: 1000 / 3.5,
      newValue: 250,
      unit: 's/km',
      peakValue: 250,
      peakDurationMinutes: 40,
      ...options
    })
    return vi.mocked(queueEmail).mock.calls[0]?.[0].props
  }

  it('writes a pace as minutes and its improvement as speed', async () => {
    expect(await queueFor({})).toMatchObject({
      oldValue: '4:46',
      newValue: '4:10',
      peakValue: '4:10',
      peakDurationMinutes: 40,
      unit: '/km',
      percentIncrease: 14
    })
    expect(await queueFor({}, undefined, { distanceUnits: 'Miles' })).toMatchObject({
      newValue: '6:42',
      unit: '/mi'
    })
    expect(await queueFor({ oldValue: 0 })).toMatchObject({ oldValue: '–' })
  })

  it('leaves power as it is', async () => {
    const ftp = { metric: 'FTP', oldValue: 200, newValue: 285, unit: 'W', peakValue: 300 }
    expect(await queueFor(ftp)).toMatchObject({
      oldValue: 200,
      newValue: 285,
      unit: 'W',
      peakValue: 300,
      percentIncrease: 43
    })
  })

  it('is not sent for an activity from an import of older days', async () => {
    expect(await queueFor({}, new Date(Date.now() - 7 * 24 * hour))).toBeUndefined()
  })
})

it('links the threshold email to the recommendation that applies the value (CW-1540)', async () => {
  const { prisma } = await import('../../../../server/utils/db')
  const { queueEmail } = await import('../../../../server/utils/email-service')
  const { queueThresholdUpdateEmail } =
    await import('../../../../server/utils/workout-insight-email')
  vi.mocked(queueEmail).mockClear()
  vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({ date: new Date() } as any)
  vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ name: 'Athlete' } as any)
  vi.mocked(prisma.emailPreference.findUnique).mockResolvedValueOnce(null)

  await queueThresholdUpdateEmail({
    userId: 'user',
    workoutId: 'ride',
    recommendationId: 'advice',
    metric: 'FTP',
    oldValue: 240,
    newValue: 255,
    unit: 'W',
    peakValue: 268
  })

  expect(vi.mocked(queueEmail).mock.calls[0]![0].props).toMatchObject({
    recommendationUrl: expect.stringMatching(/\/recommendations\/advice$/)
  })
})
