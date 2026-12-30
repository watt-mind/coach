import { storedActivityTypes } from './activity-type-spellings'
import { adaptiveSport } from './adaptive-sports'
import { sportProfileTypes } from './ski-types'
import { containsText } from './text-filter'

export type SportFamily = 'Ride' | 'Run' | 'Swim' | 'Walk' | 'Hike' | 'Rowing' | 'Strength'

const RACE_FORMAT = /triathlon|duathlon|aquathlon|aquabike|swim-?run/i

export function raceFormat(type?: string | null) {
  return type?.match(RACE_FORMAT)?.[0]?.toLowerCase().replace('-', '')
}

export function raceSports(type?: string | null): SportFamily[] | null {
  switch (raceFormat(type)) {
    case 'aquabike':
      return ['Swim', 'Ride']
    case 'aquathlon':
    case 'swimrun':
      return ['Swim', 'Run']
    case 'duathlon':
      return ['Run', 'Ride']
    case 'triathlon':
      return ['Swim', 'Ride', 'Run']
    default:
      return null
  }
}

/** `Aquabike` and `Swimrun` would otherwise read as a ride and a run. */
export const isWholeSession = (type?: string | null) =>
  RACE_FORMAT.test(type || '') || /multi-?sport/i.test(type || '')

const FAMILY_WORDS: [RegExp, SportFamily][] = [
  [/ride|bik|cycl|mtb|gravel/, 'Ride'],
  [/run/, 'Run'],
  [/swim/, 'Swim'],
  [/walk/, 'Walk'],
  [/hik/, 'Hike'],
  [/treadmill/, 'Run'],
  [/row/, 'Rowing'],
  [/gym|weight|strength|resistance/, 'Strength']
]

/**
 * The plain type of an activity's sport, whatever spelling it was imported with: FIT files say
 * `Cycling` or `Swimming` where plans and sport profiles say `Ride` or `Swim`.
 */
export function sportFamily(type?: string | null): SportFamily | null {
  const key = (type || '').toLowerCase()
  if (key.includes('motor') || adaptiveSport(key) || isWholeSession(key)) return null
  return FAMILY_WORDS.find(([pattern]) => pattern.test(key))?.[1] ?? null
}

/** Whether the pace of an activity says something about running. */
export function hasRunningPace(type?: string | null): boolean {
  return sportFamily(type) === 'Run'
}

/** Families whose names have nothing in common: Strava's `Gym` is a `WeightTraining` elsewhere. */
const FAMILY_SEARCH_WORDS: Partial<Record<SportFamily, string[]>> = {
  Rowing: ['row'],
  Strength: ['gym', 'weight', 'strength', 'resistance']
}

const containsWord = (word: string) => ({
  type: containsText(word)
})

/** Words that ask for a sport as a whole. Any other word, such as `TrailRun`, names one kind. */
const PLAIN_SPORT_WORDS: [RegExp, SportFamily][] = [
  [/^(rides?|riding|cycl(e|ing)|bik(e|ing))$/i, 'Ride'],
  [/^(runs?|running)$/i, 'Run'],
  [/^(swims?|swimming)$/i, 'Swim'],
  [/^(walks?|walking)$/i, 'Walk'],
  [/^(hikes?|hiking)$/i, 'Hike']
]

/** Names that hold the word of a sport without being it, as `sportFamily` reads them. */
const OTHER_SPORTS = [
  'motor',
  'wheelchair',
  ...['', ' ', '_', '-'].flatMap((gap) => [`hand${gap}cycl`, `hand${gap}bik`]),
  'triathlon',
  'duathlon',
  'aquathlon',
  'aquabike',
  'swimrun',
  'swim-run',
  'multisport',
  'multi-sport'
]

const RIDE_WORDS = ['ride', 'bik', 'cycl', 'mtb', 'gravel']

