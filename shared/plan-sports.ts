import { adaptiveSport } from './adaptive-sports'
import { isWholeSession, raceSports } from './sport-family'
import { namedWorkoutSport } from './workout-support-matrix'

/** The sports that a training plan can be made of, by the names the generators use. */
export const PLAN_SPORTS = [
  'Ride',
  'Run',
  'Swim',
  'Gym',
  'Walk',
  'Hike',
  'Rowing',
  'NordicSki',
  'Yoga',
  'Pilates',
  'Elliptical',
  'Wheelchair',
  'Handcycle'
]

/** What is planned for an athlete who has chosen no sports. */
export const DEFAULT_PLAN_SPORTS = ['Ride', 'Run', 'Gym', 'Swim']

const BY_NAMED_SPORT: Record<string, string> = {
  ride: 'Ride',
  swim: 'Swim',
  strength: 'Gym',
  hike: 'Hike',
  row: 'Rowing',
  yoga: 'Yoga',
  pilates: 'Pilates',
  elliptical: 'Elliptical'
}

/** The plan sport of a stored or chosen type, or null when it is none of them. */
export function planSportOf(type?: string | null): string | null {
  const adaptive = adaptiveSport(type)
  if (adaptive) return adaptive === 'wheelchair' ? 'Wheelchair' : 'Handcycle'
  const sport = namedWorkoutSport(type)
  if (sport === 'run') return /walk/i.test(type!) && !/run|jog/i.test(type!) ? 'Walk' : 'Run'
  if (sport === 'ski') return /nordic|cross.?country|roller/i.test(type!) ? 'NordicSki' : null
  return BY_NAMED_SPORT[sport ?? ''] ?? null
}

/**
 * The sports chosen for a plan, or null when it names none. A sport that is not in the list keeps
 * its own name, so that no other sport takes its place.
 */
export function planSportsOf(activityTypes: unknown): string[] | null {
  if (!Array.isArray(activityTypes)) return null
  const chosen = activityTypes.flatMap((type) => {
    if (typeof type !== 'string') return []
    if (isWholeSession(type)) return raceSports(type) ?? ['Ride', 'Run', 'Swim']
    const sport = planSportOf(type) ?? (namedWorkoutSport(type) ? type : null)
    return sport ? [sport] : []
  })
  const sports = [
    ...PLAN_SPORTS.filter((sport) => chosen.includes(sport)),
    ...new Set(chosen.filter((sport) => !PLAN_SPORTS.includes(sport)))
  ]
  return sports.length > 0 ? sports : null
}

/** How a generator writes the sports that have no power or pace targets of their own. */
export function textSessionRule(sports: string[]): string {
  const others = sports.filter((sport) => !DEFAULT_PLAN_SPORTS.includes(sport))
  if (others.length === 0) return ''
  return `\n   - ${others.join(', ')}: write each session as text with its duration and effort by heart rate or RPE. No power or running pace targets.${others.includes('NordicSki') ? ' "NordicSki" means cross-country skiing.' : ''}`
}
