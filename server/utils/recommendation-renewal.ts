import { v5 as uuidv5 } from 'uuid'
import { getUserLocalDate } from './date'
import { prisma } from './db'
import { allowsAutomaticAi } from './ai-consent'
import { getQuotaStatus } from './quotas/engine'
import {
  AUTO_RUN_ACTION,
  findTodaysRecommendationRun,
  FOLLOW_UP_SOURCE,
  MANUAL_SOURCE,
  recommendationInputs,
  SYNC_SOURCE,
  WEBHOOK_SOURCE,
  type RecommendationInputs
} from './recommendation-inputs'
import { runDayTag } from './run-day-tag'
import { dispatchTask, isTaskRunningForUser } from './task-dispatcher'

export type RecommendationRenewal =
  'started' | 'running' | 'current' | 'no-new-wellness' | 'limit-reached'

/** Per athlete and local day, so that data that keeps changing can't cost much. */
const MAX_SYNC_RENEWALS = 3

/** Goes with the job. The audit entry and the recommendation of the run both get `id` as theirs. */
export type AutomaticRun = {
  id: string
  /** The athlete's calendar day (yyyy-MM-dd) that the advice is for. */
  day: string
  source: string
  job: string
}

const runEntry = (userId: string, { id, ...run }: AutomaticRun, inputs: RecommendationInputs) => ({
  id,
  userId,
  action: AUTO_RUN_ACTION,
  resourceType: 'ActivityRecommendation',
  metadata: { date: new Date().toISOString(), ...run, ...inputs }
})

/**
 * The only way to start a recommendation that nobody asked for. Whoever finds the same last run of
 * the day starts the same job, so the first one and each renewal exist once.
 */
export async function startAutomaticRun({
  userId,
  day,
  lastRunId,
  source,
  inputs,
  isRenewal,
  emailForDay,
  userFeedback,
  delay
}: {
  userId: string
  day: string
  lastRunId: string | null
  source: string
  inputs: RecommendationInputs
  isRenewal: boolean
  emailForDay?: string
  /** What the athlete said when they asked for the advice that this run replaces. */
  userFeedback?: string
  delay?: number
}) {
  // A finished job keeps its ID for a while, so each renewal needs another one.
  const job = `recommend-today-activity:${userId}:${day}:${lastRunId ?? 'first'}`
  const run: AutomaticRun = { id: uuidv5(job, uuidv5.URL), day, source, job }
  await dispatchTask(
    'recommend-today-activity',
    {
      userId,
      date: new Date(),
      source: 'AUTOMATIC',
      isRenewal,
      run,
      ...(emailForDay && { emailForDay }),
      ...(userFeedback && { userFeedback })
    },
    {
      id: job,
      concurrencyKey: userId,
      tags: [`user:${userId}`, runDayTag(new Date(day))],
      ...(delay ? { delay } : {})
    }
  )
  // The job may have noted newer inputs already.
  await prisma.auditLog.createMany({
    data: [runEntry(userId, run, inputs)],
    skipDuplicates: true
  })
}

/**
 * Notes what the run reads now: it may have waited since it was started. Returns when it read that,
 * which is the time of its advice: what the athlete asks for while it works is newer.
 */
export async function noteRunInputs(userId: string, run: AutomaticRun) {
  try {
    const entry = runEntry(userId, run, await recommendationInputs(userId, new Date(run.day)))
    const startedAt = Date.now()
    const { createdAt } = await prisma.auditLog.upsert({
      where: { id: run.id },
      create: entry,
      update: { metadata: entry.metadata }
    })
    // Never before its own entry, which has the time of the database.
    return new Date(Math.max(startedAt, createdAt.getTime()))
  } catch (error) {
    console.error('Failed to log the inputs of a recommendation:', error)
  }
}

/**
 * Starts today's recommendation after a sync, unless the last one was made from the same data.
 * Without new wellness data it only renews one that was started today. With `emailForDay`
 * (yyyy-MM-dd), the new one is emailed also when it finishes after the athlete's email time.
 */
