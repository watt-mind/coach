import { getGarminCredit } from '#shared/garmin'
import { enumLabel } from './enum-label'

/** Services are names, so they read the same in every language. */
const SOURCE_NAMES: Record<string, string> = {
  strava: 'Strava',
  intervals: 'Intervals.icu',
  garmin: 'Garmin',
  wahoo: 'Wahoo',
  polar: 'Polar',
  whoop: 'WHOOP',
  oura: 'Oura',
  withings: 'Withings',
  fitbit: 'Fitbit',
  hevy: 'Hevy',
  liftosaur: 'Liftosaur',
  rouvy: 'ROUVY',
  ultrahuman: 'Ultrahuman',
  yazio: 'Yazio',
  zwift: 'Zwift',
  apple_health: 'Apple Health',
  fit_file: 'FIT'
}

export const getSourceName = (source: string) => SOURCE_NAMES[source] ?? source

/**
 * Source label for lists and shared pages, which show no other credit. Garmin is named with the
 * device model, also when its data came through another service.
 */
export function getWorkoutCredit(
  workout: (Parameters<typeof getWorkoutSourceLabel>[0] & { deviceName?: string | null }) | null,
  translate?: (key: string) => string
) {
  const garmin = getGarminCredit(workout)
  if (workout?.source === 'garmin' && garmin) return garmin
  return [getWorkoutSourceLabel(workout, translate), garmin].filter(Boolean).join(' · ')
}

export function getWorkoutSourceLabel(
  workout:
    | {
        source?: string | null
        sourceName?: string | null
        oauthApp?: {
          sourceName?: string | null
          name?: string | null
        } | null
      }
    | null
    | undefined,
  translate?: (key: string) => string
) {
  if (!workout) return ''

  if (workout.sourceName) return workout.sourceName
  if (workout.source === 'fit_file' && workout.oauthApp?.sourceName)
    return workout.oauthApp.sourceName
  if (workout.source === 'fit_file' && workout.oauthApp?.name) return workout.oauthApp.name

  const source = workout.source || ''
  if (!source) return ''

  // A workout typed in by hand has no service to name, so this one is translated.
  if (source === 'manual') {
    const label = translate?.('source_manual')
    return label && label !== 'source_manual' ? label : 'Manual'
  }

  return SOURCE_NAMES[source] || enumLabel(source)
}
