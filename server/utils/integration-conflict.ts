import { isUniqueConflict } from './unique-conflict'

/**
 * True when an Integration write failed because the provider account is connected to another
 * user already (the unique index on provider and externalUserId).
 */
export function isExternalAccountConflict(error: any): boolean {
  return isUniqueConflict(error, 'Integration_provider_externalUserId_key', [
    'provider',
    'externalUserId'
  ])
}

function isDatabaseError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: unknown; name?: unknown; clientVersion?: unknown }
  if ('clientVersion' in candidate) return true
  if (typeof candidate.code === 'string' && /^P\d{4}$/.test(candidate.code)) return true
  if (typeof candidate.name === 'string' && candidate.name.startsWith('Prisma')) return true
  return false
}

export function oauthCallbackErrorParam(error: unknown): string {
  if (isExternalAccountConflict(error)) return 'account-already-linked'
  if (isDatabaseError(error)) return 'connection_failed'
  const message = error instanceof Error ? error.message : ''
  return message || 'connection_failed'
}
