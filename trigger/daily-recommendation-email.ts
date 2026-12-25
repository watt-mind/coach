import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { allowsAutomaticAi } from '../server/utils/ai-consent'
import {
  dailyRecommendationEmailKey,
  getDecisionLabel,
  queueDailyRecommendationEmail
} from '../server/utils/daily-recommendation-email'
import { formatDateUTC, getUserLocalDate } from '../server/utils/date'
import { prisma } from '../server/utils/db'
import { isWithinPreferredEmailTime } from '../server/utils/email-schedule'
import { auditLogRepository } from '../server/utils/repositories/auditLogRepository'
import { dispatchTask } from '../server/utils/task-dispatcher'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const ACTIVE_DAYS = 7
/** As long as the time between two runs, so that every preferred time up to 23:59 is reached. */
const LEAD_MINUTES = 15
/** The settings page shows this time when none is stored. */
const DEFAULT_TIME = '07:00'
const BATCH_SIZE = 25

/** Resend accepts two requests per second by default. */
const EMAIL_INTERVAL_MS = 600
/** Most athletes choose the same hour, and other jobs need the worker's few slots too. */
const AI_START_INTERVAL_MS = 15_000
const AI_START_SPREAD_MS = 30 * 60 * 1000

/** `ingest-all` writes this action too when a sync starts the recommendation. */
const AUTO_RUN_ACTION = 'AUTO_ANALYZE_READINESS'
const AUDIT_SOURCE = 'daily-recommendation-email'
/** A recommendation started by a sync has ended by then, including its retries. */
const SYNC_RUN_MAX_MS = 35 * 60 * 1000

/** Intervals.icu adds a fitness-only wellness row for every day, also for athletes who stopped. */
const MEASURED_WELLNESS = {
  OR: [
    { hrv: { not: null } },
    { restingHr: { not: null } },
    { sleepSecs: { not: null } },
    { sleepHours: { not: null } },
    { sleepScore: { not: null } },
    { recoveryScore: { not: null } },
    { readiness: { not: null } },
    { weight: { not: null } },
    { soreness: { not: null } },
    { fatigue: { not: null } },
    { stress: { not: null } },
    { mood: { not: null } },
    { motivation: { not: null } },
    { steps: { gt: 0 } }
  ]
}

async function findDueAthletes(now: Date) {
  const recently = { gte: new Date(now.getTime() - ACTIVE_DAYS * DAY_MS) }
  const preferences = await prisma.emailPreference.findMany({
    where: {
      channel: 'EMAIL',
      dailyCoach: true,
      globalUnsubscribe: false,
      user: {
        deactivatedAt: null,
        emailStatus: 'VALID',
        OR: [
          { workouts: { some: { date: recently } } },
          { wellness: { some: { date: recently, ...MEASURED_WELLNESS } } }
        ]
      }
    },
    select: {
      dailyCoachTime: true,
      dailyCoachDays: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          timezone: true,
          aiAutoAnalyzeReadiness: true,
          aiConsentGranted: true
        }
      }
    }
  })

  return preferences.flatMap(({ user, dailyCoachTime, dailyCoachDays }) => {
    const timezone = user.timezone || 'UTC'
    try {
      const isTime = isWithinPreferredEmailTime({
        timezone,
        preferredTime: dailyCoachTime || DEFAULT_TIME,
        now,
        leadMinutes: LEAD_MINUTES
      })
      if (!isTime) return []
      const today = getUserLocalDate(timezone, now)
      if (!dailyCoachDays.includes(formatDateUTC(today, 'EEEE').toUpperCase())) return []
      return [{ ...user, today, day: formatDateUTC(today, 'yyyy-MM-dd') }]
    } catch (error) {
      logger.warn('Skipping daily email: unusable timezone', { userId: user.id, timezone, error })
      return []
    }
  })
}

type DueAthlete = Awaited<ReturnType<typeof findDueAthletes>>[number]