export async function renewRecommendationAfterSync(
  userId: string,
  timezone: string,
  hasNewWellness: boolean,
  emailForDay?: string
): Promise<RecommendationRenewal> {
  const today = getUserLocalDate(timezone, new Date())
  const { current, lastRunId, isCurrent, syncRenewals } = await findTodaysRecommendationRun(
    userId,
    today
  )
  if (isCurrent) return 'current'
  if (!lastRunId && !hasNewWellness) return 'no-new-wellness'
  if (syncRenewals >= MAX_SYNC_RENEWALS) return 'limit-reached'

  // After reading the last run: a sync at the same time has then either started its job already, or
  // uses the same job ID as this one.
  if (await isTaskRunningForUser('recommend-today-activity', userId, undefined, today)) {
    return 'running'
  }

  await startAutomaticRun({
    userId,
    day: today.toISOString().slice(0, 10),
    lastRunId,
    source: SYNC_SOURCE,
    inputs: current,
    isRenewal: !!lastRunId,
    emailForDay
  })
  return 'started'
}

/**
 * Renews today's automatic advice after a webhook, when nobody may be looking: only for recovery and
 * sleep measured since, before the day's training, and not once the athlete accepted or dismissed
 * it. The last renewal of the day is left for a sync or a withheld email. Returns whether it started.
 */
export async function renewRecommendationAfterWebhook(userId: string, timezone: string) {
  const today = getUserLocalDate(timezone, new Date())
  const { current, lastRunId, isOpenWithNewMeasurements, syncRenewals } =
    await findTodaysRecommendationRun(userId, today)
  if (!isOpenWithNewMeasurements || syncRenewals >= MAX_SYNC_RENEWALS - 1) return false
  if (await isTaskRunningForUser('recommend-today-activity', userId, undefined, today)) return false
  await startAutomaticRun({
    userId,
    day: today.toISOString().slice(0, 10),
    lastRunId,
    source: WEBHOOK_SOURCE,
    inputs: current,
    isRenewal: true
  })
  return true
}

/** What a run was started for, apart from its day and its source. */
type RunPurpose = { isRenewal?: boolean; emailForDay?: string; userFeedback?: string }

/**
 * Whether the athlete got or asked for advice after this run was put in the queue, where it can wait
 * for long. That advice knows as much, and the wishes of the athlete too. While it is on its way it
 * can still fail, so `purpose` is noted for `resumeOvertakenRun`.
 */
export async function isOvertakenInQueue(
  userId: string,
  run: AutomaticRun,
  purpose: RunPurpose = {}
): Promise<boolean> {
  const entry = await prisma.auditLog.findUnique({
    where: { id: run.id },
    select: { createdAt: true, metadata: true }
  })
  if (!entry) return false
  const newer = await prisma.activityRecommendation.findFirst({
    where: {
      userId,
      id: { not: run.id },
      date: new Date(run.day),
      createdAt: { gt: entry.createdAt },
      status: { not: 'FAILED' }
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true }
  })
  if (newer?.status !== 'PROCESSING') return !!newer

  await prisma.auditLog.update({
    where: { id: run.id },
    data: {
      metadata: { ...(entry.metadata as object), overtaken: { by: newer.id, ...purpose } }
    }
  })
  // One that failed before the note was there did not find it.
  const { status } =
    (await prisma.activityRecommendation.findUnique({
      where: { id: newer.id },
      select: { status: true }
    })) ?? {}
  return status && status !== 'FAILED' ? true : isOvertakenInQueue(userId, run, purpose)
}

/**
 * Starts the automatic run again that stopped for a request of the athlete which has now failed, so
 * that the day still gets its advice and email. Returns whether there was one.
 */
export async function resumeOvertakenRun(userId: string, recommendationId: string, day: Date) {
  const stopped = await prisma.auditLog.findFirst({
    where: {
      userId,
      action: AUTO_RUN_ACTION,
      createdAt: { gte: new Date(day.getTime() - 2 * 24 * 60 * 60 * 1000) },
      metadata: { path: ['overtaken', 'by'], equals: recommendationId }
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true }
  })
  if (!stopped) return false
  const run = { id: recommendationId, day: day.toISOString().slice(0, 10) }
  if (await isSuperseded(userId, run)) return false
  const { source, overtaken } = stopped.metadata as { source: string; overtaken: RunPurpose }
  const { current, lastRunId } = await findTodaysRecommendationRun(userId, day)
  await startAutomaticRun({
    userId,
    day: run.day,
    lastRunId,
    source,
    inputs: current,
    isRenewal: !!overtaken.isRenewal,
    emailForDay: overtaken.emailForDay,
    userFeedback: overtaken.userFeedback
  })
  return true
}

