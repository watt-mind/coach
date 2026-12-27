import { v5 as uuidv5 } from 'uuid'
import { getUserLocalDate } from './date'
import { prisma } from './db'
import { getQuotaStatus } from './quotas/engine'
import {
  AUTO_RUN_ACTION,
  findTodaysRecommendationRun,
  recommendationInputs,
  SYNC_SOURCE,
  type RecommendationInputs
} from './recommendation-inputs'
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
  delay
}: {
  userId: string
  day: string
  lastRunId: string | null
  source: string
  inputs: RecommendationInputs
  isRenewal: boolean
  emailForDay?: string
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
      ...(emailForDay && { emailForDay })
    },
    {
      id: job,
      concurrencyKey: userId,
      tags: [`user:${userId}`],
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
  if (await isTaskRunningForUser('recommend-today-activity', userId)) return 'running'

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

/** Whether the day has advice newer than that of this run, finished or still on its way. */
async function isSuperseded(userId: string, run: AutomaticRun) {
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
