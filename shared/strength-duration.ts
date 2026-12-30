export const toPositiveInt = (value: unknown): number | undefined => {
  if (value === null || value === undefined) return undefined
  const raw =
    typeof value === 'string'
      ? value.trim().length > 0
        ? Number(value.trim())
        : NaN
      : Number(value)
  if (!Number.isFinite(raw)) return undefined
  const int = Math.trunc(raw)
  return int > 0 ? int : undefined
}

// Conservative default: a loaded carry / sled / farmer walk tends to be slow.
// This is only used to avoid treating distance as "reps" (which explodes duration).
const ASSUMED_DISTANCE_SPEED_MPS = 1.5

const parseMmSsToSeconds = (text: string): number | null => {
  const parts = text
    .trim()
    .split(':')
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length < 2 || parts.length > 3) return null
  const nums = parts.map((p) => Number(p))
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null
  if (parts.length === 2) {
    const mm = nums[0] ?? 0
    const ss = nums[1] ?? 0
    return Math.round(mm * 60 + ss)
  }
  const hh = nums[0] ?? 0
  const mm = nums[1] ?? 0
  const ss = nums[2] ?? 0
  return Math.round(hh * 3600 + mm * 60 + ss)
}

const COMPOUND_TIME = /^(?:(\d+)\s*h\s*)?(\d+)\s*m(?:in(?:ute)?s?)?\s*(\d+)\s*s(?:ec(?:ond)?s?)?\b/

/** A single duration that can be stored in seconds, leaving ranges and descriptions alone. */
export function strengthDurationSeconds(value: string, allowDescription = false) {
  const text = value.trim().toLowerCase().replace(',', '.')
  if (allowDescription || /^(?:\d+:)?\d+:[0-5]?\d$/.test(text)) {
    const clock = parseMmSsToSeconds(text)
    if (clock !== null) return clock
  }
  const compound = COMPOUND_TIME.exec(text)
  if (compound && (allowDescription || compound[0] === text)) {
    return Number(compound[1] || 0) * 3600 + Number(compound[2]) * 60 + Number(compound[3])
  }
  const match = /^(\d+(?:\.\d+)?)\s*(m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)$/.exec(text)
  return match ? Number(match[1]) * (match[2]!.startsWith('m') ? 60 : 1) : null
}

const parseSeconds = (raw: any, fallbackSeconds: number) => {
  const restText = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(',', '.')
  if (!restText) return fallbackSeconds
  const secondsOnly = strengthDurationSeconds(restText, true)
  if (secondsOnly !== null) return secondsOnly
  // The unit follows the number: "30 s max" is no time in minutes.
  if (/^[\d.]+(\s*[-–]\s*[\d.]+)?\s*m(?!s)/.test(restText)) {
    return (parseFloat(restText) || 0) * 60
  }
  const seconds = parseFloat(restText)
  return Number.isFinite(seconds) ? seconds : fallbackSeconds
}

