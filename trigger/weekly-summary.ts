import './init'
import { randomUUID } from 'node:crypto'
import { logger, task } from '@trigger.dev/sdk/v3'
import { allowsAutomaticAi } from '../server/utils/ai-consent'
import {
  formatDateUTC,
  formatUserTime,
  getStartOfDaysAgoUTC,
  getUserLocalDate
} from '../server/utils/date'
import { prisma } from '../server/utils/db'
import { resolveEffectiveTierForUser } from '../server/utils/quotas/engine'
import {
  AUTO_WEEKLY_SUMMARY_ACTION,
  STALE_REPORT_MS
} from '../server/utils/quotas/report-allowance'
import { recentlyUsedWhere } from '../server/utils/recent-use'
import {
  dispatchTask,
  getTaskRunOutcome,
  listTaskRunsForUser
} from '../server/utils/task-dispatcher'

const DAY_MS = 24 * 60 * 60 * 1000
const AUDIT_ACTION = AUTO_WEEKLY_SUMMARY_ACTION
/** The system template that names a weekly report in the list of reports. */
const WEEKLY_TEMPLATE_ID = '00000000-0000-0000-0000-000000000002'
const SUNDAY = 0
/** Late enough to know the week. The second hour catches up on a run that was missed. */
const LOCAL_HOURS = ['19', '20']

/** Everybody in a timezone is due at once, and other jobs need the worker's few slots too. */
const START_INTERVAL_MS = 15_000
const START_SPREAD_MS = 30 * 60 * 1000

async function findDueAthletes(now: Date) {
  // Sunday 19:00 at UTC+14 through Sunday 20:59 at UTC-12.
  const hourOfWeek = now.getUTCDay() * 24 + now.getUTCHours()
  if (hourOfWeek < Number(LOCAL_HOURS[0]) - 14 || hourOfWeek > Number(LOCAL_HOURS.at(-1)) + 12)
    return []

  const candidates = await prisma.user.findMany({
    where: {
      deactivatedAt: null,
      aiWeeklySummaryEnabled: true,
      workouts: {
        some: { isDuplicate: false, date: { gte: new Date(now.getTime() - 7 * DAY_MS) } }
      },
      auditLogs: {
        none: { action: AUDIT_ACTION, createdAt: { gte: new Date(now.getTime() - 3 * DAY_MS) } }
      },
      AND: [
        recentlyUsedWhere(now),
        // Narrows it down only; the plan that counts is resolved below.
        {
          OR: [
            { subscriptionTier: { not: 'FREE' } },
            { subscriptionStatus: 'CONTRIBUTOR' },
            { trialEndsAt: { gt: now } },
            { partnerCampaignRedemptions: { some: {} } }
          ]
        }
      ]
    },
    select: {
      id: true,
      timezone: true,
      aiConsentGranted: true,
      workouts: {
        // Prisma applies take per parent after reading the rows. Allow a day for clock
        // changes around the local week boundary, then apply the exact cutoff below.
        where: {
          isDuplicate: false,
          date: { gte: new Date(now.getTime() - 8 * DAY_MS), lte: now }
        },
        select: { date: true },
        orderBy: { date: 'desc' },
        take: 1
      }
    }
  })

  return candidates.flatMap((athlete) => {
    if (!allowsAutomaticAi(athlete)) return []
    const timezone = athlete.timezone || 'UTC'
    try {
      const today = getUserLocalDate(timezone, now)
      const isDue =
        today.getUTCDay() === SUNDAY &&
        LOCAL_HOURS.includes(formatUserTime(now, timezone, 'HH')) &&
        athlete.workouts.some(({ date }) => date >= getStartOfDaysAgoUTC(timezone, 6, now))
      return isDue ? [{ id: athlete.id, timezone, day: formatDateUTC(today) }] : []
    } catch (error) {
      logger.warn('Skipping weekly summary: unusable timezone', { userId: athlete.id, error })
      return []
    }
  })
}

function dispatchSummary(userId: string, reportId: string, delay = 0) {
  return dispatchTask(
    'generate-weekly-report',
    { userId, reportId, automatic: true },
    {
      id: `weekly-summary:${reportId}`,
      concurrencyKey: userId,
      tags: [`user:${userId}`, `report:${reportId}`],
      ...(delay ? { delay } : {})
    }
  )
}

/**
 * Queues reports again whose run was never queued, because the worker stopped right after storing
 * them. For all others this does nothing: a report has a single run, by its id.
 */
