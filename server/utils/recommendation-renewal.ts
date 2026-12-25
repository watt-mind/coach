import { getUserLocalDate } from './date'
import { AUTO_RUN_ACTION, findAutomaticRecommendation } from './recommendation-inputs'
import { auditLogRepository } from './repositories/auditLogRepository'
import { dispatchTask, isTaskRunningForUser } from './task-dispatcher'

export type RecommendationRenewal = 'started' | 'running' | 'current' | 'no-new-wellness'

/**
 * Starts today's recommendation after a sync, unless the last one was made from the same data.
 * Without new wellness data it only renews one that was started today.
 */
export async function renewRecommendationAfterSync(
  userId: string,
  timezone: string,
  hasNewWellness: boolean
): Promise<RecommendationRenewal> {
  const now = new Date()
  const today = getUserLocalDate(timezone, now)
  const day = today.toISOString().slice(0, 10)
  const { inputs, lastRunId, isCurrent } = await findAutomaticRecommendation(userId, today)
  if (isCurrent) return 'current'
  if (!lastRunId && !hasNewWellness) return 'no-new-wellness'

  // After reading the last run: a sync at the same time has then either started its job already, or
  // uses the same job ID as this one.
  if (await isTaskRunningForUser('recommend-today-activity', userId)) return 'running'

  await dispatchTask(
    'recommend-today-activity',
    { userId, date: now, source: 'AUTOMATIC' },
    {
      // A finished job keeps its ID for a day, so each renewal needs another one.
      id: `recommend-today-activity:${userId}:${day}:${lastRunId ?? 'first'}`,
      concurrencyKey: userId,
      tags: [`user:${userId}`]
    }
  )
  await auditLogRepository.log({
    userId,
    action: AUTO_RUN_ACTION,
    resourceType: 'ActivityRecommendation',
    metadata: { date: now.toISOString(), day, source: 'ingest-all', inputs }
  })
  return 'started'
}
