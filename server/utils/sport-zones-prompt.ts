import { normalizeWorkoutSport } from '../../shared/workout-support-matrix'
import { formatPromptPace } from './ai-prompt-format'
import { usesGeneralFtp } from './workout-ftp'

/** Pace zones are stored in m/s, and the last one can end far above any athlete's speed. */
const OPEN_ENDED_MPS = 20

function paceFormatter(sport: string, distanceUnits?: string | null) {
  return (metresPerSecond: number) =>
    sport === 'swim'
      ? formatPromptPace(100 / metresPerSecond, 'Kilometers').replace('/km', '/100m')
      : formatPromptPace(1000 / metresPerSecond, distanceUnits)
}

/**
 * The zones and thresholds of a sport profile as prompt text. `ftp` is the threshold power that fits
 * the sport (see `findShownFtp`): without one no watts are listed.
 */
export function formatSportZones(
  profile: any,
  options: { type?: string | null; ftp?: number | null; distanceUnits?: string | null }
): string {
  const { type, ftp, distanceUnits } = options
  const sport = normalizeWorkoutSport(type)
  let text = ''

  if (Array.isArray(profile?.hrZones) && profile.hrZones.length > 0) {
    text += '*Heart Rate Zones:*\n'
    for (const z of profile.hrZones) text += `- ${z.name}: ${z.min}-${z.max} bpm\n`
  }

  if (ftp && Array.isArray(profile?.powerZones) && profile.powerZones.length > 0) {
    text += '*Power Zones:*\n'
    for (const z of profile.powerZones) text += `- ${z.name}: ${z.min}-${z.max} Watts\n`
  }

  const usesPace = sport === 'run' || sport === 'swim'
  const pace = paceFormatter(sport, distanceUnits)
  if (usesPace && Array.isArray(profile?.paceZones) && profile.paceZones.length > 0) {
    text += '*Pace Zones:*\n'
    for (const z of profile.paceZones) {
      const range = !(z.min > 0)
        ? `slower than ${pace(z.max)}`
        : z.max >= OPEN_ENDED_MPS
          ? `faster than ${pace(z.min)}`
          : `${pace(z.min)} to ${pace(z.max)}`
      text += `- ${z.name}: ${range}\n`
    }
  }

  if (profile?.lthr) text += `**Reference LTHR:** ${profile.lthr} bpm\n`
  if (usesPace && profile?.thresholdPace > 0) {
    text += `**Reference Threshold Pace:** ${pace(profile.thresholdPace)}\n`
  }
  if (ftp) {
    text += `**Reference FTP:** ${ftp} Watts\n`
  } else if (!usesGeneralFtp(type)) {
    text += `No threshold power for ${type}: do not prescribe watts.\n`
  }

  return text
}
