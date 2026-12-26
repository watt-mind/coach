import { prisma } from './db'
import { listActiveTaskRuns } from './task-dispatcher'

export const PROVIDER_INGEST_TASKS: Record<string, string> = {
  intervals: 'ingest-intervals',
  whoop: 'ingest-whoop',
  withings: 'ingest-withings',
  yazio: 'ingest-yazio',
  strava: 'ingest-strava',
  rouvy: 'ingest-rouvy',
  hevy: 'ingest-hevy',
  liftosaur: 'ingest-liftosaur',
  oura: 'ingest-oura',
  polar: 'ingest-polar',
  garmin: 'ingest-garmin',
  wahoo: 'ingest-wahoo',
  ultrahuman: 'ingest-ultrahuman'
}

const STALE_SYNC_MESSAGE = 'Previous sync did not complete'

export type SyncBlockReason = 'ingest-all' | 'provider'

export type SyncBlockResult =
  { blocked: false } | { blocked: true; provider: string; reason: SyncBlockReason }

export async function clearStaleSyncStatus(integrationId: string, provider: string) {
  // updateMany, because the athlete can disconnect the app in the meantime.
  await prisma.integration.updateMany({
    where: { id: integrationId, syncStatus: 'SYNCING' },
    data: {
      syncStatus: 'FAILED',
      errorMessage: STALE_SYNC_MESSAGE
    }
  })

  console.warn(`[Sync] Cleared stale SYNCING status for ${provider} (integration ${integrationId})`)
}

function isQueuedOrExecuting({ status }: { status: string }) {
  return status === 'QUEUED' || status === 'EXECUTING'
}

async function blocksSync(taskId: string, userId: string, syncing: boolean) {
  const runs = await listActiveTaskRuns(taskId, userId)
  return runs.some((run) => isQueuedOrExecuting(run) || (syncing && run.status === 'DELAYED'))
}

export async function isProviderActivelySyncing(
  userId: string,
  provider: string,
  checkBatch = true,
  syncing = true
): Promise<boolean> {
  const taskId = PROVIDER_INGEST_TASKS[provider]
  if (!taskId) {
    return false
  }

  try {
    const [providerRunning, batchRunning] = await Promise.all([
      blocksSync(taskId, userId, syncing),
      checkBatch && blocksSync('ingest-all', userId, syncing)
    ])

    return providerRunning || batchRunning
  } catch (error) {
    // Couldn't confirm run status (listActiveTaskRuns already retried and
    // gave up) — a transient Trigger.dev/Redis blip. Fail closed: treat the
    // integration as actively syncing so we neither clear its SYNCING
    // status nor let a duplicate sync be dispatched.
    console.warn(
      `[SyncGuard] Unable to determine sync status for provider "${provider}"; assuming active`,
      error
    )
    return true
  }
}

export async function resolveProviderSyncBlock(
  userId: string,
  integration: { id: string; provider: string; syncStatus: string | null | undefined },
  checkBatch = true
): Promise<SyncBlockResult> {
  const activelySyncing = await isProviderActivelySyncing(
    userId,
    integration.provider,
    checkBatch,
    integration.syncStatus === 'SYNCING'
  )

  if (activelySyncing) {
    return { blocked: true, provider: integration.provider, reason: 'provider' }
  }

  if (integration.syncStatus === 'SYNCING')
    await clearStaleSyncStatus(integration.id, integration.provider)
  return { blocked: false }
}

export async function resolveSyncAllBlock(userId: string): Promise<SyncBlockResult> {
  let batchRunning: boolean
  let batchDelayed = false
  try {
    const runs = await listActiveTaskRuns('ingest-all', userId)
    batchRunning = runs.some(isQueuedOrExecuting)
    batchDelayed = runs.some((run) => run.status === 'DELAYED')
  } catch (error) {
    // Same fail-closed reasoning as isProviderActivelySyncing above: an
    // unconfirmed run status must not be treated as "safe to dispatch".
    console.warn('[SyncGuard] Unable to determine ingest-all run status; assuming active', error)
    batchRunning = true
  }

  if (batchRunning || batchDelayed) {
    const syncingIntegration = await prisma.integration.findFirst({
      where: { userId, syncStatus: 'SYNCING' },
      select: { provider: true }
    })

    if (batchRunning || syncingIntegration) {
      return {
        blocked: true,
        provider: syncingIntegration?.provider || 'all',
        reason: 'ingest-all'
      }
    }
  }

  const syncingIntegrations = await prisma.integration.findMany({
    where: { userId, provider: { in: Object.keys(PROVIDER_INGEST_TASKS) } },
    select: { id: true, provider: true, syncStatus: true }
  })

  const blocks = await Promise.all(
    syncingIntegrations.map((integration) => resolveProviderSyncBlock(userId, integration, false))
  )
  return blocks.find((result) => result.blocked) ?? { blocked: false }
}

export function formatSyncInProgressMessage(block: {
  provider: string
  reason: SyncBlockReason
}): string {
  if (block.reason === 'ingest-all') {
    return block.provider === 'all'
      ? 'A sync of all connected apps is already in progress. You can monitor it in the activity monitor.'
      : `A sync of all connected apps is already in progress (currently syncing ${block.provider}). You can monitor it in the activity monitor.`
  }

  return `${block.provider} sync is already in progress. Sync All will be available when it finishes, or sync other apps individually from Settings.`
}
