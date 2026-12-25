// The zone model of the sport settings page. The server uses it to recognise zones calculated there.

const POWER_PCT = [0.55, 0.75, 0.9, 1.05, 1.2, 1.5, 9.99]
const POWER_NAMES = [
  'Z1 Active Recovery',
  'Z2 Endurance',
  'Z3 Tempo',
  'Z4 Threshold',
  'Z5 VO2 Max',
  'Z6 Anaerobic',
  'Z7 Neuromuscular'
]
const SS_PCT = [0.84, 0.97]

const HR_PCT = [0.8, 0.89, 0.93, 0.99, 1.02, 1.05, 1.1]
const HR_NAMES = [
  'Z1 Recovery',
  'Z2 Aerobic',
  'Z3 Tempo',
  'Z4 SubThreshold',
  'Z5 SuperThreshold',
  'Z6 Aerobic Capacity',
  'Z7 Anaerobic'
]

const PACE_PCT = [0.78, 0.88, 0.95, 1.02, 1.08, 1.15]
const PACE_NAMES = ['Z1 Easy', 'Z2 Endurance', 'Z3 Tempo', 'Z4 Threshold', 'Z5 VO2', 'Z6 Fast']

export function buildPowerZonesFromFtp(ftp: number) {
  const zones = POWER_PCT.map((pct, i) => {
    const prevPct = i === 0 ? 0 : (POWER_PCT[i - 1] ?? 0)
    return {
      name: POWER_NAMES[i]!,
      min: Math.round(ftp * prevPct) + (i === 0 ? 0 : 1),
      max: pct > 5 ? 2000 : Math.round(ftp * pct)
    }
  })

  if (SS_PCT.length >= 2) {
    zones.push({
      name: 'SS Sweet Spot',
      min: Math.round(ftp * (SS_PCT[0] ?? 0)),
      max: Math.round(ftp * (SS_PCT[1] ?? 0))
    })
  }

  return zones
}

export function buildHrZonesFromThreshold(lthr?: number | null, maxHrInput?: number | null) {
  const threshold = lthr || (maxHrInput ? Math.round(maxHrInput * 0.85) : null)
  if (!threshold) return []
  const maxHr = maxHrInput || Math.round(threshold * 1.1)

  return HR_PCT.map((pct, i) => {
    const prevPct = i === 0 ? 0 : (HR_PCT[i - 1] ?? 0)
    return {
      name: HR_NAMES[i]!,
      min: Math.round(threshold * prevPct) + (i === 0 ? 0 : 1),
      max: i === HR_PCT.length - 1 ? maxHr : Math.round(threshold * pct)
    }
  })
}

/** Threshold and zone bounds in meters per second. */
export function buildPaceZonesFromThreshold(thresholdPace: number) {
  return PACE_PCT.map((pct, i) => ({
    name: PACE_NAMES[i]!,
    min: Number((thresholdPace * (i === 0 ? 0.6 : PACE_PCT[i - 1]!)).toFixed(2)),
    max: Number((thresholdPace * pct).toFixed(2))
  }))
}
