import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findAdviceToSend } from '../../server/utils/daily-recommendation-delivery'
import { emailNewRecommendation } from '../../server/utils/daily-recommendation-email'
import { prisma } from '../../server/utils/db'
import { EmailDeliveryService } from '../../server/utils/services/emailDeliveryService'
import {
  findTodaysRecommendationRun,
  logManualRecommendation
} from '../../server/utils/recommendation-inputs'
import { renewRecommendationAfterSync } from '../../server/utils/recommendation-renewal'
import { dispatchTask } from '../../server/utils/task-dispatcher'
import { dailyRecommendationEmailCron } from '../../trigger/daily-recommendation-email'

const h = vi.hoisted(() => ({ send: vi.fn() }))

vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (original) => ({
  ...(await original<object>()),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (definition: any) => definition
}))
vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  isTaskRunningForUser: vi.fn(async () => false)
}))
vi.mock('../../server/utils/email', () => ({ getResend: () => ({ emails: { send: h.send } }) }))

const prefix = 'daily-email-'
const ALL_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']

// A Monday
const NOW = '2026-11-09T07:00:00Z'
const today = new Date('2026-11-09T00:00:00Z')

async function athlete(
  name: string,
  {
    user = {},
    preference = {},
    workoutAt = '2026-11-07T10:00:00Z'
  }: { user?: object; preference?: object; workoutAt?: string | null } = {}
) {
  const id = prefix + name
  await prisma.user.create({
    data: {
      id,
      email: `${id}@example.test`,
      name,
      timezone: 'UTC',
      aiAutoAnalyzeReadiness: true,
      emailPreferences: {
        create: {
          dailyCoach: true,
          dailyCoachTime: '07:00',
          dailyCoachDays: ALL_DAYS,
          createdAt: new Date('2026-06-01T10:00:00Z'),
          consentUpdatedAt: new Date('2026-06-01T10:05:00Z'),
          ...preference
        }
      },
      ...(workoutAt && {
        workouts: {
          create: {
            externalId: id,
            source: 'manual',
            date: new Date(workoutAt),
            title: 'Ride',
            durationSec: 3600
          }
        }
      }),
      ...user
    }
  })
  return id
}

const recommend = (userId: string, data: object = {}) =>
  prisma.activityRecommendation.create({
    data: {
      userId,
      date: today,
      recommendation: 'reduce_intensity',
      confidence: 1,
      reasoning: 'Tired',
      status: 'COMPLETED',
      analysisJson: { guardrails: { targetPlannedWorkout: { id: 'planned' } } },
      ...data
    }
  })

const tick = (now = NOW) => {
  vi.setSystemTime(new Date(now))
  return (dailyRecommendationEmailCron as any).run()
}

const dispatched = (task: string) =>
  vi
    .mocked(dispatchTask)
    .mock.calls.filter(([id]) => id === task)
    .map(([, payload]) => payload)
const names = (task: string) =>
  dispatched(task)
    .map((payload) => payload.userId.slice(prefix.length))
    .sort()

