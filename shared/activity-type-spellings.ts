import { recordedActivityTypes } from './ski-types'

/** Names of a type that providers and older imports use, word by word. */
const ALIAS_NAMES: Record<string, string> = {
  cycling: 'Ride',
  biking: 'Ride',
  'road biking': 'Ride',
  'road cycling': 'Ride',
  bike: 'Ride',
  'indoor cycling': 'VirtualRide',
  'indoor ride': 'VirtualRide',
  'mountain bike': 'MountainBikeRide',
  'mountain biking': 'MountainBikeRide',
  mtb: 'MountainBikeRide',
  'gravel cycling': 'GravelRide',
  'gravel biking': 'GravelRide',
  'e bike': 'EBikeRide',
  'e biking': 'EBikeRide',
  'e bike ride': 'EBikeRide',
  'electric bike': 'EBikeRide',
  'electric bike ride': 'EBikeRide',
  'e mountain bike': 'EMountainBikeRide',
  'e mountain bike ride': 'EMountainBikeRide',
  running: 'Run',
  treadmill: 'Run',
  'treadmill running': 'Run',
  'trail running': 'TrailRun',
  walking: 'Walk',
  'indoor walking': 'Walk',
  'casual walking': 'Walk',
  'speed walking': 'Walk',
  'nordic walking': 'Walk',
  hiking: 'Hike',
  swimming: 'Swim',
  'lap swimming': 'Swim',
  'open water swimming': 'Swim',
  gym: 'WeightTraining',
  strength: 'WeightTraining',
  'strength training': 'WeightTraining',
  weights: 'WeightTraining',
  row: 'Rowing',
  'indoor rowing': 'Rowing',
  'virtual row': 'Rowing',
  'american football': 'Football',
  'hand cycling': 'Handcycle',
  'hand bike': 'Handcycle',
  'wheelchair pushing': 'Wheelchair',
  'wheelchair push run': 'Wheelchair',
  'wheelchair push walk': 'Wheelchair',
  'wheelchair run': 'Wheelchair',
  'wheelchair walk': 'Wheelchair'
}

/** What is left of a type's name without case and separators: the same for every spelling of it. */
export const activityTypeKey = (type: string) => type.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** The types that `ALIAS_NAMES` stand for, by `activityTypeKey`. */
export const ACTIVITY_TYPE_ALIASES: Record<string, string> = Object.fromEntries(
  Object.entries(ALIAS_NAMES).map(([name, type]) => [activityTypeKey(name), type])
)

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** `mountain biking` as `MountainBiking`, `mountain_biking`, `Mountain Biking`, `Mountainbiking`... */
function spellingsOf(name: string): string[] {
  const words = name
    .replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, '$1$3 $2$4')
    .toLowerCase()
    .split(' ')
  return ['', ' ', '_', '-'].flatMap((separator) => {
    const joined = words.join(separator)
    return [
      joined,
      capitalized(joined),
      words.map(capitalized).join(separator),
      joined.toUpperCase()
    ]
  })
}

/**
 * The types to look for among stored workouts of a sport, such as `Running` of a FIT file for `Run`.
 * Workouts keep the type as it was sent. Listing its spellings compares without case and separators
 * in Prisma filters, in SQL and in code alike, and leaves the plain column to the database.
 */
export function storedActivityTypes(type: string): string[] {
  const names = recordedActivityTypes(type)
  const aliases = Object.keys(ALIAS_NAMES).filter((alias) => names.includes(ALIAS_NAMES[alias]!))
  return [...new Set([...names, ...[...names, ...aliases].flatMap(spellingsOf)])]
}
