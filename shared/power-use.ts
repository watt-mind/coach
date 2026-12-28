import { adaptiveSport } from './adaptive-sports'

type PowerSummary = {
  averageWatts?: number | null
  maxWatts?: number | null
  normalizedPower?: number | null
}

/** The workout was recorded with a power meter. */
export function hasPowerSummary(workout: PowerSummary | null | undefined): boolean {
  return [workout?.averageWatts, workout?.maxWatts, workout?.normalizedPower].some(
    (watts) => Number(watts) > 0
  )
}

/** A power stream with readings; some devices write a row of zeros without a meter. */
export function hasPowerStream(watts: unknown): boolean {
  return Array.isArray(watts) && watts.some((value) => Number(value) > 0)
}

const isCycling = (type: string) =>
  /ride|bik|cycl/i.test(type) && !/motor/i.test(type) && !adaptiveSport(type)

/**
 * Whether FTP, W/kg and power curves mean anything to an athlete: they have power data, an FTP or
 * a sport profile for cycling. A runner without a power meter has none of these.
 */
export function usesPower({
  hasPowerData,
  ftp,
  profiles = []
}: {
  hasPowerData: boolean
  ftp?: number | null
  profiles?: { ftp?: number | null; types?: string[] | null }[]
}): boolean {
  return (
    hasPowerData ||
    Number(ftp) > 0 ||
    profiles.some((profile) => Number(profile.ftp) > 0 || profile.types?.some(isCycling))
  )
}
