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

/** Undefined for a value that isn't a known race type. */
export function sportForRaceType(raceType: string | null | undefined) {
  return Object.keys(RACE_TYPES_BY_SPORT).find((sport) =>
    RACE_TYPES_BY_SPORT[sport]!.includes(raceType ?? '')
  )
}