/** Notes what a manual run reads now: it may have waited since the athlete asked. */
export async function noteManualRunInputs(userId: string, recommendationId: string, day: Date) {
  try {
    const { count } = await prisma.auditLog.updateMany({
      where: { id: recommendationId, userId, action: AUTO_RUN_ACTION },
      data: {
        metadata: {
          day: day.toISOString().slice(0, 10),
          source: MANUAL_SOURCE,
          ...(await recommendationInputs(userId, day))
        }
      }
    })
    return count > 0
  } catch (error) {
    console.error('Failed to log the inputs of a recommendation:', error)
    return false
  }
}

/** Whether the day has advice newer than that of this run, finished or still on its way. */
async function isSuperseded(userId: string, run: Pick<AutomaticRun, 'id' | 'day'>) {
  const own = await prisma.activityRecommendation.findUnique({
    where: { id: run.id },
    select: { createdAt: true }
  })
  if (!own) return false
  const newer = await prisma.activityRecommendation.findFirst({
    where: {
      userId,
      date: new Date(run.day),
      createdAt: { gt: own.createdAt },
      status: { not: 'FAILED' }
    },
    select: { id: true }
  })
  return !!newer
}

/**
 * Renews the advice that a run has just saved if its data changed meanwhile: a sync that found the
 * run busy started nothing. Counts towards the same daily limit. Returns whether newer advice takes
 * the place of this one: the renewal, or what the athlete asked for meanwhile.
 */
export async function renewIfChangedDuringRun(
  userId: string,
  run: AutomaticRun,
  emailForDay?: string
) {
  if (await isSuperseded(userId, run)) return true
  // It replaced advice that the athlete asked for, which happens once.
  if (run.source === FOLLOW_UP_SOURCE) return false
  const { current, lastRunId, isCurrent, syncRenewals } = await findTodaysRecommendationRun(
    userId,
    new Date(run.day)
  )
  if (isCurrent || lastRunId !== run.id || syncRenewals >= MAX_SYNC_RENEWALS) return false
  // The run may have used up the allowance. No newer advice would follow then.
  if ((await getQuotaStatus(userId, 'activity_recommendation'))?.allowed === false) return false
  await startAutomaticRun({
    userId,
    day: run.day,
    lastRunId,
    source: SYNC_SOURCE,
    inputs: current,
    isRenewal: true,
    emailForDay
  })
  return true
}

/**
 * Renews the advice that the athlete asked for, once, if it no longer holds because of what happened
 * while it was made. Within the daily limit, and only where automatic advice is allowed. Returns
 * whether the new one takes its place.
 */
export async function followUpManualRun(
  userId: string,
  recommendationId: string,
  day: Date,
  userFeedback?: string
) {
  const run = { id: recommendationId, day: day.toISOString().slice(0, 10) }
  const { current, lastRunId, isObsolete, syncRenewals } = await findTodaysRecommendationRun(
    userId,
    day
  )
  if (!isObsolete || lastRunId !== run.id || syncRenewals >= MAX_SYNC_RENEWALS) return false
  if (await isSuperseded(userId, run)) return false
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiAutoAnalyzeReadiness: true, aiConsentGranted: true }
  })
  if (!user?.aiAutoAnalyzeReadiness || !allowsAutomaticAi(user)) return false
  if ((await getQuotaStatus(userId, 'activity_recommendation'))?.allowed === false) return false
  await startAutomaticRun({
    userId,
    day: run.day,
    lastRunId,
    source: FOLLOW_UP_SOURCE,
    inputs: current,
    isRenewal: true,
    userFeedback
  })
  return true
}
