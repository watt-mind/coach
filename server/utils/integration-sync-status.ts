import { logger } from '@trigger.dev/sdk/v3'
import type { Prisma } from '@prisma/client'
import type { IngestionResult } from '../../trigger/types'
import { prisma } from './db'

/** Matched by `code`: the concrete Prisma error class differs between engines and adapters. */
export function isRecordNotFoundError(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'P2025'
}

/**
 * Result for an ingest run whose integration row is gone. The athlete disconnecting while a
 * sync is queued is expected, so this resolves instead of throwing: the self-hosted worker
 * does not honour `AbortTaskRunError` (CW-602), whereas a plain value is terminal everywhere.
 */
export function integrationDisconnectedResult(
  providerName: string,
  context: { userId: string; startDate?: string; endDate?: string }
): IngestionResult {
  const { userId, startDate, endDate } = context

  return {
    success: false,
    counts: {},
    message: `${providerName} integration not found for user; it was disconnected. Skipping sync.`,
    userId,
    startDate,
    endDate
  }
}

/**
 * Writes sync status onto the integration row. Returns `false` if the row no longer exists.
 *
 * Pass `ingestionFailed` when an ingestion error is about to be rethrown, so that a failing
 * status write is logged instead of replacing it.
 */
export async function writeSyncStatus(
  integrationId: string,
  data: Prisma.IntegrationUpdateInput,
  { ingestionFailed = false }: { ingestionFailed?: boolean } = {}
): Promise<boolean> {
  try {
    await prisma.integration.update({ where: { id: integrationId }, data })
    return true
  } catch (error) {
    if (isRecordNotFoundError(error)) {
      logger.log('Integration was disconnected during sync; skipping sync-status update', {
        integrationId
      })
      return false
    }

    if (ingestionFailed) {
      logger.error('Failed to record sync failure status', {
        integrationId,
        error: error instanceof Error ? error.message : String(error)
      })
      return true
    }

    throw error
  }
}
