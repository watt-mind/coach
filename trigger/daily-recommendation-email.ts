import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { allowsAutomaticAi } from '../server/utils/ai-consent'
import { withholdMisleadingAdvice } from '../server/utils/daily-recommendation-delivery'
import {
  dailyRecommendationEmailKey,
  getDecisionLabel,
  queueDailyRecommendationEmail,
  wantsDailyEmail
} from '../server/utils/daily-recommendation-email'
import { formatDateUTC, getUserLocalDate, getEndOfLocalDateUTC } from '../server/utils/date'
import { prisma } from '../server/utils/db'
import { isWithinPreferredEmailTime } from '../server/utils/email-schedule'
import {
  AUDIT_SOURCE,
  AUTO_RUN_ACTION,
  findTodaysRecommendationRun,
  FINISHED_STATUSES
} from '../server/utils/recommendation-inputs'
import { startAutomaticRun } from '../server/utils/recommendation-renewal'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const ACTIVE_DAYS = 7
const RUN_INTERVAL_MS = 15 * 60 * 1000
/** As long as the time between two runs, so that every preferred time up to 23:59 is reached. */
const LEAD_MINUTES = RUN_INTERVAL_MS / 60_000
/** The settings page shows this time when none is stored. */
const DEFAULT_TIME = '07:00'
const BATCH_SIZE = 25

/** Resend accepts two requests per second by default. */
const EMAIL_INTERVAL_MS = 600
/** Most athletes choose the same hour, and other jobs need the worker's few slots too. */
const AI_START_INTERVAL_MS = 15_000
const AI_START_SPREAD_MS = 30 * 60 * 1000

/** A recommendation started by a sync or by the athlete has ended by then, including its retries. */
const RUN_MAX_MS = 35 * 60 * 1000

/**
 * Intervals.icu adds a wellness row for every day, also for athletes who stopped. It holds the
 * fitness and repeats the last weight and resting heart rate (`tempWeight`, `tempRestingHR`), so
 * these don't count as measured.
 */
const MEASURED_WELLNESS = {
  OR: [
    { hrv: { not: null } },
    { hrvSdnn: { not: null } },
    { sleepSecs: { not: null } },
    { sleepHours: { not: null } },
    { sleepScore: { not: null } },
    { recoveryScore: { not: null } },
    { readiness: { not: null } },
    { soreness: { not: null } },
    { fatigue: { not: null } },
    { stress: { not: null } },
    { mood: { not: null } },
    { motivation: { not: null } },
    { steps: { gt: 0 } }
  ]
}

export function dailyEmailDeadline(timezone: string, today: Date) {
  return getEndOfLocalDateUTC(timezone, formatDateUTC(today)).getTime() + 1
}