/** Seconds that the sets of a strength exercise take, in the editor and when saving. */
export function estimateStrengthExerciseDurationSec(exercise: any) {
  const distanceToMeters = (value: any, prescriptionMode: any): number | null => {
    // A comma can be the decimal sign, as in the export.
    const text = String(value || '').replace(/,/g, '.')
    const match = text.match(
      /(\d+(?:\.\d+)?)(?:\s*(km|miles?|mi|met(?:er|re)s?|m|ft|feet|foot|yds?|yards?)(?![a-z]))?/i
    )
    const n = match ? Number(match[1]) : NaN
    if (!Number.isFinite(n) || n <= 0) return null
    // A unit written with the value counts, as in the export.
    const unit = match![2]?.toLowerCase()
    const mode = !unit
      ? String(prescriptionMode || '').trim()
      : unit === 'km'
        ? 'distance_km'
        : unit.startsWith('mi')
          ? 'distance_miles'
          : unit.startsWith('m')
            ? 'distance_meters'
            : unit.startsWith('f')
              ? 'distance_ft'
              : 'distance_yd'
    if (mode === 'distance_meters') return n
    if (mode === 'distance_km') return n * 1000
    if (mode === 'distance_ft') return n * 0.3048
    if (mode === 'distance_yd') return n * 0.9144
    if (mode === 'distance_miles') return n * 1609.34
    return null
  }

  if (Array.isArray(exercise?.setRows) && exercise.setRows.length > 0) {
    let total = 0
    const prescriptionMode = String(exercise?.prescriptionMode || '').trim()
    const isDurationMode = prescriptionMode === 'duration'
    const isDistanceMode = prescriptionMode.startsWith('distance_')
    for (const row of exercise.setRows) {
      if (isDurationMode) {
        total += parseSeconds(row?.value, 0)
      } else if (isDistanceMode) {
        const meters = distanceToMeters(row?.value, prescriptionMode)
        if (meters) {
          total += meters / ASSUMED_DISTANCE_SPEED_MPS
        }
      } else {
        let reps = 10
        const value = typeof row?.value === 'string' ? row.value : String(row?.value || '')
        const match = value.match(/\d+/)
        if (match) reps = Number(match[0])
        if (
          prescriptionMode === 'reps_per_side' ||
          value.toLowerCase().includes('/side') ||
          value.toLowerCase().includes('per side')
        ) {
          reps *= 2
        }

        const repDurationSec = 5
        total += reps * repDurationSec
      }

      const restDurationSec = parseSeconds(
        [row?.restOverride, exercise?.defaultRest].find((rest) => String(rest ?? '').trim()),
        isDurationMode ? 0 : 90
      )
      total += restDurationSec
    }

    return Math.round(total)
  }

  const sets = toPositiveInt(exercise?.sets) || 1
  const mode = String(exercise?.prescriptionType || exercise?.prescriptionMode || '').trim()
  const explicitDuration = parseSeconds(exercise?.duration, 0)
  if (mode === 'duration' || (!mode && explicitDuration > 0)) {
    const duration = mode ? parseSeconds(exercise?.value, 0) || explicitDuration : explicitDuration
    const rest = parseSeconds(exercise?.defaultRest ?? exercise?.rest, 0)
    if (duration > 0) return Math.round((duration + rest) * sets)
  }

  if (explicitDuration) return explicitDuration

  let reps = 10
  if (
    typeof exercise?.value === 'number' &&
    Number.isFinite(exercise.value) &&
    exercise.value > 0
  ) {
    reps = Number(exercise.value)
  } else if (typeof exercise?.value === 'string') {
    const match = exercise.value.match(/\d+/)
    if (match) reps = Number(match[0])
  } else if (
    typeof exercise?.reps === 'number' &&
    Number.isFinite(exercise.reps) &&
    exercise.reps > 0
  ) {
    reps = Number(exercise.reps)
  } else if (typeof exercise?.reps === 'string') {
    const match = exercise.reps.match(/\d+/)
    if (match) reps = Number(match[0])
  }

  const perSide =
    (exercise?.prescriptionType || exercise?.prescriptionMode) === 'reps_per_side' ||
    /\/side|per side/i.test(`${exercise?.value ?? ''} ${exercise?.reps ?? ''}`)

  const repDurationSec = 5
  const workDurationSec = sets * reps * (perSide ? 2 : 1) * repDurationSec

  const restDurationSec = parseSeconds(exercise?.rest, 90)

  const meters = distanceToMeters(
    exercise?.value || exercise?.reps,
    exercise?.prescriptionType || exercise?.prescriptionMode
  )
  if (meters) return Math.round(sets * (meters / ASSUMED_DISTANCE_SPEED_MPS + restDurationSec))

  return Math.round(workDurationSec + sets * restDurationSec)
}

/**
 * Seconds of a block: the time of its sets, or the duration it states where that is longer, such
 * as for a warm-up without exercises.
 */
export function estimateStrengthBlockDurationSec(block: any) {
  let setsSec = 0
  for (const step of block?.steps || []) {
    if (step?.setRows?.length) setsSec += estimateStrengthExerciseDurationSec(step)
  }
  return Math.max(toPositiveInt(block?.durationSec) || 0, setsSec)
}
