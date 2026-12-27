import { changeIntegrationSettings } from './integration-settings-write'

// Kept in the Intervals integration settings, so that a sync does not recreate deleted profiles.
export const DELETED_SPORT_PROFILES_KEY = 'deletedSportProfileIds'

function getDeletedIds(settings: unknown): string[] {
  const ids = (settings as Record<string, unknown> | null)?.[DELETED_SPORT_PROFILES_KEY]
  return Array.isArray(ids) ? (ids as string[]) : []
}

export async function rememberDeletedSportProfiles(userId: string, externalIds: (string | null)[]) {
  const ids = externalIds.filter((id): id is string => !!id)
  if (ids.length === 0) return

  await changeIntegrationSettings(userId, 'intervals', (settings) => ({
    ...settings,
    [DELETED_SPORT_PROFILES_KEY]: [...new Set([...getDeletedIds(settings), ...ids])]
  }))
}

/** Lets the next profile sync recreate the profiles that were deleted. */
export async function restoreDeletedSportProfiles(userId: string) {
  await changeIntegrationSettings(userId, 'intervals', (settings) => {
    if (getDeletedIds(settings).length === 0) return null
    const { [DELETED_SPORT_PROFILES_KEY]: _, ...rest } = settings!
    return rest
  })
}

export function withoutDeletedSportProfiles<T extends { externalId?: string | null }>(
  profiles: T[],
  integrationSettings: unknown
): T[] {
  const deleted = new Set(getDeletedIds(integrationSettings))
  return profiles.filter((profile) => !profile.externalId || !deleted.has(profile.externalId))
}
