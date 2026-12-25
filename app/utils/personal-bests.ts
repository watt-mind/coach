import { parseSportRecordType } from '#shared/personal-best-types'

type Translate = (key: string, params?: Record<string, any>) => string

const RACES: Record<string, string> = {
  RUN_HM: 'trophy_half_marathon',
  RUN_MARATHON: 'trophy_marathon'
}

const TIME_UNITS: Record<string, { text: string; seconds: number }> = {
  S: { text: 's', seconds: 1 },
  M: { text: 'min', seconds: 60 },
  H: { text: 'h', seconds: 3600 }
}

/**
 * The name of a stored personal best type: `POWER_20M` is "Peak 20 min", `RUN_5K` is "5 km".
 * Power and climbs have the same name in every sport, so show the sport next to them.
 * `t` reads from the `profile` texts.
 */
export function personalBestLabel(t: Translate, type: string) {
  const baseType = parseSportRecordType(type)?.baseType ?? type
  if (baseType === 'ELEVATION_GAIN') return t('trophy_max_climb')
  if (RACES[type]) return t(RACES[type])

  const power = /^POWER_(\d+)([SMH])$/.exec(baseType)
  if (power) {
    return t('trophy_peak_power', { duration: `${power[1]} ${TIME_UNITS[power[2]!]!.text}` })
  }

  const run = /^RUN_(\d+)(MI|K|M)$/.exec(type)
  if (run) return `${run[1]} ${{ MI: 'mi', K: 'km', M: 'm' }[run[2]!]}`

  return type.replace(/_/g, ' ')
}

/** Short to long efforts, then races by distance, then everything else. */
export function personalBestOrder(type: string) {
  const power = /^POWER_(\d+)([SMH])$/.exec(parseSportRecordType(type)?.baseType ?? type)
  if (power) return Number(power[1]) * TIME_UNITS[power[2]!]!.seconds
  const races = ['RUN_400M', 'RUN_1K', 'RUN_1MI', 'RUN_5K', 'RUN_10K', 'RUN_HM', 'RUN_MARATHON']
  const race = races.indexOf(type)
  return race === -1 ? 1_000_000 : 100_000 + race
}

/** Times as `4:05` or `1:32:07`. */
export function personalBestTime(seconds: number) {
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  const rest = String(total % 60).padStart(2, '0')
  if (minutes < 60) return `${minutes}:${rest}`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${rest}`
}
