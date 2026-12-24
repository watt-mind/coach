export const WORKOUT_ICONS: Record<string, string> = {
  Ride: 'i-material-symbols-directions-bike-rounded',
  VirtualRide: 'i-material-symbols-directions-bike-rounded',
  Run: 'i-material-symbols-directions-run-rounded',
  Swim: 'i-material-symbols-pool-rounded',
  Gym: 'i-material-symbols-fitness-center-rounded',
  WeightTraining: 'i-material-symbols-fitness-center-rounded',
  Rest: 'i-material-symbols-bed-rounded',
  'Active Recovery': 'i-material-symbols-directions-walk-rounded',
  Walk: 'i-material-symbols-directions-walk-rounded',
  Hike: 'i-material-symbols-hiking-rounded',
  Yoga: 'i-material-symbols-self-improvement-rounded'
}

export function getWorkoutIcon(type: string): string {
  return WORKOUT_ICONS[type] || 'i-material-symbols-exercise-rounded'
}
