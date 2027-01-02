import { describe, expect, it, vi } from 'vitest'
import {
  buildWorkoutReceivedActivityFingerprint,
  evaluateWorkoutReceivedEligibility
} from '../../../../server/utils/workout-insight-email'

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
      findUnique: vi.fn()
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user', timezone: 'UTC' }) },
    emailPreference: { findUnique: vi.fn().mockResolvedValue({ workoutAnalysis: true }) },
    emailDelivery: { findFirst: vi.fn(), findUnique: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/workout-email-data', async () => {
  const { workoutEmailExamples } = await import('../../fixtures/workout-email-examples')
  return {
    EMAIL_WORKOUT_SELECT: {},
    EMAIL_ATHLETE_SELECT: {},
    loadWorkoutEmailInput: async () => workoutEmailExamples.intervals!().input
  }
})
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

describe('contents of the emails about a workout', () => {
  it.each([
    ['on-workout-received', 'WorkoutReceived', false],
    ['on-analysis-ready', 'WorkoutAnalysisReady', true]
  ] as const)(
    '%s sends the report from the numbers',
    async (triggerType, templateKey, automatic) => {
      const { prisma } = await import('../../../../server/utils/db')
      const { queueEmail } = await import('../../../../server/utils/email-service')
      const { queueWorkoutInsightEmail } =
        await import('../../../../server/utils/workout-insight-email')
      vi.mocked(queueEmail).mockClear()
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        id: 'user',
        name: 'Mara',
        timezone: 'UTC',
        aiAutoAnalyzeWorkouts: automatic
      } as any)
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
        id: 'ride',
        userId: 'user',
        title: '4 x 8',
        type: 'Ride',
        date: new Date(),
        durationSec: 3600
      } as any)

      await expect(queueWorkoutInsightEmail({ workoutId: 'ride', triggerType })).resolves.toEqual({
        queued: true,
        templateKey
      })

      const { props } = vi.mocked(queueEmail).mock.lastCall![0]
      expect(props).toMatchObject({
        name: 'Mara',
        workoutTitle: '4 x 8',
        report: { headline: 'You got stronger with every effort' },
        workoutUrl: expect.stringMatching(/\/workouts\/ride$/),
        chatUrl: expect.stringMatching(/\/chat\?workoutId=ride$/)
      })
    }
  )

  it('waits for the recording of a recent activity, and plans nothing for others', async () => {
    const { dispatchTask } = await import('../../../../server/utils/task-dispatcher')
    const { scheduleWorkoutReceivedEmail } =
      await import('../../../../server/utils/workout-insight-email')
    const ride = { id: 'ride', userId: 'user', date: new Date(), durationSec: 3600 }

    await scheduleWorkoutReceivedEmail({ ...ride, durationSec: 300 })
    await scheduleWorkoutReceivedEmail({ ...ride, date: new Date('2026-01-01') })
    expect(dispatchTask).not.toHaveBeenCalled()

    await scheduleWorkoutReceivedEmail(ride)
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'queue-workout-email',
      { workoutId: 'ride' },
      expect.objectContaining({ delay: '5m' })
    )
  })
})

describe('analysis emails that must not be sent', () => {
  const day = 24 * 60 * 60 * 1000

  it.each([
    ['on-analysis-ready', { isDuplicate: true, date: new Date() }, 'duplicate_workout'],
    ['on-analysis-ready', { date: new Date(Date.now() - 15 * day) }, 'workout_older_than_24_hours'],
    [
      'on-analysis-ready',
      { date: new Date(Date.now() - 1.2 * day), durationSec: day / 1000 },
      'workout_older_than_24_hours'
    ]
  ] as const)('%s: %o', async (triggerType, overrides, reason) => {
    await expectSkipped(triggerType, overrides, { workoutAnalysis: true }, reason)
  })

  it('sends no analysis email while no preferences are stored', async () => {
    await expectSkipped(
      'on-analysis-ready',
      { date: new Date() },
      null,
      'email_preference_disabled'
    )
  })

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
    triggerType: 'on-analysis-ready',
    overrides: object,
    preference: object | null,
    reason: string
  ) {
    const { prisma } = await import('../../../../server/utils/db')
    const { queueWorkoutInsightEmail } =
      await import('../../../../server/utils/workout-insight-email')
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValue(preference as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      id: 'ride',
      userId: 'user',
      type: 'Ride',
      durationSec: 3600,
      ...overrides
    } as any)

    await expect(queueWorkoutInsightEmail({ workoutId: 'ride', triggerType })).resolves.toEqual({
      queued: false,
      reason
    })
  }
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