async function clean() {
  const mine = { userId: { startsWith: prefix } }
  await prisma.emailDelivery.deleteMany({ where: mine })
  await prisma.auditLog.deleteMany({ where: mine })
  await prisma.emailSuppression.deleteMany({ where: { email: { startsWith: prefix } } })
  await prisma.user.deleteMany({ where: { id: { startsWith: prefix } } })
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.stubEnv('DISABLE_EMAILS', '')
  vi.stubEnv('CW_DISABLE_EMAILS', '')
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) })
  await clean()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe('who gets the daily email (CW-1337)', () => {
  it('leaves out everyone who did not ask for it, is gone or has stopped training', async () => {
    await athlete('active')
    await athlete('off', { preference: { dailyCoach: false } })
    await athlete('never-saved', {
      preference: { consentUpdatedAt: new Date('2026-06-01T10:00:00.004Z') }
    })
    await athlete('unsubscribed', { preference: { globalUnsubscribe: true } })
    await athlete('other-day', { preference: { dailyCoachDays: ['TUESDAY'] } })
    await athlete('later', { preference: { dailyCoachTime: '09:00' } })
    await athlete('deactivated', { user: { deactivatedAt: new Date() } })
    await athlete('bounced', { user: { emailStatus: 'BOUNCED' } })
    await athlete('stopped', { workoutAt: '2026-10-20T10:00:00Z' })
    const suppressed = await athlete('suppressed')
    await prisma.emailSuppression.create({
      data: { email: `${suppressed}@example.test`, reason: 'MANUAL' }
    })
    await athlete('sleeper', {
      workoutAt: null,
      user: { wellness: { create: { date: new Date('2026-11-08'), sleepSecs: 27000 } } }
    })
    await athlete('carried-over', {
      workoutAt: null,
      user: {
        wellness: { create: { date: new Date('2026-11-08'), ctl: 1, weight: 70, restingHr: 50 } }
      }
    })
    const preferences = await prisma.emailPreference.findMany({ orderBy: { id: 'asc' } })

    await tick()

    expect(names('recommend-today-activity')).toEqual(['active', 'sleeper'])
    expect(names('send-email')).toEqual([])
    expect(await prisma.emailPreference.findMany({ orderBy: { id: 'asc' } })).toEqual(preferences)
  })

  it.each([
    // 07:00 local, with the local weekday
    ['America/Los_Angeles', '2026-03-06T15:00:00Z', 'FRIDAY'],
    ['America/Los_Angeles', '2026-03-09T14:00:00Z', 'MONDAY'],
    ['Pacific/Auckland', '2026-11-08T18:00:00Z', 'MONDAY'],
    ['Asia/Kathmandu', '2026-11-09T01:15:00Z', 'MONDAY'],
    ['Asia/Kolkata', '2026-11-09T01:30:00Z', 'MONDAY']
  ])('uses the local day and time in %s at %s', async (timezone, now, day) => {
    const workoutAt = new Date(Date.parse(now) - 86_400_000).toISOString()
    await athlete('here', { workoutAt, user: { timezone }, preference: { dailyCoachDays: [day] } })
    await athlete('wrong-day', {
      workoutAt,
      user: { timezone },
      preference: { dailyCoachDays: ALL_DAYS.filter((d) => d !== day) }
    })

    await tick(new Date(Date.parse(now) - 30 * 60_000).toISOString())
    await tick(new Date(Date.parse(now) + 60 * 60_000).toISOString())
    expect(names('recommend-today-activity')).toEqual([])
    await tick(now)
    expect(names('recommend-today-activity')).toEqual(['here'])
  })

  it('skips an unusable timezone without stopping the others', async () => {
    await athlete('broken', { user: { timezone: 'Nope/Zone' } })
    await athlete('fine')

    await tick()

    expect(names('recommend-today-activity')).toEqual(['fine'])
  })

  it('does nothing while emails are switched off', async () => {
    await athlete('active')
    vi.stubEnv('DISABLE_EMAILS', 'true')

    expect(await tick()).toMatchObject({ skipped: true })
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

describe('what the job sends or starts', () => {
  it("emails today's latest completed recommendation without a new AI run", async () => {
    const id = await athlete('done', { user: { aiAutoAnalyzeReadiness: false } })
    await recommend(id, { createdAt: new Date('2026-11-09T04:00:00Z'), reasoning: 'Old' })
    await recommend(id, { createdAt: new Date('2026-11-09T05:00:00Z') })
    await recommend(id, { createdAt: new Date('2026-11-09T06:00:00Z'), status: 'FAILED' })

    await tick()

    expect(dispatched('recommend-today-activity')).toEqual([])
    expect(dispatched('send-email')).toEqual([
      expect.objectContaining({
        idempotencyKey: `daily-recommendation:${id}:2026-11-09`,
        subject: "Today's training: REDUCE INTENSITY",
        props: expect.objectContaining({ reasoning: 'Tired', date: 'Monday, Nov 9' })
      })
    ])
  })

  it('sends nothing after the latest advice was dismissed, and starts none', async () => {
    const id = await athlete('dismissed')
    const first = await recommend(id, { createdAt: new Date('2026-11-09T05:00:00Z') })
    await recommend(id, { status: 'DISMISSED', createdAt: new Date('2026-11-09T05:15:00Z') })
    await tick()
    expect(dispatchTask).not.toHaveBeenCalled()

    const user = await prisma.user.findUniqueOrThrow({ where: { id } })
    expect(await findAdviceToSend(user, `DAILY_RECOMMENDATION_${first.id}`)).toEqual({
      withheld: 'Daily recommendation was dismissed'
    })
  })

  it('words a session on a day without a plan as optional', async () => {
    const id = await athlete('free-day')
    await recommend(id, {
      recommendation: 'modify',
      analysisJson: { guardrails: { targetPlannedWorkout: null } }
    })

    await tick()

    expect(dispatched('send-email')[0].subject).toBe("Today's training: OPTIONAL SESSION")
  })

  it('starts AI only where automatic analysis is allowed', async () => {
    await athlete('allowed')
    await athlete('switched-off', { user: { aiAutoAnalyzeReadiness: false } })
    await athlete('no-consent', { user: { aiConsentGranted: false } })

    await tick()

    expect(dispatched('recommend-today-activity')).toEqual([
      expect.objectContaining({
        userId: `${prefix}allowed`,
        source: 'AUTOMATIC',
        emailForDay: '2026-11-09'
      })
    ])
  })

  it('starts one run a day, also when it fails', async () => {
    await athlete('unlucky')

    for (const time of ['06:45', '07:00', '07:15', '07:30', '07:45']) {
      await tick(`2026-11-09T${time}:00Z`)
    }
    expect(names('recommend-today-activity')).toEqual(['unlucky'])

    await tick('2026-11-10T07:00:00Z')
    expect(names('recommend-today-activity')).toEqual(['unlucky', 'unlucky'])
  })

  it('waits for a run that a sync has just started', async () => {
    const userId = await athlete('syncing')
    await prisma.auditLog.create({
      data: {
        userId,
        action: 'AUTO_ANALYZE_READINESS',
        metadata: { source: 'ingest-all' },
        createdAt: new Date('2026-11-09T06:40:00Z')
      }
    })

    await tick('2026-11-09T06:45:00Z')
    expect(dispatchTask).not.toHaveBeenCalled()
    await tick('2026-11-09T07:15:00Z')
    expect(names('recommend-today-activity')).toEqual(['syncing'])
  })

  it('waits for a recommendation that the athlete has just asked for', async () => {
    const id = await athlete('asking')
    await recommend(id, {
      status: 'PROCESSING',
      recommendation: 'pending',
      createdAt: new Date('2026-11-09T06:55:00Z')
    })

    await tick()
    expect(dispatchTask).not.toHaveBeenCalled()
    // Its run was lost.
    await tick('2026-11-09T07:45:00Z')
    expect(names('recommend-today-activity')).toEqual(['asking'])
  })

  it('sends the renewed recommendation instead of the one it replaces (CW-1346)', async () => {
    const id = await athlete('renewing')
    await recommend(id, { createdAt: new Date('2026-11-09T05:00:00Z'), reasoning: 'Old' })
    const renewed = await recommend(id, {
      createdAt: new Date('2026-11-09T06:44:00Z'),
      status: 'PROCESSING',
      reasoning: 'New'
    })

    await tick('2026-11-09T06:45:00Z')
    expect(dispatchTask).not.toHaveBeenCalled()

    await prisma.activityRecommendation.update({
      where: { id: renewed.id },
      data: { status: 'COMPLETED' }
    })
    await tick('2026-11-09T07:00:00Z')
    expect(dispatched('send-email').map(({ props }) => props.reasoning)).toEqual(['New'])
  })

  it.each([
    ['its run was lost', '2026-11-09T06:44:00Z', '2026-11-09T07:30:00Z'],
    ['the window closes', '2026-11-09T07:40:00Z', '2026-11-09T07:45:00Z']
  ])('sends the older recommendation when %s (CW-1346)', async (_name, createdAt, now) => {
    const id = await athlete('fallback')
    await recommend(id, { createdAt: new Date('2026-11-09T05:00:00Z'), reasoning: 'Old' })
    await recommend(id, { createdAt: new Date(createdAt), status: 'PROCESSING' })

    await tick(now)

    expect(dispatched('send-email').map(({ props }) => props.reasoning)).toEqual(['Old'])
  })

  it('does not wait for a sync run that has finished (CW-1346)', async () => {
    const userId = await athlete('synced')
    await prisma.auditLog.create({
      data: {
        userId,
        action: 'AUTO_ANALYZE_READINESS',
        metadata: { source: 'ingest-all' },
        createdAt: new Date('2026-11-09T06:30:00Z')
      }
    })
    await recommend(userId, { createdAt: new Date('2026-11-09T06:33:00Z') })

    await tick('2026-11-09T06:45:00Z')

    expect(names('send-email')).toEqual(['synced'])
  })

  it('knows whether a later sync brought anything new (CW-1346)', async () => {
    const night = { date: today, hrv: 60, sleepSecs: 27000 }
    const userId = await athlete('resync', { user: { wellness: { create: night } } })
    const wellness = { where: { userId, date: today } }
    const isCurrent = async () => (await findTodaysRecommendationRun(userId, today)).isCurrent

    expect(await isCurrent()).toBe(false)
    await tick('2026-11-09T06:45:00Z')
    // Still running, or failed
    expect(await isCurrent()).toBe(false)

    // The database sets the time of the audit entry.
    await recommend(userId, { createdAt: new Date('2099-01-01T00:00:00Z') })
    await prisma.wellness.updateMany({ ...wellness, data: { hrv: 60, ctl: 51 } })
    expect(await isCurrent()).toBe(true)

    await prisma.wellness.updateMany({ ...wellness, data: { hrv: 45 } })
    expect(await isCurrent()).toBe(false)
    await prisma.wellness.updateMany({ ...wellness, data: { hrv: 60 } })
    expect(await isCurrent()).toBe(true)

    // Unanswered questions are not feedback.
    const question = { id: 'q', text: 'Any pain?' }
    const { id } = await prisma.dailyCheckin.create({
      data: { userId, date: today, questions: [question] }
    })
    expect(await isCurrent()).toBe(true)
    const answer = (questions: any[]) =>
      prisma.dailyCheckin.update({ where: { id }, data: { questions } })
    await answer([{ ...question, answer: 'YES' }])
    expect(await isCurrent()).toBe(false)
    await answer([question])

    await prisma.workout.updateMany({ where: { userId }, data: { feel: 1 } })
    expect(await isCurrent()).toBe(false)
    await prisma.workout.updateMany({ where: { userId }, data: { feel: null } })
    expect(await isCurrent()).toBe(true)

    await prisma.calendarNote.create({
      data: { userId, startDate: today, title: 'Sick', category: 'SICK', externalId: 'sick' }
    })
    expect(await isCurrent()).toBe(false)
  })

  it.each([
    ['renews', true],
    ['does not send', false]
  ])('%s advice for a race that was deleted (CW-1451)', async (_name, aiAutoAnalyzeReadiness) => {
    const id = await athlete('cancelled', { user: { aiAutoAnalyzeReadiness } })
    const race = { userId: id, title: 'Race', date: new Date('2026-11-12') }
    await prisma.event.create({ data: race })
    await logManualRecommendation(id, today)
    // The database sets the time of the audit entry.
    await prisma.auditLog.updateMany({
      where: { userId: id },
      data: { createdAt: new Date('2026-11-09T05:00:00Z') }
    })
    await recommend(id, { createdAt: new Date('2026-11-09T05:05:00Z'), reasoning: 'Taper' })
    await prisma.event.deleteMany({ where: { userId: id } })

    await tick()

    expect(names('send-email')).toEqual([])
    expect(dispatched('recommend-today-activity')).toEqual(
      aiAutoAnalyzeReadiness
        ? [expect.objectContaining({ userId: id, isRenewal: true, emailForDay: '2026-11-09' })]
        : []
    )
  })

  it('does not send old race advice after its renewal failed (CW-1451)', async () => {
    const id = await athlete('failed', { user: { aiAutoAnalyzeReadiness: false } })
    await prisma.event.create({ data: { userId: id, title: 'Race', date: new Date('2026-11-12') } })
    const log = async (createdAt: string) => {
      await logManualRecommendation(id, today)
      const { id: entry } = await prisma.auditLog.findFirstOrThrow({
        where: { userId: id },
        orderBy: { createdAt: 'desc' }
      })
      await prisma.auditLog.update({
        where: { id: entry },
        data: { createdAt: new Date(createdAt) }
      })
    }
    await log('2026-11-09T05:00:00Z')
    await recommend(id, { createdAt: new Date('2026-11-09T05:05:00Z'), reasoning: 'Taper' })
    await prisma.event.deleteMany({ where: { userId: id } })
    // A run without the race started, but left no advice.
    await log('2026-11-09T05:30:00Z')

    await tick()

    expect(names('send-email')).toEqual([])
  })

  it.each([
    ['holds back', 'a race within its taper', { date: new Date('2026-11-12') }, []],
    ['still sends', 'a later race (CW-1451)', { date: new Date('2026-11-20') }, ['entered']],
    [
      'still sends',
      'a training race',
      { date: new Date('2026-11-12'), priority: 'C' as const },
      ['entered']
    ]
  ])('%s advice from before %s was added (CW-1540)', async (_verb, _name, race, sent) => {
    const id = await athlete('entered')
    await logManualRecommendation(id, today)
    await prisma.auditLog.updateMany({
      where: { userId: id },
      data: { createdAt: new Date('2026-11-09T05:00:00Z') }
    })
    await recommend(id, { createdAt: new Date('2026-11-09T05:05:00Z') })
    await prisma.event.create({ data: { userId: id, title: 'Race', ...race } })

    await tick()

    expect(names('send-email')).toEqual(sent)
  })

  describe('advice made before the plan or the health changed (CW-1503)', () => {
    const planned = { externalId: 'hard', date: today, title: 'VO2max', type: 'Ride', tss: 90 }
    const advised = async (name: string, user: object = {}) => {
      const id = await athlete(name, { user: { plannedWorkouts: { create: planned }, ...user } })
      await logManualRecommendation(id, today)
      await prisma.auditLog.updateMany({
        where: { userId: id },
        data: { createdAt: new Date('2026-11-09T05:00:00Z') }
      })
      await recommend(id, { createdAt: new Date('2026-11-09T05:05:00Z') })
      return id
    }
    const plan = (userId: string, data: object) =>
      prisma.plannedWorkout.updateMany({ where: { userId }, data })
    const fallIll = (userId: string) =>
      prisma.calendarNote.create({
        data: {
          userId,
          title: 'Flu',
          category: 'SICK',
          externalId: 'flu',
          startDate: today,
          endDate: new Date('2026-11-12')
        }
      })

    it.each<[string, (id: string) => Promise<unknown>]>([
      ['an illness', fallIll],
      [
        'an illness in a plain note',
        (userId) =>
          prisma.calendarNote.create({
            data: {
              userId,
              title: 'Sick today',
              category: 'NOTE',
              externalId: 'plain',
              startDate: today
            }
          })
      ],
      ['a session moved to another day', (id) => plan(id, { date: new Date('2026-11-11') })],
      ['another session', (id) => plan(id, { title: 'Easy', durationSec: 1800, tss: 20 })],
      ['a skipped session', (id) => plan(id, { completionStatus: 'SKIPPED' })]
    ])('is renewed instead of sent after %s', async (_name, change) => {
      const id = await advised('changed')
      await change(id)
      await tick()
      expect(names('send-email')).toEqual([])
      expect(dispatched('recommend-today-activity')).toEqual([
        expect.objectContaining({ userId: id, isRenewal: true, emailForDay: '2026-11-09' })
      ])
    })

    it('is only withheld without automatic analysis', async () => {
      const id = await advised('manual', { aiAutoAnalyzeReadiness: false })
      await fallIll(id)
      await tick()
      expect(dispatchTask).not.toHaveBeenCalled()
    })

    it.each<[string, (id: string) => Promise<unknown>]>([
      ['a session that is done', (id) => plan(id, { completed: true })],
      [
        'an errand in the calendar',
        (userId) =>
          prisma.calendarNote.create({
            data: {
              userId,
              title: 'Dentist at 9, will be late',
              category: 'NOTE',
              externalId: 'dentist',
              startDate: today
            }
          })
      ],
      ['generated steps', (id) => plan(id, { description: '- 60m', tss: 95 })],
      [
        'new recovery values',
        (userId) => prisma.wellness.create({ data: { userId, date: today, hrv: 45 } })
      ]
    ])('is still sent, without another AI run, after %s', async (_name, change) => {
      await change(await advised('same'))
      await tick()
      expect(names('send-email')).toEqual(['same'])
      expect(names('recommend-today-activity')).toEqual([])
    })
  })

  it('starts the same first run as a sync at that moment (CW-1503)', async () => {
    const id = await athlete('both')
    vi.setSystemTime(new Date(NOW))
    const both: any[] = []
    let release = () => {}
    const started = new Promise<void>((resolve) => (release = resolve))
    // Neither notes its run before the other one has started its job.
    vi.mocked(dispatchTask).mockImplementation(async (_task, payload, options) => {
      both.push({ job: options!.id, run: payload.run.id })
      if (both.length === 2) release()
      await started
      return { id: 'job' }
    })
    await Promise.all([tick(), renewRecommendationAfterSync(id, 'UTC', true)])
    expect(both).toHaveLength(2)
    expect(both[0]).toEqual(both[1])
    expect(await prisma.auditLog.count({ where: { userId: id } })).toBe(1)
  })

  it('starts nothing next to a run that a sync started after the athletes were read (CW-1503)', async () => {
    const id = await athlete('late')
    const read = prisma.auditLog.findMany.bind(prisma.auditLog)
    const spy = vi.spyOn(prisma.auditLog, 'findMany').mockImplementationOnce(((args: any) =>
      read(args).then(async (entries: unknown) => {
        await renewRecommendationAfterSync(id, 'UTC', true)
        return entries
      })) as any)
    try {
      expect(await tick()).toMatchObject({ started: 0 })
    } finally {
      spy.mockRestore()
    }
    expect(names('recommend-today-activity')).toEqual(['late'])
  })

  it('goes on after an athlete that fails, and spreads the starts', async () => {
    for (const name of ['a', 'b', 'c']) await athlete(name)
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('Redis is busy'))

    expect(await tick()).toEqual({ success: false, due: 3, emailed: 0, started: 2, failed: 1 })
    // Each start first reads its data, so they may come in another order.
    const delays = vi.mocked(dispatchTask).mock.calls.map(([, , options]) => options?.delay ?? 0)
    expect(delays.map(Number).sort((a, b) => a - b)).toEqual([0, 15_000, 30_000])
  })
})

describe('one email a day', () => {
  beforeEach(() => {
    vi.stubEnv('INTERNAL_API_TOKEN', 'test')
    vi.stubEnv('NUXT_AUTH_SECRET', 'test')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ html: '<p>Hi</p>', text: 'Hi' }))
    )
    h.send.mockImplementation(async () => ({ data: { id: crypto.randomUUID() }, error: null }))
  })

  const fromSync = (userId: string, recommendationId: string) =>
    emailNewRecommendation({
      userId,
      today,
      eventKey: `DAILY_RECOMMENDATION_${recommendationId}`,
      decision: 'REST',
      reasoning: 'Renewed',
      source: 'AUTOMATIC',
      timezone: 'UTC',
      preferences: {
        createdAt: new Date('2026-06-01T10:00:00Z'),
        consentUpdatedAt: new Date('2026-06-01T10:05:00Z'),
        dailyCoach: true,
        globalUnsubscribe: false,
        dailyCoachDays: ALL_DAYS,
        dailyCoachTime: '07:00'
      }
    })
  const deliver = (payload: any, runId: string) =>
    EmailDeliveryService.runSendEmail(payload, { runId })

  it('is not queued for an account that is deactivated', async () => {
    const id = await athlete('gone', { user: { deactivatedAt: new Date(NOW) } })
    await fromSync(id, 'recommendation')
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each(['job first', 'sync first'])('sends once with the %s', async (order) => {
    const id = await athlete('once')
    const { id: recommendationId } = await recommend(id)
    if (order === 'job first') await tick()
    await fromSync(id, recommendationId)
    if (order === 'sync first') await tick()

    const [first, second] = dispatched('send-email')
    await deliver(first, 'run-1')
    // Beyond the cooldown of the template, so that only the key can stop the second one.
    vi.setSystemTime(new Date('2026-11-09T09:30:00Z'))
    await prisma.emailDelivery.updateMany({
      where: { userId: id },
      data: { createdAt: new Date(NOW) }
    })
    expect(await deliver(second, 'run-2')).toMatchObject({ skipped: true, reason: 'Duplicate' })
    expect(h.send).toHaveBeenCalledTimes(1)

    // Neither a later run of the job nor a renewed recommendation sends another one.
    await recommend(id, { reasoning: 'Newer' })
    vi.mocked(dispatchTask).mockClear()
    await tick('2026-11-09T07:45:00Z')
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('sends once when both paths deliver at the same moment', async () => {
    const id = await athlete('race')
    const { id: recommendationId } = await recommend(id)
    await tick()
    await fromSync(id, recommendationId)

    const [first, second] = dispatched('send-email')
    await Promise.allSettled([deliver(first, 'run-1'), deliver(second, 'run-2')])

    expect(h.send).toHaveBeenCalledTimes(1)
    expect(await prisma.emailDelivery.count({ where: { userId: id } })).toBe(1)
  })

  it('uses one queue job for both paths', async () => {
    const id = await athlete('one-job')
    const { id: recommendationId } = await recommend(id)
    await tick()
    await fromSync(id, recommendationId)

    const ids = vi.mocked(dispatchTask).mock.calls.map(([, , options]) => options?.id)
    expect(ids).toEqual(
      Array(2).fill(
        `daily-recommendation:${id}:2026-11-09:DAILY_RECOMMENDATION_${recommendationId}`
      )
    )
  })
})

describe('advice that changed before its email went out (CW-1540)', () => {
  beforeEach(() => {
    vi.stubEnv('INTERNAL_API_TOKEN', 'test')
    vi.stubEnv('NUXT_AUTH_SECRET', 'test')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ html: '<p>ok</p>', text: 'ok' }))
    )
    h.send.mockResolvedValue({ data: { id: 'provider' } })
  })

  const deliver = (payload: any, runId: string) =>
    EmailDeliveryService.runSendEmail(payload, { runId })
  const deliveries = (userId: string) => prisma.emailDelivery.findMany({ where: { userId } })
  const logged = async (userId: string) => {
    await logManualRecommendation(userId, today)
    // The database sets the time of the audit entry.
    await prisma.auditLog.updateMany({
      where: { userId },
      data: { createdAt: new Date('2026-11-09T05:00:00Z') }
    })
  }
  const advise = (userId: string, data: object = {}) =>
    recommend(userId, {
      createdAt: new Date('2026-11-09T05:05:00Z'),
      recommendation: 'proceed',
      reasoning: 'Fresh',
      ...data
    })

  /** Advice that the job queued, before anything changed. */
  const queued = async (name: string, user: object = {}) => {
    const id = await athlete(name, { user })
    await logged(id)
    await advise(id)
    await tick()
    const [payload] = dispatched('send-email')
    vi.mocked(dispatchTask).mockClear()
    return { id, payload }
  }
  const flu = (userId: string) =>
    prisma.calendarNote.create({
      data: { userId, title: 'Flu', category: 'SICK', externalId: 'flu', startDate: today }
    })

  it('sends the advice that replaced the queued one', async () => {
    const { id, payload } = await queued('replaced')
    const newer = await advise(id, {
      createdAt: new Date('2026-11-09T06:00:00Z'),
      recommendation: 'rest',
      reasoning: 'Rest now'
    })

    await deliver(payload, 'run-1')

    expect(h.send).toHaveBeenCalledTimes(1)
    expect(await deliveries(id)).toMatchObject([
      {
        eventKey: `DAILY_RECOMMENDATION_${newer.id}`,
        metadata: { recommendation: 'Rest day', reasoning: 'Rest now' }
      }
    ])
  })

  it('sends nothing that turned misleading and keeps the day open', async () => {
    const { id, payload } = await queued('ill', { aiAutoAnalyzeReadiness: false })
    await flu(id)

    await deliver(payload, 'run-1')

    expect(h.send).not.toHaveBeenCalled()
    expect(await deliveries(id)).toEqual([])
  })

  it('sends nothing after the athlete deleted the advice', async () => {
    const { id, payload } = await queued('wiped')
    await prisma.activityRecommendation.deleteMany({ where: { userId: id } })

    await deliver(payload, 'run-1')

    expect(h.send).not.toHaveBeenCalled()
    expect(await deliveries(id)).toEqual([])
  })

  const added = {
    externalId: 'added',
    date: today,
    title: 'Long ride',
    type: 'Ride',
    durationSec: 7200,
    tss: 120
  }

  it('sends nothing about an empty day after a session was added', async () => {
    const { id, payload } = await queued('added', { aiAutoAnalyzeReadiness: false })
    await prisma.plannedWorkout.create({ data: { userId: id, ...added } })

    await deliver(payload, 'run-1')

    expect(h.send).not.toHaveBeenCalled()
  })

  it('sends advice whose own acceptance added the session', async () => {
    const { id, payload } = await queued('accepted', { aiAutoAnalyzeReadiness: false })
    const session = await prisma.plannedWorkout.create({ data: { userId: id, ...added } })
    await prisma.activityRecommendation.updateMany({
      where: { userId: id },
      data: {
        userAccepted: true,
        analysisJson: {
          acceptance: {
            plannedWorkoutId: session.id,
            before: null,
            after: { title: 'Long ride', type: 'Ride', durationSec: 7200, tss: 120 }
          }
        }
      }
    })

    await deliver(payload, 'run-1')

    expect(h.send).toHaveBeenCalledTimes(1)
  })

  it('frees the day of a stored email that turned misleading before it went out', async () => {
    const { id, payload } = await queued('stored', { aiAutoAnalyzeReadiness: false })
    vi.stubEnv('DISABLE_EMAILS', 'true')
    await deliver(payload, 'run-1')
    const [stored] = await deliveries(id)
    await flu(id)

    await EmailDeliveryService.dispatch(stored!.id)

    expect(h.send).not.toHaveBeenCalled()
    expect(await deliveries(id)).toMatchObject([{ status: 'SUPPRESSED', idempotencyKey: null }])
  })

  it('does not send a queued email of an earlier day that names no day', async () => {
    const { id, payload } = await queued('yesterday')
    const { localDay: _localDay, ...props } = payload.props
    vi.setSystemTime(new Date('2026-11-10T07:00:00Z'))

    await deliver({ ...payload, props }, 'run-1')

    expect(h.send).not.toHaveBeenCalled()
    expect(await deliveries(id)).toEqual([])
  })

  const session = { externalId: 'due', date: today, title: 'VO2max', type: 'Ride', tss: 90 }

  it.each([
    ['done', { completed: true, completionStatus: 'COMPLETED' }],
    ['skipped', { completionStatus: 'SKIPPED' }]
  ])('does not email advice on a session that is %s', async (name, change) => {
    const id = await athlete(name, {
      user: { aiAutoAnalyzeReadiness: false, plannedWorkouts: { create: session } }
    })
    const planned = await prisma.plannedWorkout.findFirstOrThrow({ where: { userId: id } })
    await advise(id, {
      analysisJson: { guardrails: { targetPlannedWorkout: { id: planned.id } } }
    })
    await prisma.plannedWorkout.update({ where: { id: planned.id }, data: change })

    await tick()

    expect(names('send-email')).toEqual([])
  })

  it.each([
    ['a note added later', { userNotes: 'Fever, feeling terrible' }, []],
    ['an answer given later', { questions: [{ id: 'q', text: 'Ill?', answer: 'YES' }] }, []],
    ['a harmless note', { userNotes: 'Slept well, all fine' }, ['checked']],
    [
      'a harmless answer',
      { questions: [{ id: 'q', text: 'Any pain today?', answer: 'NO' }] },
      ['checked']
    ],
    ['nothing new', {}, ['checked']]
  ])('compares the check-in with the one of the advice: %s', async (_name, change, sent) => {
    const id = await athlete('checked', { user: { aiAutoAnalyzeReadiness: false } })
    const { id: checkin } = await prisma.dailyCheckin.create({
      data: { userId: id, date: today, questions: [], userNotes: 'Slept well' }
    })
    await logged(id)
    await advise(id)
    await prisma.dailyCheckin.update({ where: { id: checkin }, data: change })

    await tick()

    expect(names('send-email')).toEqual(sent)
  })

  const idle = { workoutAt: null, user: { aiAutoAnalyzeReadiness: true } }

  it('emails a returning athlete the recommendation of today, and starts none', async () => {
    const own = await athlete('returning', idle)
    await advise(own)
    const old = await athlete('yesterdays', idle)
    await advise(old, { date: new Date('2026-11-08') })

    await tick()

    expect(names('send-email')).toEqual(['returning'])
    expect(names('recommend-today-activity')).toEqual([])
  })
})