/** The words of each plain sport, and those that make a name another sport all the same. */
const PLAIN_SPORT_SEARCH: Partial<Record<SportFamily, { words: string[]; not: string[] }>> = {
  Ride: { words: RIDE_WORDS, not: [] },
  Run: { words: ['run', 'treadmill'], not: [...RIDE_WORDS, 'walk', 'hik'] },
  Swim: { words: ['swim'], not: RIDE_WORDS },
  Walk: { words: ['walk'], not: [...RIDE_WORDS, 'run', 'swim'] },
  Hike: { words: ['hik'], not: [...RIDE_WORDS, 'run', 'swim', 'walk'] }
}

/** The Prisma filter for a sport that someone asks for in words, to add to the `AND` of a query. */
export function sportSearchFilter(type: string) {
  const plain = PLAIN_SPORT_WORDS.find(([pattern]) => pattern.test(type.trim()))?.[1]
  if (plain) {
    const { words, not } = PLAIN_SPORT_SEARCH[plain]!
    return { OR: words.map(containsWord), NOT: [...not, ...OTHER_SPORTS].map(containsWord) }
  }
  const words = FAMILY_SEARCH_WORDS[sportFamily(type) as SportFamily]
  if (words) return { OR: words.map(containsWord) }
  if (/^\s*tennis\s*$/i.test(type)) return { ...containsWord('tennis'), NOT: containsWord('table') }
  return containsWord(type)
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

  if (isWholeSession(activityType)) return []
  const adaptive = adaptiveSport(activityType)
  if (adaptive) return listing((type) => adaptiveSport(type) === adaptive)

  const sport = sportFamily(activityType)
  const family = listing(
    (type) => type === sport || (sport === 'Strength' && sportFamily(type) === sport)
  )
  return family.length > 0 ? family : listing((type) => activityType.includes(type))
}

type SportProfile = {
  isDefault?: boolean
  types?: string[] | null
  ftp?: number | null
  lthr?: number | null
  maxHr?: number | null
  thresholdPace?: number | null
  createdAt?: Date | string | null
  id?: string
  powerZones?: unknown
  paceZones?: unknown
  hrZones?: unknown
  zoneConfiguration?: unknown
}

const origins = Symbol('threshold profiles')

/** The stored row that owns a value, for threshold history, detection and edits. */
export function thresholdProfile<T>(profile: T, field: string): T {
  const sources = (profile as { [origins]?: { own: T; inherited: Map<string, T> } })?.[origins]
  return sources?.inherited.get(field) ?? sources?.own ?? profile
}

function withFamilyThresholds<T extends SportProfile>(
  own: T,
  plain: T,
  usesPower: boolean,
  usesPace: boolean
): T {
  const resolved = { ...own }
  const inherited = new Map<string, T>()
  const fill = (field: 'ftp' | 'lthr' | 'maxHr' | 'thresholdPace') => {
    if (!own[field] && plain[field]) {
      resolved[field] = plain[field]
      inherited.set(field, plain)
    }
  }
  fill('lthr')
  fill('maxHr')
  if (usesPower) fill('ftp')
  if (usesPace) fill('thresholdPace')
  if (!inherited.size) return own

  const cleared = (own.zoneConfiguration as { clearedZones?: Record<string, boolean> } | null)
    ?.clearedZones
  const zones = (key: 'powerZones' | 'paceZones' | 'hrZones') => {
    if (cleared?.[key] || (Array.isArray(own[key]) && own[key].length)) return
    if (Array.isArray(plain[key]) && plain[key].length) resolved[key] = plain[key]
  }
  if (inherited.has('ftp')) zones('powerZones')
  if (inherited.has('thresholdPace')) zones('paceZones')
  if (
    (inherited.has('lthr') || inherited.has('maxHr')) &&
    (resolved.lthr || null) === (plain.lthr || null) &&
    (resolved.maxHr || null) === (plain.maxHr || null)
  )
    zones('hrZones')

  // Keep the stored rows out of serialized settings and snapshots.
  return Object.defineProperty(resolved, origins, { value: { own, inherited } })
}

