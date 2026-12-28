import { expandSportTypes } from '../../shared/sport-family'
import { adaptiveSport } from '../../shared/adaptive-sports'
import { recordedActivityTypes } from '../../shared/ski-types'

export const WORKOUT_ICONS: Record<string, string> = {
  Ride: 'i-material-symbols-directions-bike-rounded',
  VirtualRide: 'i-material-symbols-directions-bike-rounded',
  MountainBikeRide: 'i-material-symbols-directions-bike-rounded',
  GravelRide: 'i-material-symbols-directions-bike-rounded',
  Run: 'i-material-symbols-directions-run-rounded',
  VirtualRun: 'i-material-symbols-directions-run-rounded',
  TrailRun: 'i-material-symbols-directions-run-rounded',
  Swim: 'i-material-symbols-pool-rounded',
  Gym: 'i-material-symbols-fitness-center-rounded',
  WeightTraining: 'i-material-symbols-fitness-center-rounded',
  Note: 'i-material-symbols-sticky-note-2-rounded',
  Rest: 'i-material-symbols-bed-rounded',
  'Active Recovery': 'i-material-symbols-directions-walk-rounded',
  Walk: 'i-material-symbols-directions-walk-rounded',
  Hike: 'i-material-symbols-hiking-rounded',
  Yoga: 'i-material-symbols-self-improvement-rounded',
  Rowing: 'i-material-symbols-rowing-rounded',
  AlpineSki: 'i-material-symbols-downhill-skiing-rounded',
  NordicSki: 'i-material-symbols-nordic-walking-rounded',
  BackcountrySki: 'i-material-symbols-nordic-walking-rounded',
  RollerSki: 'i-material-symbols-nordic-walking-rounded',
  VirtualSki: 'i-material-symbols-nordic-walking-rounded',
  Snowboard: 'i-material-symbols-snowboarding-rounded',
  Elliptical: 'i-material-symbols-exercise-rounded',
  StairStepper: 'i-material-symbols-stairs-rounded',
  RockClimbing: 'i-material-symbols-landscape-rounded',
  StandUpPaddling: 'i-material-symbols-rowing-rounded',
  Kayaking: 'i-material-symbols-kayaking-rounded',
  Surfing: 'i-material-symbols-surfing-rounded',
  Crossfit: 'i-material-symbols-fitness-center-rounded',
  HIIT: 'i-material-symbols-sprint-rounded',
  Hyrox: 'i-material-symbols-fitness-center-rounded',
  BoxFitness: 'i-material-symbols-sports-mma-rounded',
  Kickboxing: 'i-material-symbols-sports-mma-rounded',
  MartialArts: 'i-material-symbols-sports-martial-arts-rounded',
  Golf: 'i-material-symbols-sports-golf-rounded',
  Tennis: 'i-material-symbols-sports-tennis-rounded',
  Squash: 'i-material-symbols-sports-tennis-rounded',
  Badminton: 'i-material-symbols-sports-tennis-rounded',
  TableTennis: 'i-material-symbols-sports-tennis-rounded',
  Soccer: 'i-material-symbols-sports-soccer-rounded',
  Football: 'i-material-symbols-sports-football-rounded',
  Basketball: 'i-material-symbols-sports-basketball-rounded',
  Baseball: 'i-material-symbols-sports-baseball-rounded',
  Volleyball: 'i-material-symbols-sports-volleyball-rounded',
  IceSkate: 'i-material-symbols-ice-skating-rounded',
  InlineSkate: 'i-material-symbols-roller-skating-rounded',
  Skateboarding: 'i-material-symbols-skateboarding-rounded',
  Sailing: 'i-material-symbols-sailing-rounded',
  Kitesurf: 'i-material-symbols-kitesurfing-rounded',
  Cricket: 'i-material-symbols-sports-cricket-rounded',
  Rugby: 'i-material-symbols-sports-rugby-rounded',
  Hockey: 'i-material-symbols-sports-hockey-rounded',
  Multisport: 'i-material-symbols-exercise-rounded',
  Commute: 'i-material-symbols-commute',
  Gardening: 'i-material-symbols-potted-plant-rounded',
  Sauna: 'i-material-symbols-sauna-rounded',
  IceBath: 'i-material-symbols-ac-unit-rounded',
  Massage: 'i-material-symbols-spa-rounded',
  Recovery: 'i-material-symbols-ecg-heart-rounded',
  Meditation: 'i-material-symbols-self-improvement-rounded',
  Pilates: 'i-material-symbols-sports-gymnastics-rounded',
  Wheelchair: 'i-material-symbols-accessible-forward-rounded',
  Handcycle: 'i-material-symbols-accessible-rounded'
}

