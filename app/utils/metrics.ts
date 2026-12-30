import { sportFamily } from '#shared/sport-family'
import { formatNumber } from './number-format'
import { splitPaceMeters, splitPaceText } from '#shared/swim-pace'
import { MPS_TO_KPH, MPS_TO_MPH } from '#shared/units'

export const KG_TO_LBS = 2.20462262185
export const LBS_TO_KG = 0.45359237
const KM_TO_MILE_PACE_FACTOR = 1.609344
const METERS_TO_FEET = 3.28084

/** Translation keys in the `workout` namespace. */
export interface MetricDefinition {
  labelKey: string
  descriptionKey: string
  coachingTipKey: string
}

function metricDefinition(id: string): MetricDefinition {
  return {
    labelKey: `metric_def_${id}_label`,
    descriptionKey: `metric_def_${id}_description`,
    coachingTipKey: `metric_def_${id}_tip`
  }
}

export const metricDefinitions: Record<string, MetricDefinition> = {
  'Training Load': metricDefinition('training_load'),
  'Avg HR': metricDefinition('avg_hr'),
  'Avg Power': metricDefinition('avg_power'),
  'Variability Index': metricDefinition('variability_index'),
  'Efficiency Factor': metricDefinition('efficiency_factor'),
  'Aerobic Decoupling': metricDefinition('aerobic_decoupling'),
  'Power/HR Ratio': metricDefinition('power_hr_ratio'),
  'Polarization Index': metricDefinition('polarization_index'),
  'Norm Power': metricDefinition('norm_power'),
  'TSS (Load)': metricDefinition('tss'),
  'Fitness (CTL)': metricDefinition('fitness_ctl'),
  'Fatigue (ATL)': metricDefinition('fatigue_atl'),
  'Form (TSB)': metricDefinition('form_tsb'),
  'Average Pace': metricDefinition('average_pace'),
  'Average Speed': metricDefinition('average_speed'),
  'Consistency Variance': metricDefinition('consistency_variance'),
  'Execution Strategy': metricDefinition('execution_strategy'),
  'Intensity Factor': metricDefinition('intensity_factor'),
  'Work > FTP': metricDefinition('work_above_ftp'),
  "W' Bal Depletion": metricDefinition('w_bal_depletion'),
  'Durability (Late Fade)': metricDefinition('durability'),
  'Force / Velocity Profile': metricDefinition('force_velocity'),
  'Coasting Efficiency': metricDefinition('coasting'),
  'Sustained Surges': metricDefinition('surges')
}

/**
 * Convert CM to feet and inches
 */
export function cmToFtIn(cm: number): { ft: number; in: number } {
  const totalInches = Math.round(cm / 2.54)
  return { ft: Math.floor(totalInches / 12), in: totalInches % 12 }
}

/**
 * Convert feet and inches to CM
 */
export function ftInToCm(ft: number, inches: number): number {
  const totalInches = ft * 12 + inches
  return Math.round(totalInches * 2.54)
}

/** A duration per kilometre, such as a pace difference, per the distance its sport is read in. */
export function convertPaceSeconds(
  secondsPerKm: number,
  distanceUnits: string | null | undefined,
  activityType?: string | null
): number {
  const meters = splitPaceMeters(activityType)
  if (meters) return (secondsPerKm * meters) / 1000
  return usesImperialDistance(distanceUnits) ? secondsPerKm * KM_TO_MILE_PACE_FACTOR : secondsPerKm
}

/**
 * Format height for display based on units
 */
export function formatHeight(heightCm: number | null | undefined, units: string): string {
  if (!heightCm) return 'N/A'

  if (units === 'ft/in') {
    const { ft, in: inches } = cmToFtIn(heightCm)
    return `${ft}'${inches}"`
  }

  return `${heightCm} cm`
}

/**
 * Convert meters to Kilometers or Miles
 */
export function getDistanceUnitLabel(units: string | null | undefined): string {
  return units === 'Miles' ? 'mi' : 'km'
}

export function convertDistance(meters: number, units: string | null | undefined): number {
  return units === 'Miles' ? meters / 1609.344 : meters / 1000
}

export function formatDistance(meters: number | null | undefined, units: string): string {
  if (meters === null || meters === undefined) return 'N/A'
  if (units === 'Miles') {
    const miles = meters / 1609.344
    return `${formatNumber(miles, 2)} mi`
  }
  const km = meters / 1000
  return `${formatNumber(km, 2)} km`
}

/**
 * Wellness skin temperature is the sensor reading (WHOOP, Ultrahuman) or the change from the
 * athlete's baseline (Oura, manual entry). The size tells them apart: skin is never below 15°C,
 * and a change never reaches it. A change converts without the 32 degree offset.
 */
export function isAbsoluteSkinTemperature(celsius: number | null | undefined) {
  return celsius != null && Math.abs(celsius) >= 15
}

export function formatSkinTemperature(celsius: number, units: string): string {
  if (isAbsoluteSkinTemperature(celsius)) return formatTemperature(celsius, units)
  const isFahrenheit = units === 'Fahrenheit'
  const change = isFahrenheit ? (celsius * 9) / 5 : celsius
  return `${change > 0 ? '+' : ''}${formatNumber(change, 1)}${isFahrenheit ? '°F' : '°C'}`
}

/**
 * Convert Celsius to Fahrenheit
 */
