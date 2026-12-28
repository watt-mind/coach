import { recordConnection } from './activity-source-status'
import { getUserTimezone } from './date'
import { prisma } from './db'
import { PROVIDER_INGEST_TASKS } from './integration-sync-guard'
import { FIRST_IMPORT_DAYS, getFirstImportStart, getSyncEnd } from './sync-range'
import { dispatchTask } from './task-dispatcher'

/**
 * Days of history that the first import asks for. Short where the service limits how much an app
 * may read. Garmin is missing on purpose: it sends its history itself (see `garmin-backfill`).
 */
const INITIAL_INGEST_WINDOWS: Record<string, number> = {
  intervals: FIRST_IMPORT_DAYS.intervals!,
  strava: FIRST_IMPORT_DAYS.strava!,
  wahoo: FIRST_IMPORT_DAYS.wahoo!,
  polar: FIRST_IMPORT_DAYS.polar!,
  oura: FIRST_IMPORT_DAYS.oura!,
  whoop: FIRST_IMPORT_DAYS.whoop!,
  withings: FIRST_IMPORT_DAYS.withings!,
  rouvy: FIRST_IMPORT_DAYS.rouvy!,
  ultrahuman: 7,
  yazio: 5
}

export async function userHasHealthConsent(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { healthConsentAcceptedAt: true }
  })

  return Boolean(user?.healthConsentAcceptedAt)
}

export async function triggerInitialProviderIngest(userId: string, provider: string) {
  const windowDays = INITIAL_INGEST_WINDOWS[provider]
  const taskId = PROVIDER_INGEST_TASKS[provider]
  if (!windowDays || !taskId) {
    return
  }

  const timezone = await getUserTimezone(userId)
  const endDate = getSyncEnd(provider, timezone)
  const startDate = getFirstImportStart(provider, windowDays, timezone)

  await recordConnection(userId, provider)

  // Set before the job is queued, so that a quick job can't be overwritten. Until the job starts,
  // the athlete would otherwise read that nothing was found.
  const row = { userId, provider }
  await prisma.integration.updateMany({ where: row, data: { syncStatus: 'SYNCING' } })

  try {
    await dispatchTask(
      taskId,
      {
        userId,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString()
      },
      {
        // Withings has an application-wide limit, which a concurrency key would split per user.
        ...(provider === 'withings' ? {} : { concurrencyKey: userId }),
        tags: [`user:${userId}`]
      }
    )
  } catch (error) {
    await prisma.integration.updateMany({
      where: { ...row, syncStatus: 'SYNCING' },
      data: { syncStatus: 'FAILED', errorMessage: 'The first import could not be started' }
    })
    throw error
  }

  if (provider === 'intervals') {
    await dispatchTask(
      'autodetect-intervals-profile',
      { userId },
      { concurrencyKey: userId, tags: [`user:${userId}`] }
    )
  }
}

/**
 * Starts the import right after an athlete has connected a service. The connection itself has
 * worked by then, so a job that can't be queued is logged and not reported as a failed connection.
 */
export async function startImportAfterConnect(userId: string, provider: string): Promise<void> {
  try {
    if (!(await userHasHealthConsent(userId))) return
    await triggerInitialProviderIngest(userId, provider)
  } catch (error) {
    console.error(`[Connect] Failed to start the first ${provider} import:`, error)
  }
}

export async function triggerDeferredProviderIngests(userId: string) {
  const integrations = await prisma.integration.findMany({
    where: {
      userId,
      provider: { in: Object.keys(INITIAL_INGEST_WINDOWS) }
    },
    select: { provider: true }
  })

  for (const integration of integrations) {
    try {
      await triggerInitialProviderIngest(userId, integration.provider)
    } catch (error) {
      // The others still get their import, and this one is marked as failed with a retry.
      console.error(`[Connect] Failed to start the first ${integration.provider} import:`, error)
    }
  }
}