async function resumeSummaries(now: Date) {
  const entries = await prisma.auditLog.findMany({
    where: {
      action: AUDIT_ACTION,
      resourceId: { not: null },
      createdAt: {
        gte: new Date(now.getTime() - 3 * DAY_MS),
        lte: new Date(now.getTime() - START_SPREAD_MS)
      }
    },
    select: { resourceId: true }
  })
  if (entries.length === 0) return

  const reports = await prisma.report.findMany({
    where: { id: { in: entries.map((entry) => entry.resourceId!) }, status: 'PENDING' },
    select: { id: true, userId: true }
  })
  for (const report of reports) {
    try {
      await dispatchSummary(report.userId, report.id)
    } catch (error) {
      logger.error('Weekly summary could not be resumed', { userId: report.userId, error })
    }
  }
}

/** Older ones are left as they are, instead of changing the whole history at once. */
const STRANDED_REPORT_WINDOW_MS = 7 * DAY_MS

/**
 * Ends requested reports whose run was never queued, because the server stopped right after storing
 * them: the open page would wait for them forever. One whose run still waits, such as behind a long
 * queue, is left alone: the athlete would request and pay for it again. Automatic summaries are
 * queued again instead.
 */
async function failStrandedReports(now: Date) {
  const where = {
    status: { in: ['PENDING', 'QUEUED'] },
    updatedAt: {
      gte: new Date(now.getTime() - STRANDED_REPORT_WINDOW_MS),
      lt: new Date(now.getTime() - STALE_REPORT_MS)
    }
  }
  const stranded = await prisma.report.findMany({ where, select: { id: true, userId: true } })
  if (stranded.length === 0) return

  const ids = stranded.map((report) => report.id)
  const automatic = await prisma.auditLog.findMany({
    where: { action: AUDIT_ACTION, resourceId: { in: ids } },
    select: { resourceId: true }
  })
  const summaries = new Set(automatic.map((entry) => entry.resourceId))
  const requested = stranded.filter((report) => !summaries.has(report.id))
  const waiting = new Set<string>()
  for (const userId of new Set(requested.map((report) => report.userId))) {
    for (const { status, tags } of await listTaskRunsForUser(userId, 200)) {
      if (getTaskRunOutcome(status) === 'running') tags?.forEach((tag) => waiting.add(tag))
    }
  }
  const lost = requested.filter(({ id }) => !waiting.has(`report:${id}`))
  await prisma.report.updateMany({
    where: { ...where, id: { in: lost.map(({ id }) => id) } },
    data: { status: 'FAILED' }
  })
}

async function startSummary(
  { id: userId, timezone, day }: Awaited<ReturnType<typeof findDueAthletes>>[number],
  now: Date,
  delay: number,
  templateId: string | undefined
) {
  const reportId = randomUUID()
  // The log entry keeps the next run from starting another one, also if this one fails later.
  const [, entry] = await prisma.$transaction([
    prisma.report.create({
      data: {
        id: reportId,
        userId,
        type: 'WEEKLY_ANALYSIS',
        templateId,
        status: 'PENDING',
        dateRangeStart: getStartOfDaysAgoUTC(timezone, 6, now),
        dateRangeEnd: now
      }
    }),
    prisma.auditLog.create({
      data: {
        userId,
        action: AUDIT_ACTION,
        resourceType: 'Report',
        resourceId: reportId,
        metadata: { day }
      }
    })
  ])
  try {
    await dispatchSummary(userId, reportId, delay)
  } catch (error) {
    await prisma.$transaction([
      prisma.report.delete({ where: { id: reportId } }),
      prisma.auditLog.delete({ where: { id: entry.id } })
    ])
    throw error
  }
}

// A plain `task()`: cw:worker schedules it hourly from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const weeklySummaryCron = task({
  id: 'weekly-summary-cron',
  maxDuration: 600,
  run: async () => {
    const now = new Date()
    await resumeSummaries(now)
    await failStrandedReports(now).catch((error) =>
      logger.error('Stranded reports could not be ended', { error })
    )
    const due = await findDueAthletes(now)
    const interval = Math.min(START_INTERVAL_MS, START_SPREAD_MS / Math.max(1, due.length))

    // Only the name comes from it, so a database without it still gets its reports.
    const template = due.length
      ? await prisma.reportTemplate.findUnique({
          where: { id: WEEKLY_TEMPLATE_ID },
          select: { id: true }
        })
      : null

    let started = 0
    let failed = 0
    for (const athlete of due) {
      try {
        const tier = await resolveEffectiveTierForUser(athlete.id)
        if (!tier || tier === 'FREE') continue
        await startSummary(athlete, now, Math.round(started * interval), template?.id)
        started++
      } catch (error) {
        failed++
        logger.error('Weekly summary could not be started', { userId: athlete.id, error })
      }
    }

    logger.log('Weekly summaries', { due: due.length, started, failed })
    return { success: failed === 0, due: due.length, started, failed }
  }
})
