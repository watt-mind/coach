import { sportProfileTypes } from './ski-types'

export type SportFamily = 'Ride' | 'Run' | 'Swim' | 'Walk' | 'Hike' | 'Rowing' | 'Gym'

const FAMILY_WORDS: [RegExp, SportFamily][] = [
  [/ride|bik|cycl|mtb|gravel/, 'Ride'],
  [/run/, 'Run'],
  [/swim/, 'Swim'],
  [/walk/, 'Walk'],
  [/hik/, 'Hike'],
  [/row/, 'Rowing'],
  [/^(gym|weighttraining)$/, 'Gym']
]

/**
 * The plain type of an activity's sport, whatever spelling it was imported with: FIT files say
 * `Cycling` or `Swimming` where plans and sport profiles say `Ride` or `Swim`.
 */
export function sportFamily(type?: string | null): SportFamily | null {
  const key = (type || '').toLowerCase()
  if (key.includes('motor')) return null
  return FAMILY_WORDS.find(([pattern]) => pattern.test(key))?.[1] ?? null
}

/**
 * The athlete's own sport profiles for an activity type, best kind of match first: profiles that
 * list the type itself, else the plain type of its sport, else a part of its name.
 */
export function sportProfileMatches<T extends { isDefault?: boolean; types?: string[] | null }>(
  settings: T[],
  activityType: string
): T[] {
  const own = settings.filter((profile) => !profile.isDefault)
  const listing = (matches: (type: string) => boolean) =>
    own.filter((profile) => profile.types?.some(matches))

  const exactTypes = sportProfileTypes(activityType)
  const exact = listing((type) => exactTypes.includes(type))
  if (exact.length > 0) return exact

  const family = listing((type) => type === sportFamily(activityType))
  return family.length > 0 ? family : listing((type) => activityType.includes(type))
}

/** The profile that applies to an activity type: of several, one with thresholds; else the default. */
export function findSportProfile<
  T extends {
    isDefault?: boolean
    types?: string[] | null
    ftp?: number | null
    lthr?: number | null
  }
>(settings: T[], activityType?: string | null): T | null {
  const matches = activityType ? sportProfileMatches(settings, activityType) : []
  return (
    matches.find((profile) => profile.ftp != null || profile.lthr != null) ??
    matches[0] ??
    settings.find((profile) => profile.isDefault) ??
    null
  )
}

/** Plain sport filters include recordings saved under more specific types. */
export const SPORT_TYPE_GROUPS = {
  Ride: [
    'Ride',
    'VirtualRide',
    'GravelRide',
    'MountainBikeRide',
    'EBikeRide',
    'EMountainBikeRide',
    'TrackRide'
  ],
  Run: ['Run', 'TrailRun', 'VirtualRun']
}

export function expandSportTypes(types: string[]): string[] {
  return [
    ...new Set(
      types.flatMap((type) =>
        type === 'Ride' || type === 'Run' ? SPORT_TYPE_GROUPS[type] : [type]
      )
    )
  ]
}

export function sportTypeFilter(sport?: string | null) {
  if (!sport || sport === 'all') return undefined
  const types = expandSportTypes([sport])
  return { type: types.length === 1 ? sport : { in: types } }
}
