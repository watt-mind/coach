export const GARMIN_HISTORY_NOT_SHARED_MESSAGE =
  'Historical data was not shared by Garmin. To import your history, allow Historical Data for this app in Garmin Connect, then disconnect and reconnect Garmin here.'

/** "Garmin [device model]", the credit Garmin's API brand guidelines ask for next to its data. */
export function formatGarminDevice(deviceName?: string | null): string {
  const name = deviceName?.trim()
  if (!name) return 'Garmin'
  return /garmin/i.test(name) ? name : `Garmin ${name}`
}

/** The Garmin credit of a workout, or null. Data that came through another service counts too. */
export function getGarminCredit(
  workout: { source?: string | null; deviceName?: string | null } | null | undefined
): string | null {
  if (!workout) return null
  if (workout.source !== 'garmin' && !/garmin/i.test(workout.deviceName || '')) return null
  return formatGarminDevice(workout.deviceName)
}
