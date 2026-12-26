import { getUserLocalDate } from './date'
import { AUTO_RUN_ACTION, findTodaysRecommendationRun, SYNC_SOURCE } from './recommendation-inputs'
import { auditLogRepository } from './repositories/auditLogRepository'
import { dispatchTask, isTaskRunningForUser } from './task-dispatcher'

export type RecommendationRenewal =
  'started' | 'running' | 'current' | 'no-new-wellness' | 'limit-reached'

/** Per athlete and local day, so that data that keeps changing can't cost much. */
const MAX_SYNC_RENEWALS = 3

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
  const now = new Date()
  const today = getUserLocalDate(timezone, now)
  const day = today.toISOString().slice(0, 10)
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

  // A finished job keeps its ID for a day, so each renewal needs another one.
  const job = `recommend-today-activity:${userId}:${day}:${lastRunId ?? 'first'}`
  await dispatchTask(
    'recommend-today-activity',
    {
      userId,
      date: now,
      source: 'AUTOMATIC',
      isRenewal: !!lastRunId,
      ...(emailForDay && { emailForDay })
    },
    {
      id: job,
      concurrencyKey: userId,
      tags: [`user:${userId}`]
    }
  )
  await auditLogRepository.log({
    userId,
    action: AUTO_RUN_ACTION,
    resourceType: 'ActivityRecommendation',
    metadata: { date: now.toISOString(), day, source: SYNC_SOURCE, job, ...current }
  })
  return 'started'
}
