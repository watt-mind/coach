import { prisma } from './db'

// Kept in the Intervals integration settings, so that a sync does not recreate deleted profiles.
export const DELETED_SPORT_PROFILES_KEY = 'deletedSportProfileIds'

function getDeletedIds(settings: unknown): string[] {
  const ids = (settings as Record<string, unknown> | null)?.[DELETED_SPORT_PROFILES_KEY]
  return Array.isArray(ids) ? (ids as string[]) : []
}

export async function rememberDeletedSportProfiles(userId: string, externalIds: (string | null)[]) {
  const ids = externalIds.filter((id): id is string => !!id)
  if (ids.length === 0) return

  const where = { userId_provider: { userId, provider: 'intervals' } }
  const integration = await prisma.integration.findUnique({ where })
  if (!integration) return

  await prisma.integration.update({
    where,
    data: {
      settings: {
        ...(integration.settings as Record<string, any> | null),
        [DELETED_SPORT_PROFILES_KEY]: [...new Set([...getDeletedIds(integration.settings), ...ids])]
      }
    }
  })
}

/** Lets the next profile sync recreate the profiles that were deleted. */
export async function restoreDeletedSportProfiles(userId: string) {
  const where = { userId_provider: { userId, provider: 'intervals' } }
  const integration = await prisma.integration.findUnique({ where })
  if (!integration || getDeletedIds(integration.settings).length === 0) return

  const { [DELETED_SPORT_PROFILES_KEY]: _, ...settings } = integration.settings as Record<
    string,
    any
  >
  await prisma.integration.update({ where, data: { settings } })
}

export function withoutDeletedSportProfiles<T extends { externalId?: string | null }>(
  profiles: T[],
  integrationSettings: unknown
): T[] {
  const deleted = new Set(getDeletedIds(integrationSettings))
  return profiles.filter((profile) => !profile.externalId || !deleted.has(profile.externalId))
}
