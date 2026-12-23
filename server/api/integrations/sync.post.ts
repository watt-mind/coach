import { z } from 'zod'
import { getServerSession } from '../../utils/session'
import { dispatchTask } from '../../utils/task-dispatcher'
import { getUserTimezone, getUserLocalDate } from '../../utils/date'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import {
  formatSyncInProgressMessage,
  resolveProviderSyncBlock,
  resolveSyncAllBlock
} from '../../utils/integration-sync-guard'

// CW-90: Garmin partner guidance treats Push/Ping as the primary realtime
// delivery channel; ad-hoc pull (this endpoint + trigger/ingest-garmin.ts)
// exists only to recover from a missed or delayed push, never as a
// routine/primary sync path. These two constants bound that "recovery-only"
// role at the HTTP layer, so a caller gets immediate feedback instead of a
// silent no-op. Keep them in sync with the mirrored copies in
// trigger/ingest-garmin.ts (which enforces the same bounds again at the task
// level as defense-in-depth, since "Sync All" reaches that task without
// going through this per-provider check). See
// docs/01-architecture/system-overview.md#garmin-push-first-policy.
const GARMIN_ADHOC_MAX_LOOKBACK_DAYS = 3
const GARMIN_ADHOC_MIN_INTERVAL_MS = 15 * 60 * 1000 // 15 minutes

