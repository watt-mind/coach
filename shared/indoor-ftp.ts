import { namedWorkoutSport } from './workout-support-matrix'

export function isIndoorRide(type: string | null | undefined): boolean {
  return namedWorkoutSport(type) === 'ride' && /virtual|indoor/i.test(type ?? '')
}

/** The indoor FTP of a profile, for a ride on a trainer. Null where the usual one applies. */
export function indoorFtpFor(
  type: string | null | undefined,
  settings: { indoorFtp?: number | null } | null | undefined
): number | null {
  return (isIndoorRide(type) && settings?.indoorFtp) || null
}

/** The sport settings to plan a workout of this type with: indoors, FTP and watt zones differ. */
export function withIndoorFtp<T extends Record<string, any> | null | undefined>(
  settings: T,
  type: string | null | undefined,
  generalFtp?: number | null
): T {
  const indoorFtp = indoorFtpFor(type, settings)
  if (!settings || !indoorFtp) return settings
  const ftp = settings.ftp || generalFtp
  const scale = (watts: unknown) =>
    typeof watts === 'number' && ftp ? Math.round((watts * indoorFtp) / ftp) : watts
  return {
    ...settings,
    ftp: indoorFtp,
    powerZones: Array.isArray(settings.powerZones)
      ? settings.powerZones.map((zone: any) => ({
          ...zone,
          min: scale(zone.min),
          max: scale(zone.max)
        }))
      : settings.powerZones
  }
}

/** Watt zones captured with some FTP, for a workout of this type that is planned with today's one. */
export function indoorPowerRanges<T extends { min: number; max: number }>(
  power: { thresholdWatts?: number; ranges?: T[] } | null | undefined,
  type: string | null | undefined,
  indoorFtp: number | null | undefined
): T[] {
  const powerZones = power?.ranges ?? []
  return withIndoorFtp({ ftp: power?.thresholdWatts, indoorFtp, powerZones }, type).powerZones
}