/** The best matching profile, with missing thresholds from its plain sport. */
export function findSportProfile<T extends SportProfile>(
  settings: T[],
  activityType?: string | null
): T | null {
  const matches = activityType ? sportProfileMatches(settings, activityType) : []
  const family = sportFamily(activityType)
  // Cycling uses the first qualifying row as a whole, including its indoor FTP and zones.
  if (family === 'Ride' || (!family && /^(indoor riding|spin(ning)?)$/i.test(activityType ?? ''))) {
    return (
      matches.find((profile) => profile.ftp != null || profile.lthr != null) ??
      matches[0] ??
      settings.find((profile) => profile.isDefault) ??
      null
    )
  }
  const usesPace =
    family === 'Run' ||
    family === 'Swim' ||
    family === 'Rowing' ||
    family === 'Walk' ||
    family === 'Hike'
  const usesPower =
    family !== 'Strength' && family !== 'Walk' && family !== 'Hike' && family !== 'Swim'
  const score = (profile: T) =>
    Number((profile.lthr ?? 0) > 0) +
    Number(usesPower && (profile.ftp ?? 0) > 0) +
    Number(usesPace && (profile.thresholdPace ?? 0) > 0)
  const created = (profile: T) => new Date(profile.createdAt ?? 0).getTime()
  const rank = (a: T, b: T) =>
    score(b) - score(a) || created(a) - created(b) || (a.id ?? '').localeCompare(b.id ?? '')
  const match = matches.sort(rank)[0]
  if (match && family && family !== activityType && !match.types?.includes(family)) {
    const plain = settings
      .filter((profile) => !profile.isDefault && profile.types?.includes(family))
      .sort(rank)[0]
    if (plain) {
      const configured = Object.entries(match).some(
        ([key, value]) =>
          ![
            'id',
            'types',
            'isDefault',
            'createdAt',
            'updatedAt',
            'userId',
            'source',
            'externalId'
          ].includes(key) && (Array.isArray(value) ? value.length > 0 : Boolean(value))
      )
      if (!configured && score(plain)) return plain
      return withFamilyThresholds(match, plain, usesPower, usesPace)
    }
  }
  return match ?? settings.filter((profile) => profile.isDefault).sort(rank)[0] ?? null
}

/** What a sport of the selector covers besides itself; `Row` is how Strava's rowing used to be stored. */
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
  Run: ['Run', 'TrailRun', 'VirtualRun'],
  Swim: ['Swim', 'OpenWaterSwim'],
  Rowing: ['Rowing', 'Row'],
  Walk: ['Walk'],
  Hike: ['Hike'],
  WeightTraining: ['WeightTraining'],
  Wheelchair: ['Wheelchair'],
  Handcycle: ['Handcycle']
}

/** The stored types that a choice of the sport selector stands for. */
export function selectedSportTypes(sport: string): string[] {
  return sport in SPORT_TYPE_GROUPS
    ? SPORT_TYPE_GROUPS[sport as keyof typeof SPORT_TYPE_GROUPS]
    : [sport]
}

export function expandSportTypes(types: string[]): string[] {
  return [...new Set(types.flatMap(selectedSportTypes))]
}

/** Recorded types for the sport selector, each after the plain sport that includes it. */
export function selectableSports(types: string[]): string[] {
  const plainSports = Object.keys(SPORT_TYPE_GROUPS).map(
    (sport) => [sport, new Set(performanceSportTypes(sport))] as const
  )
  return [
    ...new Set(
      types.flatMap((type) => {
        const plain = plainSports.find(([, stored]) => stored.has(type))?.[0]
        return type === 'Row' ? ['Rowing'] : plain ? [plain, type] : [type]
      })
    )
  ]
}

/**
 * The stored types that the Performance page counts for a choice of its selector. A plain sport also
 * counts the spellings it was imported with, such as `Running` or `Treadmill`.
 */
export function performanceSportTypes(sport: string): string[] {
  return sport in SPORT_TYPE_GROUPS
    ? [...new Set(selectedSportTypes(sport).flatMap(storedActivityTypes))]
    : [sport]
}

/** The sport filter of the Performance page, so that one choice means the same in every chart. */
export function sportTypeFilter(
  sport?: string | null
): { type: string | { in: string[] } } | undefined {
  if (!sport || sport === 'all') return undefined
  const types = performanceSportTypes(sport)
  return { type: types.length > 1 ? { in: types } : sport }
}