const FALLBACK_ICON = 'i-material-symbols-exercise-rounded'

export type WorkoutTone = 'ride' | 'run' | 'water' | 'strength' | 'outdoor' | 'mind' | 'neutral'

const WORKOUT_TONES: Record<Exclude<WorkoutTone, 'neutral'>, string[]> = {
  ride: expandSportTypes(['Ride']),
  run: expandSportTypes(['Run', 'HIIT']),
  water: [
    'Swim',
    'Rowing',
    'StandUpPaddling',
    'Kayaking',
    'Surfing',
    'Sailing',
    'Kitesurf',
    'IceBath'
  ],
  strength: [
    'Gym',
    'WeightTraining',
    'Crossfit',
    'Hyrox',
    'BoxFitness',
    'Kickboxing',
    'MartialArts',
    'Elliptical',
    'StairStepper'
  ],
  outdoor: [
    'Walk',
    'Hike',
    'Active Recovery',
    'AlpineSki',
    'NordicSki',
    'BackcountrySki',
    'RollerSki',
    'VirtualSki',
    'Snowboard',
    'RockClimbing',
    'IceSkate',
    'InlineSkate',
    'Skateboarding',
    'Wheelchair',
    'Handcycle'
  ],
  mind: ['Yoga', 'Pilates', 'Meditation', 'Massage', 'Recovery', 'Sauna']
}

const TONE_BY_TYPE: Record<string, WorkoutTone> = Object.fromEntries(
  Object.entries(WORKOUT_TONES).flatMap(([tone, types]) =>
    types.map((type) => [type, tone as WorkoutTone])
  )
)

/** Words in a type we don't know by name, such as a plan's sport or a provider's own label. */
const TYPE_KEYWORDS: [RegExp, string][] = [
  [/note|holiday/, 'Note'],
  // No cycling, whatever the rest of the name says
  [/motor|horse|water ?ski/, ''],
  [/swim/, 'Swim'],
  [/trail/, 'TrailRun'],
  [/run|marathon/, 'Run'],
  [/ride|bike|biking|cycl/, 'Ride'],
  [/gym|strength|weight/, 'WeightTraining'],
  [/yoga|flex|mobility/, 'Yoga'],
  [/hik/, 'Hike'],
  [/walk/, 'Walk'],
  [/kayak|canoe/, 'Kayaking'],
  [/paddl/, 'StandUpPaddling'],
  [/\brow/, 'Rowing'],
  [/snowboard/, 'Snowboard'],
  [/ski\b|skiing|crosscountry/, 'NordicSki'],
  [/climb|boulder/, 'RockClimbing'],
  [/recovery/, 'Recovery'],
  [/\brest\b|\boff\b/, 'Rest']
]

function knownWorkoutType(type?: string | null): string {
  const canonical = getCanonicalActivityType(type || '')
  if (WORKOUT_ICONS[canonical]) return canonical
  const adaptive = adaptiveSport(canonical)
  if (adaptive) return adaptive === 'wheelchair' ? 'Wheelchair' : 'Handcycle'
  const words = canonical
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/_/g, ' ')
  return TYPE_KEYWORDS.find(([pattern]) => pattern.test(words))?.[1] ?? ''
}

export function getWorkoutIcon(type?: string | null): string {
  return WORKOUT_ICONS[knownWorkoutType(type)] || FALLBACK_ICON
}

export function getWorkoutTone(type?: string | null): WorkoutTone {
  return TONE_BY_TYPE[knownWorkoutType(type)] || 'neutral'
}

