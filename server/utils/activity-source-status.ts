import { prisma } from './db'
import { shouldIngestActivities } from './integration-settings'

/** A connection that has not imported for longer was given up, and others bring the activities. */
const FAILED_SOURCE_DAYS = 30

/** Whether a source of activities has failed since its last import, so done sessions can be missing. */
export async function isActivitySyncFailing(userId: string, now: Date) {
  const sources = await prisma.integration.findMany({
    where: {
      userId,
      // It has no activities.
      provider: { not: 'ultrahuman' },
      lastSyncAt: { gte: new Date(now.getTime() - FAILED_SOURCE_DAYS * 24 * 60 * 60 * 1000) },
      // A retry that runs right now keeps the error of the last one.
      OR: [{ syncStatus: 'FAILED' }, { syncStatus: 'SYNCING', errorMessage: { not: null } }]
    },
    select: { provider: true, ingestWorkouts: true, settings: true }
  })
  return sources.some(({ provider, ingestWorkouts, settings }) =>
    shouldIngestActivities(provider, ingestWorkouts, settings as Record<string, unknown> | null)
  )
}
