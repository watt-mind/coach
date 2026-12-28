import type { Integration } from '@prisma/client'
import { prisma } from './db'
import { isIntegrationAuthError } from './integration-errors'

const TOKEN_TRANSACTION_TIMEOUT_MS = 20_000
/** Kept free after the request, so that a slow provider cannot answer after the rollback. */
const TOKEN_WRITE_MARGIN_MS = 5_000
/** A request with less time could be cut off after the provider rotated the token. */
const MIN_TOKEN_REQUEST_MS = 5_000
/** How long a rejected refresh token isn't tried again; each webhook would otherwise send it. */
const REJECTION_MEMORY_MS = 10 * 60_000

const rejections = new Map<string, { refreshToken: string | null; error: unknown; at: number }>()

export interface RefreshedCredentials {
  accessToken: string
  refreshToken: string
  expiresAt: Date
  scope?: string | null
  externalUserId?: string
}

export interface RefreshRotatingTokenOptions {
  /**
   * Decides whether an error from `requestCredentials` means the athlete's authorization was
   * rejected and should mark the integration FAILED (returning the message to store), or null
   * to leave the integration status unchanged and rethrow.
   * Defaults to marking FAILED for any IntegrationAuthError with `error.message`.
   */
  getFailureMessage?: (error: unknown) => string | null
}

/**
 * Refreshes the credentials of a provider that rotates refresh tokens. The row lock lets one
 * caller at a time use a refresh token; a caller with older credentials gets the stored ones.
 * An IntegrationAuthError from the request marks the integration as failed.
 */
export async function refreshRotatingToken(
  integration: Integration,
  requestCredentials: (latest: Integration, signal: AbortSignal) => Promise<RefreshedCredentials>,
  options: RefreshRotatingTokenOptions = {}
): Promise<Integration> {
  const getFailureMessage =
    options.getFailureMessage ??
    ((error: unknown) => (isIntegrationAuthError(error) ? error.message : null))

  const result = await prisma.$transaction(
    async (transaction): Promise<{ integration: Integration } | { error: unknown }> => {
      const startedAt = Date.now()
      await transaction.$queryRaw`SELECT "id" FROM "Integration" WHERE "id" = ${integration.id} FOR UPDATE`

      const latest = await transaction.integration.findUnique({ where: { id: integration.id } })
      if (!latest) throw new Error('Integration no longer exists')

      if (
        latest.accessToken !== integration.accessToken ||
        latest.refreshToken !== integration.refreshToken
      ) {
        return { integration: latest }
      }

      const rejection = rejections.get(latest.id)
      if (
        rejection &&
        rejection.refreshToken === latest.refreshToken &&
        latest.syncStatus === 'FAILED' &&
        Date.now() - rejection.at < REJECTION_MEMORY_MS
      ) {
        return { error: rejection.error }
      }

      // The wait for the lock counts against the transaction timeout.
      const requestMs =
        TOKEN_TRANSACTION_TIMEOUT_MS - TOKEN_WRITE_MARGIN_MS - (Date.now() - startedAt)
      if (requestMs < MIN_TOKEN_REQUEST_MS) {
        throw new Error('Not enough time left to refresh the token')
      }

      try {
        const data = await requestCredentials(latest, AbortSignal.timeout(requestMs))
        rejections.delete(latest.id)
        return {
          integration: await transaction.integration.update({ where: { id: latest.id }, data })
        }
      } catch (error) {
        const failureMessage = getFailureMessage(error)
        if (!failureMessage) throw error
        if (latest.syncStatus !== 'FAILED' || latest.errorMessage !== failureMessage) {
          await transaction.integration.update({
            where: { id: latest.id },
            data: { syncStatus: 'FAILED', errorMessage: failureMessage }
          })
        }
        rejections.set(latest.id, { refreshToken: latest.refreshToken, error, at: Date.now() })
        // Returned, because throwing here would roll the status back.
        return { error }
      }
    },
    { maxWait: TOKEN_TRANSACTION_TIMEOUT_MS, timeout: TOKEN_TRANSACTION_TIMEOUT_MS }
  )

  if ('error' in result) throw result.error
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