/** A small second icon that tells an indoor or trail version from the plain sport. */
export function getWorkoutBadgeIcon(type?: string | null): string | undefined {
  const known = knownWorkoutType(type)
  if (known === 'VirtualRide' || known === 'VirtualRun') return 'i-ph-monitor-fill'
  if (known === 'TrailRun' || known === 'MountainBikeRide') return 'i-ph-mountains-fill'
  return undefined
}

/** Spellings of a type that providers and older imports use, without case and separators. */
const ACTIVITY_TYPE_ALIASES: Record<string, string> = {
  cycling: 'Ride',
  biking: 'Ride',
  roadbiking: 'Ride',
  roadcycling: 'Ride',
  bike: 'Ride',
  indoorcycling: 'VirtualRide',
  indoorride: 'VirtualRide',
  mountainbike: 'MountainBikeRide',
  mountainbiking: 'MountainBikeRide',
  mtb: 'MountainBikeRide',
  gravelcycling: 'GravelRide',
  gravelbiking: 'GravelRide',
  ebike: 'EBikeRide',
  ebiking: 'EBikeRide',
  ebikeride: 'EBikeRide',
  electricbike: 'EBikeRide',
  electricbikeride: 'EBikeRide',
  emountainbike: 'EMountainBikeRide',
  emountainbikeride: 'EMountainBikeRide',
  running: 'Run',
  treadmillrunning: 'Run',
  trailrunning: 'TrailRun',
  walking: 'Walk',
  indoorwalking: 'Walk',
  casualwalking: 'Walk',
  speedwalking: 'Walk',
  nordicwalking: 'Walk',
  hiking: 'Hike',
  swimming: 'Swim',
  lapswimming: 'Swim',
  openwaterswimming: 'Swim',
  gym: 'WeightTraining',
  strength: 'WeightTraining',
  strengthtraining: 'WeightTraining',
  weights: 'WeightTraining',
  row: 'Rowing',
  indoorrowing: 'Rowing',
  americanfootball: 'Football',
  handcycling: 'Handcycle',
  handbike: 'Handcycle',
  wheelchairpushing: 'Wheelchair',
  wheelchairpushrun: 'Wheelchair',
  wheelchairpushwalk: 'Wheelchair',
  wheelchairrun: 'Wheelchair',
  wheelchairwalk: 'Wheelchair'
}

const activityTypeKey = (type: string) => type.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const KNOWN_ACTIVITY_TYPES: Record<string, string> = Object.fromEntries(
  Object.keys(WORKOUT_ICONS).map((type) => [activityTypeKey(type), type])
)

/** The types to look for among stored workouts of a sport, such as `Running` of a FIT file for `Run`. */
export function storedActivityTypes(type: string): string[] {
  const names = recordedActivityTypes(type)
  const aliases = Object.keys(ACTIVITY_TYPE_ALIASES)
    .filter((alias) => names.includes(ACTIVITY_TYPE_ALIASES[alias]!))
    // Stored with a capital first letter
    .map((alias) => alias.charAt(0).toUpperCase() + alias.slice(1))
  // The FIT sport `e_biking` keeps its separator
  if (names.includes('EBikeRide')) aliases.push('E_biking')
  return [...new Set([...names, ...aliases])]
}

/** All that count for the given sports, a plain `Ride` or `Run` with its variants, in every stored spelling. */
export function storedSportTypes(types: string[]): string[] {
  return [...new Set(expandSportTypes(types).flatMap(storedActivityTypes))]
}

/** The stored types that a type chosen for a report covers: other runs have no choice of their own. */
export function reportActivityTypes(type: string): string[] {
  const types = type === 'Run' ? ['Run', 'TrailRun', 'VirtualRun'] : [type]
  return types.flatMap(storedActivityTypes)
}

/** One name for each activity type, whatever spelling it was imported with. */
export function getCanonicalActivityType(type: string): string {
  const key = activityTypeKey(type)
  return ACTIVITY_TYPE_ALIASES[key] || KNOWN_ACTIVITY_TYPES[key] || type
}