async function findDueAthletes(now: Date) {
  const recently = { gte: new Date(now.getTime() - ACTIVE_DAYS * DAY_MS) }
  // A recommendation of today also counts; the athlete's day is at most a day off.
  const around = { gte: new Date(now.getTime() - 2 * DAY_MS) }
  const advice = { status: 'COMPLETED', date: around }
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
          { wellness: { some: { date: recently, ...MEASURED_WELLNESS } } },
          { activityRecommendations: { some: advice } }
        ]
      }
    },
    select: {
      dailyCoach: true,
      createdAt: true,
      consentUpdatedAt: true,
      dailyCoachTime: true,
      dailyCoachDays: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          timezone: true,
          aiAutoAnalyzeReadiness: true,
          aiConsentGranted: true,
          workouts: { where: { date: recently }, take: 1, select: { id: true } },
          wellness: {
            where: { date: recently, ...MEASURED_WELLNESS },
            take: 1,
            select: { id: true }
          },
          activityRecommendations: { where: advice, select: { date: true } }
        }
      }
    }
  })

  return preferences.filter(wantsDailyEmail).flatMap(({ user, dailyCoachTime, dailyCoachDays }) => {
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
      // Without recent training or measurements, only the advice of today is sent.
      const { workouts, wellness, activityRecommendations, ...athlete } = user
      const isActive = workouts.length > 0 || wellness.length > 0
      if (!isActive && !activityRecommendations.some(({ date }) => +date === +today)) return []
      const isLastRun = !isWithinPreferredEmailTime({
        timezone,
        preferredTime: dailyCoachTime || DEFAULT_TIME,
        now: new Date(now.getTime() + RUN_INTERVAL_MS),
        leadMinutes: LEAD_MINUTES
      })
      const deadline = dailyEmailDeadline(timezone, today)
      const day = formatDateUTC(today, 'yyyy-MM-dd')
      return [{ ...athlete, isActive, today, day, isLastRun, deadline }]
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
      where: {
        userId,
        date: { in: days.map((day) => new Date(day)) },
        OR: [
          { status: { in: FINISHED_STATUSES } },
          { status: 'PROCESSING', createdAt: { gte: new Date(now.getTime() - RUN_MAX_MS) } }
        ]
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        userId: true,
        date: true,
        createdAt: true,
        status: true,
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
  /** When the last run of each athlete that may still be busy was started. */
  const runningSince = new Map<string, Date>()
  const addRun = (userId: string, startedAt: Date) => {
    const known = runningSince.get(userId)
    if (!known || known < startedAt) runningSince.set(userId, startedAt)
  }
  for (const r of recommendations) if (r.status === 'PROCESSING') addRun(r.userId, r.createdAt)
  for (const run of automaticRuns) {
    const metadata = run.metadata as { source?: string; day?: string } | null
    if (metadata?.source === AUDIT_SOURCE) ownRuns.add(`${run.userId}:${metadata.day}`)
    else if (now.getTime() - run.createdAt.getTime() < RUN_MAX_MS)
      addRun(run.userId!, run.createdAt)
  }

  return {
    sentKeys: new Set(deliveries.map((delivery) => delivery.idempotencyKey)),
    suppressed: new Set(suppressions.map((suppression) => suppression.email)),
    // The latest one of a day wins.
    recommendations: new Map(
      recommendations
        .filter((r) => FINISHED_STATUSES.includes(r.status))
        .map((r) => [`${r.userId}:${formatDateUTC(r.date, 'yyyy-MM-dd')}`, r])
    ),
    ownRuns,
    runningSince
  }
}

/** Spread only the starts that would otherwise fall after midnight. */
export function dailyStartDelays(now: Date, deadlines: number[], interval: number) {
  const delays = new Array<number>(deadlines.length).fill(0)
  for (let i = deadlines.length - 1; i > 0; i--) {
    const budget = Math.max(0, deadlines[i]! - now.getTime() - 60_000)
    interval = Math.min(interval, budget / i)
    delays[i] = Math.round(i * interval)
  }
  return delays
}

export function remainingDelay(deadline: number, delay: number) {
  const remaining = deadline - Date.now()
  return remaining <= 0 ? null : Math.min(delay, Math.max(0, remaining - 60_000))
}

async function startRecommendation(
  { id: userId, today, day, deadline }: DueAthlete,
  scheduledDelay: number
) {
  const { current, lastRunId, lastRunAt } = await findTodaysRecommendationRun(userId, today)
  // Started by a sync or by the athlete after this job had read what is running.
  if (lastRunAt && Date.now() - lastRunAt.getTime() < RUN_MAX_MS) return false
  const delay = remainingDelay(deadline, scheduledDelay)
  if (delay === null) return false
  // Later runs of this job see its source and do not start another one, also if this one fails.
  await startAutomaticRun({
    userId,
    day,
    lastRunId,
    source: AUDIT_SOURCE,
    inputs: current,
    isRenewal: false,
    emailForDay: day,
    delay
  })
  return true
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

    const { sentKeys, suppressed, recommendations, ownRuns, runningSince } = await loadToday(
      due,
      now
    )
    const open = due
      .filter(
        (athlete) =>
          !sentKeys.has(dailyRecommendationEmailKey(athlete.id, athlete.today)) &&
          !suppressed.has(athlete.email)
      )
      .sort((a, b) => a.deadline - b.deadline)

    const emails = open.flatMap((athlete) => {
      const recommendation = recommendations.get(`${athlete.id}:${athlete.day}`)
      // Dismissed advice is not sent, and neither is what it had replaced.
      if (recommendation?.status !== 'COMPLETED') return []
      // A newer one is on its way. The last run of the day sends what there is.
      const startedAt = runningSince.get(athlete.id)
      if (startedAt && startedAt > recommendation.createdAt && !athlete.isLastRun) return []
      return [{ athlete, recommendation }]
    })
    const starts = open.filter(
      (athlete) =>
        !recommendations.has(`${athlete.id}:${athlete.day}`) &&
        athlete.isActive &&
        athlete.aiAutoAnalyzeReadiness &&
        allowsAutomaticAi(athlete) &&
        !ownRuns.has(`${athlete.id}:${athlete.day}`) &&
        !runningSince.has(athlete.id)
    )
    const startDelays = dailyStartDelays(
      now,
      starts.map((a) => a.deadline),
      Math.min(AI_START_INTERVAL_MS, AI_START_SPREAD_MS / starts.length)
    )
    const emailDelays = dailyStartDelays(
      now,
      emails.map(({ athlete }) => athlete.deadline),
      EMAIL_INTERVAL_MS
    )

    const jobs = [
      ...emails.map(({ athlete, recommendation }, index) => ({
        userId: athlete.id,
        kind: 'emailed' as const,
        run: async () => {
          const delay = remainingDelay(athlete.deadline, emailDelays[index]!)
          if (delay === null || (await withholdMisleadingAdvice(athlete, athlete.today))) {
            return false
          }
          await queueDailyRecommendationEmail({
            userId: athlete.id,
            name: athlete.name,
            today: athlete.today,
            eventKey: `DAILY_RECOMMENDATION_${recommendation.id}`,
            decision: getDecisionLabel(
              recommendation.recommendation,
              !!(recommendation.analysisJson as any)?.guardrails?.targetPlannedWorkout
            ),
            reasoning: recommendation.reasoning,
            delay
          })
          return true
        }
      })),
      ...starts.map((athlete, index) => ({
        userId: athlete.id,
        kind: 'started' as const,
        run: () => startRecommendation(athlete, startDelays[index]!)
      }))
    ]

    for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
      await Promise.all(
        jobs.slice(i, i + BATCH_SIZE).map(async ({ userId, kind, run }) => {
          try {
            if (await run()) counts[kind]++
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
