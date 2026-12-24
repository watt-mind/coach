/** `Ski` is what older imports stored for every kind of skiing and for snowboarding. */
const SKI_TYPES = [
  'NordicSki',
  'AlpineSki',
  'BackcountrySki',
  'RollerSki',
  'VirtualSki',
  'Snowboard'
]

/** The sport profile types that an activity of `activityType` matches. */
export function sportProfileTypes(activityType: string): string[] {
  return activityType === 'Ski' ? ['Ski', ...SKI_TYPES] : [activityType]
}

/** The types under which an activity of `type` may have been recorded. */
export function recordedActivityTypes(type: string): string[] {
  return SKI_TYPES.includes(type) ? [type, 'Ski'] : sportProfileTypes(type)
}
