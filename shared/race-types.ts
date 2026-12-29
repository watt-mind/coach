/** The sport (`Event.type`) each race type (`Event.subType`) belongs to. */
const RACE_TYPES_BY_SPORT: Record<string, string[]> = {
  Run: ['Running (5k)', 'Running (10k)', 'Half Marathon', 'Marathon', 'Ultra', 'Trail Run'],
  Ride: [
    'Road Race',
    'Criterium',
    'Time Trial',
    'Gran Fondo',
    'MTB (XC)',
    'MTB (Marathon)',
    'Gravel',
    'Cyclocross',
    'Social Ride',
    'Cyclotour'
  ],
  Swim: ['Pool Race', 'Open Water'],
  Triathlon: [
    'Triathlon (Sprint)',
    'Triathlon (Olympic)',
    'Triathlon (70.3)',
    'Triathlon (Full)',
    'Duathlon',
    'Aquathlon'
  ]
}

/** What the event form stores as sport and race type of an event that is none of these races. */
export const NO_RACE_TYPE = 'Other'

export const RACE_TYPES = Object.values(RACE_TYPES_BY_SPORT).flat()

/** Undefined for a value that isn't a known race type. */
export function sportForRaceType(raceType: string | null | undefined) {
  return Object.keys(RACE_TYPES_BY_SPORT).find((sport) =>
    RACE_TYPES_BY_SPORT[sport]!.includes(raceType ?? '')
  )
}

/**
 * The race types a goal is about. Its races tell, because the type once stored on the goal does not
 * follow them; without races that one counts.
 */
export function raceTypesOfGoal(goal: {
  eventType?: string | null
  events?: { subType?: string | null }[]
}): string[] {
  const types = goal.events?.length ? goal.events.map(({ subType }) => subType) : [goal.eventType]
  return types.filter((type): type is string => Boolean(type))
}
