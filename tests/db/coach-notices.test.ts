import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportRepository } from '../../server/utils/repositories/reportRepository'
import { prisma } from '../../server/utils/db'
import { sendExpoPushToUser } from '../../server/utils/expo-push'
import { generateStructuredAnalysis } from '../../server/utils/gemini'
import { dispatchTask } from '../../server/utils/task-dispatcher'
import { generateWeeklyReportTask } from '../../trigger/generate-weekly-report'
import { proactiveAlertsCron } from '../../trigger/proactive-alerts'
import { weeklySummaryCron } from '../../trigger/weekly-summary'

vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (original) => ({
  ...(await original<object>()),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (definition: any) => definition
}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../server/utils/expo-push', () => ({ sendExpoPushToUser: vi.fn() }))
vi.mock('../../server/utils/gemini', async (original) => ({
  ...(await original<object>()),
  generateStructuredAnalysis: vi.fn()
}))

const prefix = 'coach-notice-'
const TEMPLATE_ID = '00000000-0000-0000-0000-000000000002'
const DAY_MS = 86_400_000
// Sunday, 19:20 in Budapest and 13:20 in New York
const SUNDAY = '2026-11-08T18:20:00Z'
// Monday, 09:25 in Budapest
const MONDAY = '2026-11-09T08:25:00Z'
const before = (now: string, days: number) => new Date(new Date(now).getTime() - days * DAY_MS)
const day = (date: string) => new Date(`${date}T00:00:00Z`)

async function athlete(name: string, user: object = {}, workoutAt = '2026-11-05T10:00:00Z') {
  const id = prefix + name
  await prisma.user.create({
    data: {
      id,
      email: `${id}@example.test`,
      name,
      timezone: 'Europe/Budapest',
      uiLanguage: 'de',
      lastLoginAt: new Date('2026-11-07T10:00:00Z'),
      subscriptionTier: 'PRO',
      subscriptionStatus: 'ACTIVE',
      subscriptionPeriodEnd: new Date('2026-12-07T10:00:00Z'),
      workouts: {
        create: {
          externalId: id,
          source: 'manual',
          date: new Date(workoutAt),
          title: 'Ride',
          durationSec: 3600
        }
      },
      ...user
    }
  })
  return id
}

const FREE = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
const EXPIRED = {
  subscriptionStatus: 'CANCELED',
  subscriptionPeriodEnd: new Date('2026-10-01T10:00:00Z')
}
const AWAY = { lastLoginAt: new Date('2026-10-01T10:00:00Z') }

const run = (task: any, now: string) => {
  vi.setSystemTime(new Date(now))
  return task.run()
}
const short = (id: string) => id.slice(prefix.length)
/** The queue starts one run per id, also when a waiting report is queued again. */
const started = () =>
  [
    ...new Map(
      vi
        .mocked(dispatchTask)
        .mock.calls.map(([, payload, options]) => [options!.id, short(payload.userId)])
    ).values()
  ].sort()
const notified = async () =>
  (await prisma.userNotification.findMany({ where: { userId: { startsWith: prefix } } }))
    .map(({ userId }) => short(userId))
    .sort()

async function clean() {
  await prisma.auditLog.deleteMany({ where: { userId: { startsWith: prefix } } })
  await prisma.user.deleteMany({ where: { id: { startsWith: prefix } } })
  await prisma.oAuthApp.deleteMany({ where: { name: { startsWith: prefix } } })
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(SUNDAY) })
  await clean()
  await prisma.reportTemplate.upsert({
    where: { id: TEMPLATE_ID },
    create: { id: TEMPLATE_ID, name: 'Weekly', inputConfig: {}, outputConfig: {} },
    update: {}
  })
})
afterEach(() => vi.useRealTimers())
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe('weekly summaries (CW-1383)', () => {
  it('starts one for paying and trial athletes on their Sunday evening', async () => {
    await athlete('pro')
    await athlete('trial', { ...FREE, trialEndsAt: new Date('2026-11-12T10:00:00Z') })
    await athlete('free', FREE)
    await athlete('expired', { ...EXPIRED })
    await athlete('off', { aiWeeklySummaryEnabled: false })
    await athlete('no-consent', { aiConsentGranted: false })
    await athlete('gone', { deactivatedAt: new Date('2026-11-01T10:00:00Z') })
    await athlete('new-york', { timezone: 'America/New_York' })
    await athlete('not-training', {}, '2026-10-20T10:00:00Z')

    await expect(run(weeklySummaryCron, SUNDAY)).resolves.toMatchObject({ started: 2, failed: 0 })
    expect(started()).toEqual(['pro', 'trial'])

    // The next hour does not start them again
    await run(weeklySummaryCron, '2026-11-08T19:20:00Z')
    expect(started()).toEqual(['pro', 'trial'])

    // The next Sunday does
    await prisma.workout.updateMany({
      where: { userId: prefix + 'pro' },
      data: { date: new Date('2026-11-14T10:00:00Z') }
    })
    await run(weeklySummaryCron, '2026-11-15T18:20:00Z')
    expect(started()).toEqual(['pro', 'pro', 'trial'])
  })

  it('needs no report template in the database', async () => {
    await athlete('no-template')
    await prisma.reportTemplate.delete({ where: { id: TEMPLATE_ID } })
    await expect(run(weeklySummaryCron, SUNDAY)).resolves.toMatchObject({ started: 1, failed: 0 })
    await expect(
      prisma.report.findFirst({ where: { userId: prefix + 'no-template' } })
    ).resolves.toMatchObject({ status: 'PENDING', templateId: null })
  })

  it('leaves out accounts that nobody opens, but knows web sessions and our own app', async () => {
    const token = (name: string, isOfficial: boolean) => ({
      create: {
        accessToken: prefix + name,
        accessTokenExpiresAt: new Date('2027-01-01T10:00:00Z'),
        lastUsedAt: new Date('2026-11-07T10:00:00Z'),
        app: {
          create: {
            name: prefix + name,
            clientId: prefix + name,
            clientSecret: 'x',
            redirectUris: [],
            isOfficial,
            owner: { connect: { id: prefix + 'away' } }
          }
        }
      }
    })
    await athlete('away', AWAY)
    await athlete('session', {
      ...AWAY,
      sessions: {
        create: { sessionToken: prefix, expires: new Date('2026-12-01T10:00:00Z') }
      }
    })
    await athlete('mobile', { ...AWAY, oauthTokens: token('mobile', true) })
    await athlete('exporter', { ...AWAY, oauthTokens: token('exporter', false) })

    await run(weeklySummaryCron, SUNDAY)
    expect(started()).toEqual(['mobile', 'session'])
  })

  it('leaves nothing behind when the job cannot be started, and tries again', async () => {
    const userId = await athlete('pro')
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('Redis is down'))

    await expect(run(weeklySummaryCron, SUNDAY)).resolves.toMatchObject({ started: 0, failed: 1 })
    expect(await prisma.report.count({ where: { userId } })).toBe(0)

    await expect(run(weeklySummaryCron, '2026-11-08T19:20:00Z')).resolves.toMatchObject({
      started: 1
    })
  })

  const weeklyReport = (userId: string) =>
    prisma.report.create({
      data: {
        userId,
        type: 'WEEKLY_ANALYSIS',
        status: 'PENDING',
        dateRangeStart: day('2026-11-02'),
        dateRangeEnd: day('2026-11-08')
      }
    })

  const analysis = (summary: string) => ({
    type: 'weekly',
    executive_summary: summary,
    sections: [{ analysis_points: ['Steady'] }],
    scores: {}
  })

  it.each([
    'answers',
    'fails',
    'fails during restart',
    'fails on request',
    'answers after deletion'
  ])('keeps one weekly result when a stalled worker %s', async (outcome) => {
    const userId = await athlete('pro')
    const { id: reportId } = await weeklyReport(userId)
    const automatic = outcome !== 'fails on request'
    const run = (isRestart: boolean) =>
      (generateWeeklyReportTask as any).run(
        { userId, reportId, automatic },
        { ctx: { attempt: { number: 3, isRestart }, run: { maxAttempts: 3 } } }
      )
    const waiting = Promise.withResolvers<undefined>()
    const resume = Promise.withResolvers<undefined>()
    vi.mocked(generateStructuredAnalysis)
      .mockImplementationOnce(async () => {
        waiting.resolve(undefined)
        await resume.promise
        if (outcome.startsWith('fails')) throw new Error('Model timed out')
        return analysis('Earlier attempt')
      })
      .mockImplementationOnce(async () => {
        if (outcome === 'fails during restart') {
          resume.resolve(undefined)
          await stalled.catch(() => {})
        }
        return analysis('Restart')
      })

    const stalled: Promise<unknown> = run(false)
    await waiting.promise
    const deleted = outcome === 'answers after deletion'
    if (deleted) await reportRepository.deleteNonProfileReports(userId)
    else await run(true)
    resume.resolve(undefined)
    await expect(stalled).resolves.toMatchObject({ skipped: true })
    const report = await prisma.report.findUnique({ where: { id: reportId } })
    if (deleted) expect(report).toBeNull()
    else
      expect(report).toMatchObject({
        status: 'COMPLETED',
        analysisJson: { executive_summary: 'Restart' }
      })
    expect(await prisma.reportWorkout.count({ where: { reportId } })).toBe(deleted ? 0 : 1)
    expect(await notified()).toEqual(deleted || !automatic ? [] : ['pro'])
    expect(sendExpoPushToUser).toHaveBeenCalledTimes(deleted || !automatic ? 0 : 1)
  })

  const generate = async (userId: string, automatic: boolean) => {
    const report = await weeklyReport(userId)
    vi.mocked(generateStructuredAnalysis).mockResolvedValue(analysis('Solid'))
    await (generateWeeklyReportTask as any).run({ userId, reportId: report.id, automatic }, {})
    return prisma.report.findUnique({ where: { id: report.id } })
  }

  it('tells the athlete when it is ready, outside of their report allowance', async () => {
    const userId = await athlete('pro')
    const report = await generate(userId, true)

    expect(report?.status).toBe('COMPLETED')
    expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![3]).toMatchObject({
      operation: 'weekly_report_generation',
      usageOperation: 'automatic_weekly_report'
    })
    expect(await prisma.userNotification.findFirst({ where: { userId } })).toMatchObject({
      title: 'Deine Wochenübersicht ist da',
      link: `/report/${report!.id}`
    })
    expect(sendExpoPushToUser).toHaveBeenCalledOnce()
  })

  it('keeps a delivered summary if the athlete turns off future ones before a restart', async () => {
    const userId = await athlete('pro')
    const report = await generate(userId, true)
    await prisma.user.update({ where: { id: userId }, data: { aiWeeklySummaryEnabled: false } })
    await (generateWeeklyReportTask as any).run(
      { userId, reportId: report!.id, automatic: true },
      { ctx: { attempt: { number: 1, isRestart: true } } }
    )
    expect(await prisma.report.count({ where: { userId, status: 'COMPLETED' } })).toBe(1)
    expect(sendExpoPushToUser).toHaveBeenCalledOnce()
  })

  it('names what came in after a report once in the next one, also after a flight', async () => {
    const userId = await athlete('pro', { timezone: 'America/Los_Angeles' })
    const add = (title: string, date: string) =>
      prisma.workout.create({
        data: {
          userId,
          externalId: title,
          source: 'garmin',
          title,
          type: 'Ride',
          durationSec: 3600,
          date: new Date(date),
          createdAt: new Date()
        }
      })
    const late = async (now: string, timezone: string) => {
      vi.setSystemTime(new Date(now))
      vi.mocked(generateStructuredAnalysis).mockReset().mockResolvedValue(analysis('Solid'))
      const report = await prisma.report.create({
        data: {
          userId,
          type: 'WEEKLY_ANALYSIS',
          status: 'PENDING',
          dateRangeStart: before(now, 7),
          dateRangeEnd: new Date(now)
        }
      })
      await (generateWeeklyReportTask as any).run(
        { userId, reportId: report.id, automatic: true, timezone },
        {}
      )
      const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
      const section = prompt.split("AFTER LAST WEEK'S REPORT")[1]?.split('DAILY METRICS')[0] ?? ''
      return ['Friday', 'Sunday night', 'New York'].filter((title) => section.includes(title))
    }

    // Sunday, 19:20 in Los Angeles
    expect(await late('2026-11-09T03:20:00Z', 'America/Los_Angeles')).toEqual([])
    vi.setSystemTime(new Date('2026-11-10T10:00:00Z'))
    await add('Friday', '2026-11-06T17:00:00Z')
    // Monday in UTC, and before the week begins in New York
    await add('Sunday night', '2026-11-09T04:30:00Z')
    await add('New York', '2026-11-12T12:00:00Z')
    expect(await late('2026-11-16T00:20:00Z', 'America/New_York')).toEqual([
      'Friday',
      'Sunday night'
    ])
    await add('Next', '2026-11-18T12:00:00Z')
    expect(await late('2026-11-23T00:20:00Z', 'America/New_York')).toEqual([])
  })

  it('keeps the report when the notification fails', async () => {
    const userId = await athlete('pro')
    vi.mocked(sendExpoPushToUser).mockRejectedValueOnce(new Error('no network'))
    expect((await generate(userId, true))?.status).toBe('COMPLETED')
  })

  it('leaves no failed report that nobody asked for', async () => {
    const userId = await athlete('pro')
    const report = await weeklyReport(userId)
    vi.mocked(generateStructuredAnalysis).mockRejectedValue(new Error('AI is down'))
    const attempt = (number: number) =>
      (generateWeeklyReportTask as any).run(
        { userId, reportId: report.id, automatic: true },
        { ctx: { attempt: { number }, run: { maxAttempts: 3 } } }
      )

    await expect(attempt(1)).rejects.toThrow()
    expect((await prisma.report.findUnique({ where: { id: report.id } }))?.status).toBe(
      'PROCESSING'
    )
    await expect(attempt(3)).rejects.toThrow()
    expect(await prisma.report.count({ where: { userId } })).toBe(0)
  })

  it('drops it when the athlete has turned it off meanwhile, but not their own report', async () => {
    const userId = await athlete('off', { aiWeeklySummaryEnabled: false })
    expect(await generate(userId, true)).toBeNull()
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()

    expect((await generate(userId, false))?.status).toBe('COMPLETED')
    expect(await notified()).toEqual([])
  })
})

