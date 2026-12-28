import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { hasOwnFtp } from './workout-ftp'
import { hasRunningPace, sportProfileMatches, thresholdProfile } from '../../shared/sport-family'

export const THRESHOLD_FIELDS: Record<string, 'ftp' | 'lthr' | 'maxHr' | 'thresholdPace'> = {
  FTP: 'ftp',
  LTHR: 'lthr',
  MAX_HR: 'maxHr',
  THRESHOLD_PACE: 'thresholdPace'
}

/** The athlete's present value for a target, in the unit of the recommendation (s/km for pace). */
export function readStoredThreshold(
  metric: string,
  { defaultProfile, sportProfile, isOwnThreshold }: Awaited<ReturnType<typeof findThresholdTarget>>,
  user: { ftp?: number | null; lthr?: number | null; maxHr?: number | null } | null | undefined
): number | null {
  const field = THRESHOLD_FIELDS[metric]!
  const isPace = field === 'thresholdPace'
  const general = isPace || isOwnThreshold ? null : user?.[field]
  const stored = (sportProfile ?? defaultProfile)?.[field] || general
  return stored ? (isPace ? 1000 / stored : stored) : null
}

/**
 * The profile a threshold recommendation is about, whether it leaves the general values, and
 * whether that profile was deleted since.
 */
export async function findThresholdTarget(
  userId: string,
  metric: string,
  recorded:
    { workoutId?: unknown; sportName?: unknown; sportProfileId?: unknown } | null | undefined,
  client: Prisma.TransactionClient = prisma
) {
  const profileId = recorded?.sportProfileId
  const name = typeof recorded?.sportName === 'string' ? recorded.sportName.trim() : ''
  const defaultProfile = await sportSettingsRepository.getDefault(userId, client)

  // Older recommendations have no profile id: only the name, or neither.
  let sportProfile: any = null
  if (profileId || name) {
    const profiles: any[] = await sportSettingsRepository.getByUserId(userId, client)
    const matches = profiles.filter((profile) =>
      profileId ? profile.id === profileId : profile.name?.trim() === name
    )
    if (matches.length === 1) sportProfile = matches[0]
  }

  // Its sport decides when no profile is recorded, or one that lists no activity types.
  const needsWorkout =
    typeof recorded?.workoutId === 'string' &&
    (sportProfile ? !sportProfile.isDefault && !sportProfile.types?.length : !profileId)
  const workout = needsWorkout
    ? await client.workout.findUnique({
        where: { id: recorded.workoutId as string },
        select: { type: true }
      })
    : null
  if (!sportProfile && !profileId && workout?.type) {
    const selected = await sportSettingsRepository.getForActivityType(userId, workout.type, client)
    sportProfile = thresholdProfile(selected, THRESHOLD_FIELDS[metric]!)
  }

  // The general FTP and LTHR are for cycling, and there is no general pace. The maximum heart
  // rate belongs to the athlete.
  const types: string[] = sportProfile?.types?.length ? sportProfile.types : [workout?.type ?? '']
  const isOwnThreshold =
    !!sportProfile &&
    sportProfile.id !== defaultProfile?.id &&
    (metric === 'THRESHOLD_PACE' || (['FTP', 'LTHR'].includes(metric) && hasOwnFtp({ types })))

  return {
    defaultProfile,
    sportProfile,
    isOwnThreshold,
    isMissing: !sportProfile && !!(profileId || name)
  }
}

/**
 * Whether the activity behind a recommendation has another sport by now than the one that the
 * recommendation is about. `type` is the present type of the activity.
 */
export async function isFromOtherSport(
  userId: string,
  metric: string,
  recorded: { workoutId?: unknown; workoutType?: unknown } | null | undefined,
  type: string | null | undefined,
  target: Awaited<ReturnType<typeof findThresholdTarget>>,
  client: Prisma.TransactionClient = prisma
): Promise<boolean> {
  if (!type) return false
  if (metric === 'THRESHOLD_PACE' && !hasRunningPace(type)) return true

  const { sportProfile } = target
  if (
    sportProfile?.types?.length &&
    !sportProfile.isDefault &&
    sportProfileMatches([sportProfile], type).length === 0
  ) {
    return true
  }

  // A general value fits any sport without a threshold of its own. Without the type of that time,
  // a profile that was added since looks the same as another sport.
  if (typeof recorded?.workoutType !== 'string' || recorded.workoutType === type) return false
  const present = await findThresholdTarget(
    userId,
    metric,
    { workoutId: recorded.workoutId },
    client
  )
  const valueOf = ({ isOwnThreshold, sportProfile }: typeof target) =>
    isOwnThreshold ? sportProfile.id : 'general'
  return valueOf(present) !== valueOf(target)
}
