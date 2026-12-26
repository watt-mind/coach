/**
 * What a person can have. The limits only catch slips such as a missing decimal point (610 kg for
 * 61.0), in the units that are stored: kilograms, centimetres, hours, mmHg, bpm.
 */
export const BODY_RANGES = {
  weight: { min: 20, max: 350 },
  height: { min: 90, max: 250 },
  bodyFat: { min: 0, max: 80 },
  sleepHours: { min: 0, max: 24 },
  sleepSecs: { min: 0, max: 24 * 3600 },
  sleepScore: { min: 0, max: 100 },
  readiness: { min: 0, max: 100 },
  recoveryScore: { min: 0, max: 100 },
  restingHr: { min: 20, max: 200 },
  avgSleepingHr: { min: 20, max: 200 },
  spO2: { min: 50, max: 100 },
  systolic: { min: 50, max: 280 },
  diastolic: { min: 20, max: 200 }
} as const

export type RangedField = keyof typeof BODY_RANGES

/** The body measurements that have a limit, by their metric key. */
export const MEASUREMENT_RANGE_FIELDS: Record<string, 'weight' | 'height' | 'bodyFat'> = {
  weight: 'weight',
  height: 'height',
  body_fat_pct: 'bodyFat'
}

const GIRTH = { min: 5, max: 300 }

/** The other measurements with a limit, in centimetres or kilograms. */
const MEASUREMENT_RANGES: Record<string, { min: number; max: number }> = {
  ...Object.fromEntries(
    ['neck', 'shoulders', 'waist', 'abdomen', 'hips', 'glutes', 'chest', 'underbust', 'inseam']
      .concat(
        ['arm', 'forearm', 'wrist', 'thigh', 'calf', 'ankle'].flatMap((part) => [
          `left_${part}`,
          `right_${part}`
        ])
      )
      .map((metricKey) => [metricKey, GIRTH])
  ),
  muscle_mass_kg: { min: 5, max: 200 },
  bone_mass_kg: { min: 0.5, max: 20 }
}

/** For what `MEASUREMENT_RANGE_FIELDS` does not cover. An athlete's own measurement can be anything from zero up. */
export function isImpossibleMeasurement(metricKey: string, value: number): boolean {
  const { min, max } = MEASUREMENT_RANGES[metricKey] ?? { min: 0, max: Infinity }
  return !(value >= min && value <= max)
}

/** Both as YYYY-MM-DD: a day in the past, and nobody is older than 120. */
export function isPossibleBirthDate(birthDate: string, today: string): boolean {
  const oldest = `${Number(today.slice(0, 4)) - 120}${today.slice(4)}`
  return /^\d{4}-\d{2}-\d{2}$/.test(birthDate) && birthDate < today && birthDate > oldest
}

export function isOutOfRange(field: RangedField, value: unknown): boolean {
  if (typeof value !== 'number') return false
  const { min, max } = BODY_RANGES[field]
  return !(value >= min && value <= max)
}

/** The systolic value is always the higher one. */
export function isBloodPressureSwapped(systolic: unknown, diastolic: unknown): boolean {
  return typeof systolic === 'number' && typeof diastolic === 'number' && systolic <= diastolic
}

/**
 * The fields of an entry that cannot be right. Values equal to the stored ones are left alone, so
 * that an old odd value does not stop the athlete from saving the rest.
 */
export function impossibleFields(
  entry: Record<string, unknown>,
  stored?: Record<string, unknown> | null
): RangedField[] {
  const isChanged = (field: RangedField) => entry[field] != null && entry[field] !== stored?.[field]

  const fields = (Object.keys(BODY_RANGES) as RangedField[]).filter(
    (field) => isChanged(field) && isOutOfRange(field, entry[field])
  )

  const pressure = (['systolic', 'diastolic'] as const).filter(isChanged)
  const valueOf = (field: RangedField) => (entry[field] === undefined ? stored : entry)?.[field]
  if (isBloodPressureSwapped(valueOf('systolic'), valueOf('diastolic'))) {
    fields.push(...pressure.filter((field) => !fields.includes(field)))
  }
  return fields
}
