import type { Prisma } from '@prisma/client'
import { prisma } from './db'

/** The settings of an integration, its row locked until the end of the transaction. */
export async function lockIntegrationSettings(
  tx: Prisma.TransactionClient,
  userId: string,
  provider: string
): Promise<Record<string, unknown> | null | undefined> {
  const [row] = await tx.$queryRaw<{ settings: Record<string, unknown> | null }[]>`
    SELECT "settings" FROM "Integration"
    WHERE "userId" = ${userId} AND "provider" = ${provider}
    FOR UPDATE`
  return row?.settings
}

/**
 * Changes some keys of the settings, which are stored as a whole, without losing what another save
 * writes at the same time. Returning null leaves them as they are.
 */
export async function changeIntegrationSettings(
  userId: string,
  provider: string,
  change: (settings: Record<string, unknown> | null) => Record<string, unknown> | null
) {
  await prisma.$transaction(async (tx) => {
    const current = await lockIntegrationSettings(tx, userId, provider)
    // Disconnected in the meantime
    if (current === undefined) return
    const settings = change(current)
    if (!settings) return
    await tx.integration.update({
      where: { userId_provider: { userId, provider } },
      data: { settings: settings as Prisma.InputJsonValue }
    })
  })
}
