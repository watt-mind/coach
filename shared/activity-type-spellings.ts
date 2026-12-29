import { recordedActivityTypes } from './ski-types'

/** Spellings of a type that providers and older imports use, without case and separators. */
export const ACTIVITY_TYPE_ALIASES: Record<string, string> = {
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
  treadmill: 'Run',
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

export const activityTypeKey = (type: string) => type.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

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