export function convertTemperature(celsius: number, units?: string | null) {
  return units === 'Fahrenheit' ? (celsius * 9) / 5 + 32 : celsius
}
export function formatTemperature(celsius: number | null | undefined, units: string): string {
  if (celsius === null || celsius === undefined) return 'N/A'
  if (units === 'Fahrenheit') {
    const fahrenheit = convertTemperature(celsius, units)
    return `${formatNumber(fahrenheit, 1)}°F`
  }
  return `${formatNumber(celsius, 1)}°C`
}

export function usesImperialDistance(units: string | null | undefined): boolean {
  return units === 'Miles'
}

/**
 * Elevation/climb/ascent units follow the athlete's distance-unit preference
 * (Kilometers -> meters, Miles -> feet), matching `getVelocityUnitLabel`.
 */
export function getElevationUnitLabel(units: string | null | undefined): string {
  return usesImperialDistance(units) ? 'ft' : 'm'
}

/**
 * Convert a raw elevation value (in meters) to the athlete's preferred unit,
 * without rounding. Useful for chart/stream data where rounding should happen
 * at render time rather than on the underlying values.
 */
export function convertElevation(meters: number, units: string | null | undefined): number {
  return usesImperialDistance(units) ? meters * METERS_TO_FEET : meters
}

/**
 * Format elevation/climb/ascent (given in meters) for display based on the
 * athlete's distance-unit preference. Mirrors the conversion math in
 * `server/utils/ai-prompt-format.ts`'s `formatPromptElevation`: elevation
 * units follow distance units (Kilometers -> meters, Miles -> feet), rounded
 * to the nearest whole unit.
 */
export function formatElevation(
  meters: number | null | undefined,
  units: string | null | undefined
): string {
  if (meters === null || meters === undefined) return 'N/A'
  return `${formatNumber(convertElevation(meters, units))} ${getElevationUnitLabel(units)}`
}

export function isRideWorkoutType(type: string | null | undefined): boolean {
  const normalized = String(type || '').toLowerCase()
  return ['ride', 'virtualride', 'ebike', 'bike', 'cycling', 'cycle', 'gravel', 'mtb', 'road'].some(
    (token) => normalized.includes(token)
  )
}

export function getVelocityUnitLabel(units: string | null | undefined): string {
  return usesImperialDistance(units) ? 'mph' : 'km/h'
}

export function convertVelocity(metersPerSecond: number, units: string | null | undefined): number {
  return metersPerSecond * (usesImperialDistance(units) ? MPS_TO_MPH : MPS_TO_KPH)
}

export function formatVelocity(
  metersPerSecond: number | null | undefined,
  units: string | null | undefined,
  decimals = 1
): string {
  if (
    metersPerSecond === null ||
    metersPerSecond === undefined ||
    !Number.isFinite(metersPerSecond)
  ) {
    return 'N/A'
  }

  const converted = convertVelocity(metersPerSecond, units)
  return `${formatNumber(converted, decimals)} ${getVelocityUnitLabel(units)}`
}

/**
 * Format a run/swim pace (given in seconds per kilometer) for display based on
 * the athlete's distance unit preference, converting to seconds-per-mile when
 * appropriate. Mirrors the conversion math in
 * `server/utils/ai-prompt-format.ts`'s `formatPromptPace`.
 *
 * @param secondsPerKm - Pace expressed in seconds per kilometer.
 * @param distanceUnits - 'Kilometers' | 'Miles' (defaults to Kilometers/'/km').
 * @param decimals - Optional fractional-second precision (default 0, i.e. "M:SS").
 */
export function formatPace(
  secondsPerKm: number | null | undefined,
  distanceUnits: string | null | undefined,
  decimals = 0
): string {
  if (
    secondsPerKm === null ||
    secondsPerKm === undefined ||
    !Number.isFinite(secondsPerKm) ||
    secondsPerKm <= 0
  ) {
    return 'N/A'
  }

  const imperial = usesImperialDistance(distanceUnits)
  const effectiveSeconds = imperial ? secondsPerKm * KM_TO_MILE_PACE_FACTOR : secondsPerKm
  const unitLabel = imperial ? '/mi' : '/km'

  const scale = 10 ** decimals
  const totalSeconds = Math.round(effectiveSeconds * scale) / scale
  const minutes = Math.floor(totalSeconds / 60)
  const remainingSeconds = totalSeconds - minutes * 60
  const secondsLabel =
    decimals > 0
      ? remainingSeconds.toFixed(decimals).padStart(3 + decimals, '0')
      : Math.round(remainingSeconds).toString().padStart(2, '0')

  return `${minutes}:${secondsLabel}${unitLabel}`
}

/** Whether the speed of a sport is read as pace. */
export function isPaceSport(activityType: string | null | undefined): boolean {
  const family = sportFamily(activityType)
  return (
    family === 'Run' ||
    family === 'Walk' ||
    family === 'Hike' ||
    family === 'Swim' ||
    family === 'Rowing'
  )
}

/** The pace of an activity as its sport is read: a swim per 100 m, rowing per 500 m. */
export function formatActivityPace(
  secondsPerKm: number | null | undefined,
  distanceUnits: string | null | undefined,
  activityType: string | null | undefined
): string {
  const meters = splitPaceMeters(activityType)
  if (meters) return splitPaceText(secondsPerKm, meters) ?? 'N/A'
  return formatPace(secondsPerKm, distanceUnits)
}

/** The unit that `formatActivityPace` writes. */
export function getPaceUnitLabel(
  distanceUnits: string | null | undefined,
  activityType?: string | null
): string {
  const meters = splitPaceMeters(activityType)
  return meters ? `/${meters}m` : `/${getDistanceUnitLabel(distanceUnits)}`
}