/** What today already holds for the due athletes, in one query per table. */
async function loadToday(athletes: DueAthlete[], now: Date) {
  const userId = { in: athletes.map((athlete) => athlete.id) }
  const days = [...new Set(athletes.map((athlete) => athlete.day))]
  const [deliveries, suppressions, recommendations, automaticRuns] = await Promise.all([
    prisma.emailDelivery.findMany({
      where: {
        idempotencyKey: { in: athletes.map((a) => dailyRecommendationEmailKey(a.id, a.today)) }
      },
      select: { idempotencyKey: true }
    }),
    prisma.emailSuppression.findMany({
      where: { email: { in: athletes.map((athlete) => athlete.email) }, active: true },
      select: { email: true }
    }),
    prisma.activityRecommendation.findMany({
      where: { userId, date: { in: days.map((day) => new Date(day)) }, status: 'COMPLETED' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        userId: true,
        date: true,
        recommendation: true,
        reasoning: true,
        analysisJson: true
      }
    }),
    prisma.auditLog.findMany({
      where: {
        userId,
        action: AUTO_RUN_ACTION,
        createdAt: { gte: new Date(now.getTime() - 26 * HOUR_MS) }
      },
      select: { userId: true, createdAt: true, metadata: true }
    })
  ])

  const ownRuns = new Set<string>()
  const syncRuns = new Set<string>()
  for (const run of automaticRuns) {
    const metadata = run.metadata as { source?: string; day?: string } | null
    if (metadata?.source === AUDIT_SOURCE) ownRuns.add(`${run.userId}:${metadata.day}`)
    else if (now.getTime() - run.createdAt.getTime() < SYNC_RUN_MAX_MS) syncRuns.add(run.userId!)
  }

  return {
    sentKeys: new Set(deliveries.map((delivery) => delivery.idempotencyKey)),
    suppressed: new Set(suppressions.map((suppression) => suppression.email)),
    // The latest one of a day wins.
    recommendations: new Map(
      recommendations.map((r) => [`${r.userId}:${formatDateUTC(r.date, 'yyyy-MM-dd')}`, r])
    ),
    ownRuns,
    syncRuns
  }
}

async function startRecommendation({ id: userId, day }: DueAthlete, now: Date, delay: number) {
  await dispatchTask(
    'recommend-today-activity',
    { userId, date: now, source: 'AUTOMATIC', emailForDay: day },
    {
      // Not the id of the sync: a sync later today still renews the recommendation.
      id: `${AUDIT_SOURCE}:${userId}:${day}`,
      concurrencyKey: userId,
      tags: [`user:${userId}`],
      ...(delay ? { delay } : {})
    }
  )
  // Later runs of this job see it and do not start another one, also if this one fails.
  await auditLogRepository.log({
    userId,
    action: AUTO_RUN_ACTION,
    resourceType: 'ActivityRecommendation',
    metadata: { date: now.toISOString(), day, source: AUDIT_SOURCE }
  })
}

// A plain `task()`: cw:worker schedules it from the `schedule.cron` entry in
// server/utils/task-manifest.json (see trial-ending-reminder.ts, CW-188).
export const dailyRecommendationEmailCron = task({
  id: 'daily-recommendation-email-cron',
  maxDuration: 600,
  run: async () => {
    // Without emails there is no reason to pay for the recommendations.
    if (process.env.DISABLE_EMAILS === 'true' || process.env.CW_DISABLE_EMAILS === '1') {
      return { success: true, skipped: true }
    }

    const now = new Date()
    const due = await findDueAthletes(now)
    const counts = { due: due.length, emailed: 0, started: 0, failed: 0 }
    if (due.length === 0) return { success: true, ...counts }

    const { sentKeys, suppressed, recommendations, ownRuns, syncRuns } = await loadToday(due, now)
    const open = due.filter(
      (athlete) =>
        !sentKeys.has(dailyRecommendationEmailKey(athlete.id, athlete.today)) &&
        !suppressed.has(athlete.email)
    )

    const emails = open.flatMap((athlete) => {
      const recommendation = recommendations.get(`${athlete.id}:${athlete.day}`)
      return recommendation ? [{ athlete, recommendation }] : []
    })
    const starts = open.filter(
      (athlete) =>
        !recommendations.has(`${athlete.id}:${athlete.day}`) &&
        athlete.aiAutoAnalyzeReadiness &&
        allowsAutomaticAi(athlete) &&
        !ownRuns.has(`${athlete.id}:${athlete.day}`) &&
        !syncRuns.has(athlete.id)
    )
    const startInterval = Math.min(AI_START_INTERVAL_MS, AI_START_SPREAD_MS / starts.length)

    const jobs = [
      ...emails.map(({ athlete, recommendation }, index) => ({
        userId: athlete.id,
        kind: 'emailed' as const,
        run: () =>
          queueDailyRecommendationEmail({
            userId: athlete.id,
            name: athlete.name,
            today: athlete.today,
            eventKey: `DAILY_RECOMMENDATION_${recommendation.id}`,
            decision: getDecisionLabel(
              recommendation.recommendation,
              !!(recommendation.analysisJson as any)?.guardrails?.targetPlannedWorkout
            ),
            reasoning: recommendation.reasoning,
            delay: index * EMAIL_INTERVAL_MS
          })
      })),
      ...starts.map((athlete, index) => ({
        userId: athlete.id,
        kind: 'started' as const,
        run: () => startRecommendation(athlete, now, Math.round(index * startInterval))
      }))
    ]

    for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
      await Promise.all(
        jobs.slice(i, i + BATCH_SIZE).map(async ({ userId, kind, run }) => {
          try {
            await run()
            counts[kind]++
          } catch (error) {
            counts.failed++
            logger.error('Daily recommendation email failed for athlete', { userId, kind, error })
          }
        })
      )
    }

    logger.log('Daily recommendation emails', counts)
    return { success: counts.failed === 0, ...counts }
  }
})
