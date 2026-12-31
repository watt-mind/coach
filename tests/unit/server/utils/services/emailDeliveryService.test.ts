import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { getResend } from '../../../../../server/utils/email'
import { EmailNotSendableError } from '../../../../../server/utils/integration-errors'
import { EmailDeliveryService } from '../../../../../server/utils/services/emailDeliveryService'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma),
    $executeRaw: vi.fn(),
    user: { findUnique: vi.fn() },
    workout: { findUnique: vi.fn() },
    recommendation: { findUnique: vi.fn() },
    emailSuppression: { findFirst: vi.fn() },
    emailDelivery: {
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
      findFirst: vi.fn()
    }
  }
}))
vi.mock('../../../../../server/utils/email', () => ({
  getResend: vi.fn(() => ({ emails: { send: vi.fn() } }))
}))

describe('dispatch consent revalidation', () => {
  let row: any
  it('reserves one delivery when two workout notifications finish rendering together', async () => {
    vi.stubEnv('DISABLE_EMAILS', 'true')
    let created = false
    let tail = Promise.resolve()
    const lock = vi.mocked(prisma.$executeRaw)
    const transaction = vi.spyOn(prisma, '$transaction').mockImplementation((async (cb: any) => {
      let release!: () => void
      const previous = tail
      tail = new Promise<void>((resolve) => {
        release = resolve
      })
      try {
        return await cb({
          ...prisma,
          $executeRaw: async (...args: any[]) => {
            await previous
            return lock(...(args as [any]))
          }
        })
      } finally {
        release()
      }
    }) as any)
    vi.mocked(prisma.emailDelivery.findFirst).mockImplementation(() => (created ? row : null))
    vi.mocked(prisma.emailDelivery.create).mockImplementation(() => {
      created = true
      return row
    })
    await Promise.all(
      ['Ride 1', 'Ride 2'].map((workoutTitle) =>
        EmailDeliveryService.runSendEmail({
          userId: user.id,
          templateKey: 'WorkoutAnalysisReady',
          eventKey: 'ready',
          idempotencyKey: workoutTitle,
          audience: 'ENGAGEMENT',
          subject: 'Ready',
          props: { workoutTitle }
        })
      )
    )
    transaction.mockRestore()
    expect(lock).toHaveBeenCalledTimes(2)
    expect(lock.mock.calls[0]![1]).toBe('email-cooldown:user-1:WORKOUT_INSIGHTS')
    expect(prisma.emailDelivery.create).toHaveBeenCalledTimes(1)
  })
  let user: any
  let suppression: any
  const send = vi.fn()

  beforeEach(() => {
    vi.resetAllMocks()
    row = {
      id: 'delivery-1',
      userId: 'user-1',
      toEmail: 'destination@example.com',
      templateKey: 'WorkoutAnalysisReady',
      audience: 'ENGAGEMENT',
      status: 'QUEUED',
      htmlBody: '<p>Hello</p>',
      subject: 'Hello'
    }
    user = {
      id: 'user-1',
      email: 'current@example.com',
      emailStatus: 'VALID',
      emailPreferences: [{ channel: 'EMAIL', globalUnsubscribe: false, workoutAnalysis: true }]
    }
    suppression = null
    vi.mocked(prisma.emailDelivery.findUnique).mockImplementation((async () => ({ ...row })) as any)
    vi.mocked(prisma.user.findUnique).mockImplementation((async () => user) as any)
    vi.mocked(prisma.emailSuppression.findFirst).mockImplementation(
      (async () => suppression) as any
    )
    vi.mocked(prisma.emailDelivery.updateMany).mockImplementation((async ({ data }: any) => {
      Object.assign(row, data)
      return { count: 1 }
    }) as any)
    vi.mocked(prisma.emailDelivery.update).mockImplementation((async ({ data }: any) => {
      Object.assign(row, data)
      return { ...row }
    }) as any)
    send.mockResolvedValue({ data: { id: 'provider-1' }, error: null })
    vi.mocked(getResend).mockReturnValue({ emails: { send } } as any)
    vi.stubEnv('INTERNAL_API_TOKEN', 'test-token')
    vi.stubEnv('NUXT_AUTH_SECRET', 'test-secret')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ html: '<p>Hello</p>', text: 'Hello' })
      }))
    )
  })

  it.each([
    ['2027-01-01T00:00:00Z', '2027-01-01', 'SUPPRESSED'],
    ['2027-01-03T00:00:00Z', '2027-01-01', 'SUPPRESSED'],
    ['2026-12-31T12:00:00Z', '2027-01-08', 'SUPPRESSED'],
    ['2026-12-31T12:00:00Z', '2027-01-01', 'SENT']
  ])('checks the reminder at %s against the trial ending on %s', async (now, end, status) => {
    vi.useFakeTimers({ now: new Date(now) })
    try {
      user.emailPreferences[0].retentionNudges = true
      user.trialEndsAt = new Date(end)
      user.subscriptionTier = 'FREE'
      user.subscriptionStatus = 'NONE'
      Object.assign(row, {
        templateKey: 'TrialEndingSoon',
        metadata: { trialEndInstant: '2027-01-01T00:00:00.000Z' }
      })
      expect((await EmailDeliveryService.dispatch(row.id)).status).toBe(status)
      expect(send).toHaveBeenCalledTimes(status === 'SENT' ? 1 : 0)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['2026-12-25', ['SATURDAY'], 'SUPPRESSED'],
    ['2026-12-26', ['FRIDAY'], 'SUPPRESSED'],
    ['2026-12-26', ['SATURDAY'], 'SENT'],
    // Queued by v0.5.34, which stored no day.
    [undefined, ['SATURDAY'], 'SENT']
  ] as const)(
    'checks the local day %s and weekdays %j at delivery',
    async (localDay, days, status) => {
      vi.useFakeTimers()
      try {
        vi.setSystemTime(new Date('2026-12-25T23:10:00Z'))
        user.timezone = 'Europe/Berlin'
        Object.assign(user.emailPreferences[0], { dailyCoach: true, dailyCoachDays: days })
        Object.assign(row, { templateKey: 'DailyRecommendation', metadata: { localDay } })
        expect((await EmailDeliveryService.dispatch(row.id)).status).toBe(status)
        expect(send).toHaveBeenCalledTimes(status === 'SENT' ? 1 : 0)
      } finally {
        vi.useRealTimers()
      }
    }
  )
  it.each([
    ['deleted', null],
    ['merged into another one', { isDuplicate: true }]
  ])('sends nothing about a workout that was %s (CW-1540)', async (_name, workout) => {
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(workout as any)
    row.eventKey = 'WORKOUT_INSIGHTS_READY_ride'

    expect((await EmailDeliveryService.dispatch(row.id)).status).toBe('SUPPRESSED')
    await EmailDeliveryService.runSendEmail({
      userId: user.id,
      templateKey: 'WorkoutAnalysisReady',
      eventKey: row.eventKey,
      audience: 'ENGAGEMENT',
      subject: 'Ready',
      props: { workoutTitle: 'Ride' }
    })

    expect(send).not.toHaveBeenCalled()
    expect(prisma.emailDelivery.create).not.toHaveBeenCalled()
    expect(prisma.workout.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ride' } })
    )
  })
  const detection = {
    status: 'ACTIVE',
    metric: 'FTP',
    history: { workoutId: 'ride', newValue: 285 }
  }
  const thresholdProps = {
    newValue: 285,
    thresholdValue: 285,
    recommendationUrl: 'https://coachwatts.com/recommendations/rec-1'
  }
  const threshold = {
    templateKey: 'ThresholdUpdateDetected',
    eventKey: 'THRESHOLD_UPDATE_FTP_ride'
  }

  it.each([
    ['was withdrawn', null],
    ['was dismissed', { ...detection, status: 'DISMISSED' }],
    ['now proposes another value', { ...detection, history: { workoutId: 'ride', newValue: 257 } }],
    ['now comes from another workout', { ...detection, history: { workoutId: 'b', newValue: 285 } }]
  ])('sends no threshold email after the detection %s', async (_name, recommendation) => {
    vi.mocked(prisma.recommendation.findUnique).mockResolvedValue(recommendation as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({ isDuplicate: false } as any)
    Object.assign(user.emailPreferences[0], { thresholdUpdates: true })
    Object.assign(row, threshold, { metadata: thresholdProps })

    expect((await EmailDeliveryService.dispatch(row.id)).status).toBe('SUPPRESSED')
    await EmailDeliveryService.runSendEmail({
      userId: user.id,
      ...threshold,
      audience: 'ENGAGEMENT',
      subject: 'Level up',
      props: thresholdProps
    })

    expect(send).not.toHaveBeenCalled()
    expect(prisma.emailDelivery.create).not.toHaveBeenCalled()
  })

  it('sends a threshold email after a merge moved the detection to the other copy', async () => {
    vi.mocked(prisma.recommendation.findUnique).mockResolvedValue({
      ...detection,
      history: { workoutId: 'copy', newValue: 285 }
    } as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({
      isDuplicate: true,
      duplicateOf: 'copy'
    } as any)
    Object.assign(user.emailPreferences[0], { thresholdUpdates: true })
    Object.assign(row, threshold, { metadata: thresholdProps })

    expect((await EmailDeliveryService.dispatch(row.id)).status).toBe('SENT')
  })

  it.each([
    ['that still holds', thresholdProps],
    ['queued without a recommendation', { newValue: 285 }]
  ])('sends a threshold email %s', async (_name, metadata) => {
    vi.mocked(prisma.recommendation.findUnique).mockResolvedValue(detection as any)
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({ isDuplicate: false } as any)
    Object.assign(user.emailPreferences[0], { thresholdUpdates: true })
    Object.assign(row, threshold, { metadata })

    expect((await EmailDeliveryService.dispatch(row.id)).status).toBe('SENT')
  })

  it('lets mail apps unsubscribe in one step from optional email only', async () => {
    const metadata = { unsubscribeUrl: 'https://coachwatts.com/unsubscribe?token=abc.def' }
    Object.assign(row, { metadata })
    await EmailDeliveryService.dispatch(row.id)
    expect(send.mock.lastCall![0].headers).toEqual({
      'List-Unsubscribe': '<https://coachwatts.com/api/auth/unsubscribe?token=abc.def>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
    })

    Object.assign(row, { metadata, status: 'QUEUED', audience: 'TRANSACTIONAL' })
    await EmailDeliveryService.dispatch(row.id)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.lastCall![0].headers).toBeUndefined()
  })

  it.each([
    ['ProductNews', 'MARKETING', 'no-reply@coachwatts.com', 'support@coachwatts.com'],
    ['OnboardingDripDay7', 'ENGAGEMENT', 'support@coachwatts.com', undefined]
  ] as const)('sends %s (%s) from %s', async (templateKey, audience, from, replyTo) => {
    vi.stubEnv('DISABLE_EMAILS', 'false')
    vi.stubEnv('MAIL_FROM_ADDRESS', 'Coach Watts <support@coachwatts.com>')
    Object.assign(user.emailPreferences[0], { productUpdates: true, onboarding: true })
    vi.mocked(prisma.emailDelivery.create).mockImplementation((async ({ data }: any) =>
      Object.assign(row, data)) as any)
    await EmailDeliveryService.runSendEmail({
      userId: user.id,
      templateKey,
      eventKey: 'news',
      audience,
      subject: 'News'
    })
    expect(send.mock.calls[0]![0]).toMatchObject({ from: `Coach Watts <${from}>` })
    expect(send.mock.calls[0]![0].replyTo).toBe(replyTo)
  })

  it('queues a localized subscription subject for the purchased tier', async () => {
    vi.stubEnv('DISABLE_EMAILS', 'true')
    user.uiLanguage = 'de-DE'
    vi.mocked(prisma.emailDelivery.create).mockImplementation((async ({ data }: any) => ({
      ...row,
      ...data
    })) as any)
    const result = await EmailDeliveryService.runSendEmail({
      userId: user.id,
      templateKey: 'SubscriptionStarted',
      eventKey: 'subscription',
      audience: 'TRANSACTIONAL',
      subject: 'Welcome to Coach Watts SUPPORTER!',
      props: { tier: 'SUPPORTER' }
    })
    expect(result?.status).toBe('QUEUED')
    expect(vi.mocked(prisma.emailDelivery.create).mock.calls[0]![0].data.metadata).toMatchObject({
      lang: 'de',
      copy: { heading: 'Supporter ist aktiv', action: 'Coach Watts öffnen' }
    })
    expect(vi.mocked(prisma.emailDelivery.create).mock.calls[0]![0].data.subject).toBe(
      'Willkommen bei Coach Watts Supporter!'
    )
    expect(send).not.toHaveBeenCalled()
  })

  for (const status of ['QUEUED', 'FAILED']) {
    for (const gate of ['global', 'template', 'status', 'suppression', 'deactivated']) {
      it(`suppresses ${status} after ${gate} changes following queueing`, async () => {
        vi.stubEnv('DISABLE_EMAILS', 'true')
        vi.mocked(prisma.emailDelivery.create).mockImplementation((async ({ data }: any) => {
          Object.assign(row, data)
          return { ...row }
        }) as any)
        const queued = await EmailDeliveryService.runSendEmail({
          userId: user.id,
          toEmail: row.toEmail,
          templateKey: row.templateKey,
          audience: row.audience,
          eventKey: 'test',
          subject: row.subject,
          props: { workoutTitle: 'Ride', workoutId: 'workout-1' }
        })
        expect(queued?.status).toBe('QUEUED')
        expect(send).not.toHaveBeenCalled()
        row.status = status
        if (gate === 'global') user.emailPreferences[0].globalUnsubscribe = true
        if (gate === 'template') user.emailPreferences[0].workoutAnalysis = false
        if (gate === 'status') user.emailStatus = 'BOUNCED'
        if (gate === 'suppression') suppression = { active: true }
        if (gate === 'deactivated') user.deactivatedAt = new Date('2026-01-01T00:00:00Z')
        const result = await EmailDeliveryService.dispatch(row.id)
        expect(result.status).toBe('SUPPRESSED')
        expect(result.errorMessage).toBeTruthy()
        expect(result.errorMessage).not.toContain('@')
        expect(send).not.toHaveBeenCalled()
        if (gate !== 'deactivated') {
          expect(prisma.emailSuppression.findFirst).toHaveBeenLastCalledWith({
            where: { email: 'destination@example.com', active: true }
          })
        }
      })
    }
  }

  it('skips queueing non-transactional emails for deactivated accounts while allowing transactional ones', async () => {
    vi.stubEnv('DISABLE_EMAILS', 'true')
    vi.mocked(prisma.emailDelivery.create).mockImplementation((async ({ data }: any) => {
      Object.assign(row, data)
      return { ...row }
    }) as any)
    user.deactivatedAt = new Date('2026-01-01T00:00:00Z')

    const engagementResult = await EmailDeliveryService.runSendEmail({
      userId: user.id,
      toEmail: row.toEmail,
      templateKey: 'WorkoutAnalysisReady',
      audience: 'ENGAGEMENT',
      eventKey: 'test',
      subject: row.subject,
      props: { workoutTitle: 'Ride', workoutId: 'workout-1' }
    })
    expect(engagementResult).toBeUndefined()
    expect(prisma.emailDelivery.create).not.toHaveBeenCalled()

    const transactionalResult = await EmailDeliveryService.runSendEmail({
      userId: user.id,
      toEmail: row.toEmail,
      templateKey: 'AccountDeletionScheduled',
      audience: 'TRANSACTIONAL',
      eventKey: 'ACCOUNT_DELETION_SCHEDULED',
      subject: 'Deletion scheduled',
      props: { name: 'Athlete', initiatedBy: 'self', requestedAt: '2026-01-01T00:00:00Z' }
    })
    expect(transactionalResult?.status).toBe('QUEUED')
  })

  it('looks up address-only recipients and checks their preferences', async () => {
    row.userId = null
    user.emailPreferences[0].globalUnsubscribe = true
    expect((await EmailDeliveryService.dispatch(row.id)).status).toBe('SUPPRESSED')
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: row.toEmail },
      include: { emailPreferences: true }
    })
    expect(send).not.toHaveBeenCalled()
  })

  it('suppresses an address with no matching user', async () => {
    row.userId = null
    user = null
    suppression = { active: true }
    expect((await EmailDeliveryService.dispatch(row.id)).status).toBe('SUPPRESSED')
    expect(send).not.toHaveBeenCalled()
  })

  it.each(['ENGAGEMENT', 'MARKETING', 'TRANSACTIONAL'])(
    'sends eligible %s with delivery idempotency',
    async (audience) => {
      row.audience = audience
      if (audience === 'TRANSACTIONAL') {
        user.deactivatedAt = new Date('2026-01-01T00:00:00Z')
        user.emailStatus = 'BOUNCED'
        user.emailPreferences[0].globalUnsubscribe = true
        user.emailPreferences[0].workoutAnalysis = false
        suppression = { active: true }
      }
      expect((await EmailDeliveryService.dispatch(row.id)).status).toBe('SENT')
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: row.toEmail }), {
        idempotencyKey: row.id
      })
    }
  )

  it('does not send or suppress when another dispatcher wins the lock', async () => {
    vi.mocked(prisma.emailDelivery.updateMany).mockResolvedValue({ count: 0 })
    await expect(EmailDeliveryService.dispatch(row.id)).rejects.toThrow('already being sent')
    expect(prisma.emailDelivery.update).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('leaves a duplicate job of an email in flight to its next attempt (CW-1215)', async () => {
    vi.stubEnv('DISABLE_EMAILS', 'false')
    row.status = 'SENDING'
    vi.mocked(prisma.emailDelivery.create).mockRejectedValue({
      code: 'P2002',
      meta: { target: ['idempotencyKey'] }
    })
    const attempt = () =>
      EmailDeliveryService.runSendEmail({
        userId: user.id,
        templateKey: row.templateKey,
        audience: row.audience,
        eventKey: 'test',
        subject: row.subject,
        props: { workoutTitle: 'Ride', workoutId: 'workout-1' },
        idempotencyKey: 'workout-1'
      })

    await expect(attempt()).rejects.toBeInstanceOf(EmailNotSendableError)

    row.status = 'SENT'
    await expect(attempt()).resolves.toMatchObject({ skipped: true, reason: 'Duplicate' })
    expect(send).not.toHaveBeenCalled()
  })

  it.each(['SENT', 'SUPPRESSED', 'SENDING'])('protects %s deliveries', async (status) => {
    row.status = status
    await expect(EmailDeliveryService.dispatch(row.id)).rejects.toThrow('not in a sendable state')
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    [429, true],
    [503, true],
    [422, false]
  ])('preserves retry classification for %s', async (statusCode, retryable) => {
    send.mockResolvedValue({ error: { message: 'Provider failed', statusCode } })
    await expect(EmailDeliveryService.dispatch(row.id)).rejects.toMatchObject({
      name: 'EmailDispatchError',
      retryable
    })
    expect(row.status).toBe('FAILED')
  })

  it('marks network errors failed for retry', async () => {
    send.mockRejectedValue(new Error('Network unavailable'))
    await expect(EmailDeliveryService.dispatch(row.id)).rejects.toThrow('Network unavailable')
    expect(row.status).toBe('FAILED')
  })
})
