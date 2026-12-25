import type { Integration } from '@prisma/client'
import { prisma } from './db'
import { isIntegrationAuthError, type IntegrationAuthError } from './integration-errors'

const TOKEN_TRANSACTION_TIMEOUT_MS = 20_000
/** Shorter than the transaction, so that a slow provider cannot answer after the rollback. */
export const TOKEN_REQUEST_TIMEOUT_MS = 15_000

export interface RefreshedCredentials {
  accessToken: string
  refreshToken: string
  expiresAt: Date
}

/**
 * Refreshes the credentials of a provider that rotates refresh tokens. The row lock lets one
 * caller at a time use a refresh token; a caller with older credentials gets the stored ones.
 * An IntegrationAuthError from the request marks the integration as failed.
 */
export async function refreshRotatingToken(
  integration: Integration,
  requestCredentials: (latest: Integration) => Promise<RefreshedCredentials>
): Promise<Integration> {
  const result = await prisma.$transaction(
    async (
      transaction
    ): Promise<{ integration: Integration } | { authError: IntegrationAuthError }> => {
      await transaction.$queryRaw`SELECT "id" FROM "Integration" WHERE "id" = ${integration.id} FOR UPDATE`

      const latest = await transaction.integration.findUnique({ where: { id: integration.id } })
      if (!latest) throw new Error('Integration no longer exists')

      if (
        latest.accessToken !== integration.accessToken ||
        latest.refreshToken !== integration.refreshToken
      ) {
        return { integration: latest }
      }

      try {
        const data = await requestCredentials(latest)
        return {
          integration: await transaction.integration.update({ where: { id: latest.id }, data })
        }
      } catch (error) {
        if (!isIntegrationAuthError(error)) throw error
        await transaction.integration.update({
          where: { id: latest.id },
          data: { syncStatus: 'FAILED', errorMessage: error.message }
        })
        // Returned, because throwing here would roll the status back.
        return { authError: error }
      }
    },
    { maxWait: TOKEN_TRANSACTION_TIMEOUT_MS, timeout: TOKEN_TRANSACTION_TIMEOUT_MS }
  )

  if ('authError' in result) throw result.authError
  return result.integration
}

/** The stored integration, refreshed if expired. The caller's object can hold rotated tokens. */
export async function ensureCurrentToken(
  integration: Integration,
  isExpired: (latest: Integration) => boolean,
  refresh: (latest: Integration) => Promise<Integration>
): Promise<Integration> {
  const latest = await prisma.integration.findUnique({ where: { id: integration.id } })
  if (!latest) return integration
  return isExpired(latest) ? refresh(latest) : latest
}