defineRouteMeta({
  openAPI: {
    tags: ['Integrations'],
    summary: 'Trigger sync',
    description: 'Triggers a background job to sync data from an integration provider.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['provider'],
            properties: {
              provider: {
                type: 'string',
                enum: [
                  'intervals',
                  'whoop',
                  'withings',
                  'yazio',
                  'strava',
                  'rouvy',
                  'hevy',
                  'liftosaur',
                  'fitbit',
                  'oura',
                  'polar',
                  'garmin',
                  'wahoo',
                  'ultrahuman',
                  'all'
                ]
              },
              days: {
                type: 'number',
                description: 'Number of days to sync.'
              }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                jobId: { type: 'string' },
                provider: { type: 'string' },
                message: { type: 'string' },
                dateRange: {
                  type: 'object',
                  properties: {
                    start: { type: 'string', format: 'date-time' },
                    end: { type: 'string', format: 'date-time' }
                  }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid provider' },
      401: { description: 'Unauthorized' },
      404: { description: 'Integration not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.id) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const userId = (session.user as any).id

  const body = await readBody(event)
  const { provider } = body
  let { days } = body

  // Defensive check for 'days' - if it's an object (common from USelectMenu), extract the value
  if (days && typeof days === 'object' && 'value' in days) {
    days = days.value
  }

  if (
    !provider ||
    ![
      'intervals',
      'whoop',
      'withings',
      'yazio',
      'strava',
      'rouvy',
      'hevy',
      'liftosaur',
      'fitbit',
      'oura',
      'polar',
      'garmin',
      'wahoo',
      'ultrahuman',
      'all'
    ].includes(provider)
  ) {
    throw createError({
      statusCode: 400,
      message:
        'Invalid provider. Must be "intervals", "whoop", "withings", "yazio", "strava", "hevy", "liftosaur", "fitbit", "oura", "polar", "garmin", "wahoo", "ultrahuman", or "all"'
    })
  }

  // Calculate date range based on the most comprehensive sync window
  // When syncing all, use the most comprehensive date range (Intervals.icu's range)
  const timezone = await getUserTimezone(userId)
  const now = getUserLocalDate(timezone) // UTC midnight of user's "today"
  const startDate = new Date(now)

  // Check if we need a full sync for this provider (if it's the first time)
  let isInitialSync = false

  if (provider === 'intervals') {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider: 'intervals'
        }
      }
    })

    // If we haven't completed an initial sync yet, or if it's explicitly marked as false
    if (integration && integration.initialSyncCompleted === false) {
      isInitialSync = true
    }
  }

  if (days) {
    startDate.setUTCDate(startDate.getUTCDate() - days)
  } else if (provider === 'all') {
    // For batch sync, use a moderate 7-day window for recent data
    // This balances API rate limits across all services
    startDate.setUTCDate(startDate.getUTCDate() - 7)
  } else {
    // Individual provider sync windows
    // For Intervals: last 90 days + next 30 days (to capture future planned workouts)
    // For Whoop: last 90 days
    // For Withings: last 90 days
    // For Yazio: last 5 days (to avoid rate limiting - older data is kept as-is)
    // For Strava: last 7 days (to respect API rate limits - 200 req/15min, 2000/day)
    // For Fitbit: last 7 days (nutrition history)
    // For Garmin: last 1 day (Pull API maximum range is 24 hours)
    let daysBack =
      provider === 'yazio'
        ? 5
        : provider === 'strava' || provider === 'rouvy'
          ? 7
          : provider === 'fitbit'
            ? 7
            : provider === 'garmin'
              ? 1
              : provider === 'ultrahuman'
                ? 7
                : provider === 'wahoo'
                  ? 90
                  : 90
    // Logic for Intervals.icu:
    // If it's the first sync (initialSyncCompleted is false), fetch 90 days history
    // Otherwise, just fetch the last 7 days to save resources
    if (provider === 'intervals' && !isInitialSync) {
      daysBack = 7
    }

    startDate.setUTCDate(startDate.getUTCDate() - daysBack)
  }

  // CW-90: enforce the recovery-only bound regardless of the branch above —
  // a caller-supplied `days` override (or the 'all' batch window) must not
  // be able to turn a Garmin ad-hoc pull into a multi-week historical
  // backfill. Garmin's own Pull API is limited to a 24h window per request;
  // a few days of lookback is enough to recover from a brief push outage.
  if (provider === 'garmin') {
    const earliestAllowedStart = new Date(now)
    earliestAllowedStart.setUTCDate(
      earliestAllowedStart.getUTCDate() - GARMIN_ADHOC_MAX_LOOKBACK_DAYS
    )
    if (startDate < earliestAllowedStart) {
      startDate.setTime(earliestAllowedStart.getTime())
    }
  }

  const endDate =
    provider === 'intervals' || provider === 'all'
      ? new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) // +30 days for planned workouts (Intervals & All)
      : new Date(now) // Today for Whoop, Yazio, Strava individually

  // Check if integration exists (skip for 'all' since it syncs all available)
  if (provider !== 'all') {
    const integration = await prisma.integration.findUnique({
      where: {
        userId_provider: {
          userId,
          provider
        }
      }
    })

    if (!integration) {
      throw createError({
        statusCode: 404,
        message: `${provider} integration not found. Please connect your account first.`
      })
    }

    const providerSyncBlock = await resolveProviderSyncBlock(userId, integration)
    if (providerSyncBlock.blocked) {
      throw createError({
        statusCode: 409,
        message: formatSyncInProgressMessage(providerSyncBlock),
        data: {
          code: 'SYNC_IN_PROGRESS',
          provider: providerSyncBlock.provider,
          reason: providerSyncBlock.reason
        }
      })
    }

    // CW-90: Garmin ad-hoc pull is recovery-only. Push delivers routine data
    // automatically, so a manual sync fired again moments after the last
    // successful one isn't recovering from anything — reject it with clear
    // feedback instead of silently re-polling Garmin's Pull API.
    if (provider === 'garmin' && integration.lastSyncAt) {
      const elapsedMs = Date.now() - new Date(integration.lastSyncAt).getTime()
      if (elapsedMs < GARMIN_ADHOC_MIN_INTERVAL_MS) {
        const retryAfterMs = GARMIN_ADHOC_MIN_INTERVAL_MS - elapsedMs
        throw createError({
          statusCode: 429,
          message: `Garmin syncs automatically via Push — ad-hoc sync is for recovery only. Please wait ${Math.ceil(retryAfterMs / 60000)} more minute(s) before syncing manually again.`,
          data: {
            code: 'GARMIN_ADHOC_COOLDOWN',
            provider: 'garmin',
            retryAfterMs
          }
        })
      }
    }
  } else {
    const syncAllBlock = await resolveSyncAllBlock(userId)
    if (syncAllBlock.blocked) {
      throw createError({
        statusCode: 409,
        message: formatSyncInProgressMessage(syncAllBlock),
        data: {
          code: 'SYNC_IN_PROGRESS',
          provider: syncAllBlock.provider,
          reason: syncAllBlock.reason
        }
      })
    }
  }

  // Trigger the appropriate job
  const taskId =
    provider === 'all'
      ? 'ingest-all'
      : provider === 'intervals'
        ? 'ingest-intervals'
        : provider === 'whoop'
          ? 'ingest-whoop'
          : provider === 'withings'
            ? 'ingest-withings'
            : provider === 'yazio'
              ? 'ingest-yazio'
              : provider === 'strava'
                ? 'ingest-strava'
                : provider === 'rouvy'
                  ? 'ingest-rouvy'
                  : provider === 'fitbit'
                    ? 'ingest-fitbit'
                    : provider === 'oura'
                      ? 'ingest-oura'
                      : provider === 'polar'
                        ? 'ingest-polar'
                        : provider === 'garmin'
                          ? 'ingest-garmin'
                          : provider === 'wahoo'
                            ? 'ingest-wahoo'
                            : provider === 'ultrahuman'
                              ? 'ingest-ultrahuman'
                              : provider === 'liftosaur'
                                ? 'ingest-liftosaur'
                                : 'ingest-hevy'

  try {
    const handle = await dispatchTask(
      taskId,
      {
        userId,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        manualSync: true
      },
      {
        // Withings has an application-wide limit, which a concurrency key would split per user.
        ...(taskId === 'ingest-withings' ? {} : { concurrencyKey: userId }),
        tags: [`user:${userId}`]
      }
    )

    await publishTaskRunStartedEvent(userId, taskId, handle)

    return {
      success: true,
      jobId: handle.id,
      provider,
      message: `Started syncing ${provider} data`,
      dateRange: {
        start: startDate.toISOString(),
        end: endDate.toISOString()
      }
    }
  } catch (error) {
    console.error(`[Sync] Failed to trigger task:`, error)
    throw createError({
      statusCode: 500,
      message: `Failed to trigger sync: ${error instanceof Error ? error.message : 'Unknown error'}`
    })
  }
})