describe('proactive alerts (CW-1383)', () => {
  /** Three short nights after 20 usual ones. */
  const shortNights = (now = MONDAY) => ({
    wellness: {
      create: Array.from({ length: 23 }, (_, i) => ({
        date: day(before(now, i).toISOString().slice(0, 10)),
        sleepHours: i < 3 ? 5 : 7.5
      }))
    }
  })
  /** Two key sessions of the last week that nothing was recorded for. */
  const missedSessions = {
    plannedWorkouts: {
      create: ['2026-11-03', '2026-11-07'].map((date) => ({
        externalId: date,
        date: day(date),
        title: 'Threshold',
        type: 'Ride',
        durationSec: 5400,
        tss: 95
      }))
    }
  }

  it('tells Pro athletes in their morning, in their language', async () => {
    await athlete('pro', shortNights())
    await athlete('contributor', { ...shortNights(), ...FREE, subscriptionStatus: 'CONTRIBUTOR' })
    await athlete('supporter', { ...shortNights(), subscriptionTier: 'SUPPORTER' })
    await athlete('expired', {
      ...shortNights(),
      ...EXPIRED
    })
    await athlete('off', { ...shortNights(), aiProactivityEnabled: false })
    await athlete('away', { ...shortNights(), ...AWAY })
    await athlete('new-york', { ...shortNights(), timezone: 'America/New_York' })
    await athlete('fine')

    await expect(run(proactiveAlertsCron, MONDAY)).resolves.toMatchObject({ sent: 2, failed: 0 })
    expect(await notified()).toEqual(['contributor', 'pro'])
    expect(sendExpoPushToUser).toHaveBeenCalledWith(
      prefix + 'pro',
      expect.objectContaining({ title: 'Drei kurze Nächte in Folge', path: '/today' })
    )
  })

  it('sends one a day, and the same one only once a week', async () => {
    const userId = await athlete('pro', { ...shortNights(), ...missedSessions })
    const titles = async () =>
      (await prisma.userNotification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }))
        .map(({ title }) => title)
        .sort()

    await run(proactiveAlertsCron, MONDAY)
    await run(proactiveAlertsCron, '2026-11-09T09:25:00Z')
    expect(await titles()).toEqual(['Drei kurze Nächte in Folge'])

    // The next day the short nights are old news, the missed sessions are not
    await run(proactiveAlertsCron, '2026-11-10T08:25:00Z')
    await run(proactiveAlertsCron, '2026-11-11T08:25:00Z')
    expect(await titles()).toEqual(['2 wichtige Einheiten verpasst', 'Drei kurze Nächte in Folge'])
  })

  it('does not take steady training of a new athlete for a rising load', async () => {
    await athlete('new', {
      workouts: {
        create: Array.from({ length: 14 }, (_, i) => ({
          externalId: `new-${i}`,
          source: 'manual',
          date: new Date(before(MONDAY, i + 1).getTime() + 3_600_000),
          title: 'Ride',
          durationSec: 5400,
          tss: 60
        }))
      }
    })
    await expect(run(proactiveAlertsCron, MONDAY)).resolves.toMatchObject({ checked: 1, sent: 0 })
  })

  it('does not count sessions that were done, skipped on purpose or planned while ill', async () => {
    await athlete('missed', missedSessions)
    await athlete('skipped', missedSessions)
    await prisma.plannedWorkout.updateMany({
      where: { userId: prefix + 'skipped' },
      data: { completionStatus: 'SKIPPED' }
    })
    // Recorded as another sport, so it is not linked
    await athlete('trained', missedSessions, '2026-11-07T10:00:00Z')
    await athlete('ill-in-chat', {
      ...missedSessions,
      journeyEvents: {
        create: {
          timestamp: new Date('2026-11-06T10:00:00Z'),
          eventType: 'WELLNESS_CHECK',
          category: 'FATIGUE'
        }
      }
    })
    await athlete('ill', {
      ...missedSessions,
      calendarNotes: {
        create: {
          startDate: day('2026-11-03'),
          endDate: day('2026-11-05'),
          title: 'Flu',
          category: 'SICK',
          externalId: 'note'
        }
      }
    })

    await run(proactiveAlertsCron, MONDAY)
    expect(await notified()).toEqual(['missed'])
  })

  it('is not silenced by an imported illness that ended before the week', async () => {
    await athlete('recovered', {
      ...missedSessions,
      calendarNotes: {
        create: {
          startDate: day('2026-10-30'),
          endDate: day('2026-11-02'),
          rawJson: { end_date_local: '2026-11-02T00:00:00' },
          source: 'intervals',
          title: 'Flu',
          category: 'SICK',
          externalId: 'old-note'
        }
      }
    })
    await run(proactiveAlertsCron, MONDAY)
    expect(await notified()).toEqual(['recovered'])
  })

  it('sees the sick note of today in a zone where the day begins before the one of UTC', async () => {
    const auckland = { ...missedSessions, timezone: 'Pacific/Auckland' }
    const note = (date: string) => ({
      calendarNotes: {
        create: { startDate: day(date), title: 'Flu', category: 'SICK', externalId: 'note' }
      }
    })
    await athlete('fit', auckland)
    await athlete('ill', { ...auckland, ...note('2026-11-09') })
    await athlete('later', { ...auckland, ...note('2026-11-10') })

    await run(proactiveAlertsCron, '2026-11-08T20:25:00Z')
    expect(await notified()).toEqual(['fit', 'later'])
  })
})
