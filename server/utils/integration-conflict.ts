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
