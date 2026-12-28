import { prisma } from './db'
import { changeIntegrationSettings } from './integration-settings-write'
import { shouldIngestActivities } from './integration-settings'

/**
 * A connection that has not imported for longer was given up, and others bring the activities. One
 * that never imported counts from when it was made.
 */
const FAILED_SOURCE_DAYS = 30

/** When the athlete connected a service, in its settings. The Garmin callback writes it too. */
export const CONNECTED_AT_KEY = 'connectedAt'

/** Keeps when a service was connected. The connection works without it, so this never fails. */
export async function recordConnection(userId: string, provider: string): Promise<void> {
  try {
    await changeIntegrationSettings(userId, provider, (settings) => ({
      ...settings,
      [CONNECTED_AT_KEY]: new Date().toISOString()
    }))
  } catch (error) {
    console.error(`[Connect] Failed to note when ${provider} was connected:`, error)
  }
}

/** Whether a source of activities has failed since its last import, so done sessions can be missing. */
export async function isActivitySyncFailing(userId: string, now: Date) {
  const since = new Date(now.getTime() - FAILED_SOURCE_DAYS * 24 * 60 * 60 * 1000)
  const sources = await prisma.integration.findMany({
    where: {
      userId,
      // It has no activities.
      provider: { not: 'ultrahuman' },
      AND: [
        {
          OR: [
            { lastSyncAt: { gte: since } },
            { settings: { path: [CONNECTED_AT_KEY], gte: since.toISOString() } }
          ]
        },
        // A retry that runs right now keeps the error of the last one.
        { OR: [{ syncStatus: 'FAILED' }, { syncStatus: 'SYNCING', errorMessage: { not: null } }] }
      ]
    },
    select: { provider: true, ingestWorkouts: true, settings: true }
  })
  return sources.some(({ provider, ingestWorkouts, settings }) =>
    shouldIngestActivities(provider, ingestWorkouts, settings as Record<string, unknown> | null)
  )
}
