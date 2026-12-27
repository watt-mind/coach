import {
  convertTemperature,
  convertElevation,
  LBS_TO_KG,
  isAbsoluteSkinTemperature,
  usesImperialDistance
} from '~/utils/metrics'

/**
 * Conversions between stored values (always metric) and what a miles user reads or types.
 * For kilometre users every function returns the value unchanged.
 */

const METERS_PER_MILE = 1609.344
const KM_PER_MILE = METERS_PER_MILE / 1000

type Units = string | null | undefined
type Value = number | null | undefined

function round(value: number, decimals: number) {
  return Number(value.toFixed(decimals))
}

/** A stored distance in kilometres, as shown in an input. */
export function distanceInputValue(km: Value, units: Units): number | undefined {
  if (km === null || km === undefined) return undefined
  return usesImperialDistance(units) ? round(km / KM_PER_MILE, 2) : km
}

/**
 * The kilometres to store for an input. `storedKm` is kept when the input still shows it, so
 * saving an untouched form does not move the value through rounding.
 */
export function distanceInputToKm(value: Value, units: Units, storedKm?: Value): number | null {
  if (value === null || value === undefined || (value as unknown) === '') return null
  if (!usesImperialDistance(units)) return value
  if (
    storedKm !== null &&
    storedKm !== undefined &&
    value === distanceInputValue(storedKm, units)
  ) {
    return storedKm
  }
  return round(value * KM_PER_MILE, 3)
}

/** A stored elevation in metres, as shown in an input. */
export function elevationInputValue(meters: Value, units: Units): number | undefined {
  if (meters === null || meters === undefined) return undefined
  return usesImperialDistance(units) ? Math.round(convertElevation(meters, units)) : meters
}

/** The whole metres to store for an input; keeps `storedMeters` when the input still shows it. */
export function elevationInputToMeters(
  value: Value,
  units: Units,
  storedMeters?: Value
): number | null {
  if (value === null || value === undefined || (value as unknown) === '') return null
  if (!usesImperialDistance(units)) return value
  if (
    storedMeters !== null &&
    storedMeters !== undefined &&
    value === elevationInputValue(storedMeters, units)
  ) {
    return storedMeters
  }
  return Math.round(value / convertElevation(1, units))
}

/** How a body measurement is shown and typed: the unit and how many stored units one of it is. */
export interface BodyUnit {
  label: string
  factor: number
  offset?: number
  decimals?: number
}

export function skinTemperatureUnit(temperatureUnits: Units, stored: Value): BodyUnit {
  return temperatureUnits === 'Fahrenheit'
    ? {
        label: '°F',
        factor: 5 / 9,
        decimals: 2,
        offset: isAbsoluteSkinTemperature(stored) ? 32 : 0
      }
    : { label: '°C', factor: 1 }
}

export function bodyWeightUnit(weightUnits: string | null | undefined): BodyUnit {
  return weightUnits === 'Pounds' ? { label: 'lbs', factor: LBS_TO_KG } : { label: 'kg', factor: 1 }
}

export function bodyLengthUnit(heightUnits: string | null | undefined): BodyUnit {
  return heightUnits === 'ft/in' ? { label: 'in', factor: 2.54 } : { label: 'cm', factor: 1 }
}

/** A stored measurement (kilograms, centimetres or degrees Celsius) in the unit that the athlete reads. */
export function bodyValue(stored: number, unit: BodyUnit): number {
  return unit.factor === 1
    ? stored
    : round(stored / unit.factor + (unit.offset ?? 0), unit.decimals ?? 1)
}

/** What to store for a measurement typed in that unit. */
export function bodyValueToStored(value: number, unit: BodyUnit): number {
  return unit.factor === 1 ? value : round((value - (unit.offset ?? 0)) * unit.factor, 2)
}

/**
 * Chart series carry metres for both distance and height. Heights get their own unit key so
 * they turn into feet and not into miles.
 */
export function chartUnitForField(unit: string, field: string | null | undefined): string {
  return unit === 'm' && (field === 'altitude' || field === 'elevationGain') ? 'elevation' : unit
}

/** A chart value and its unit in the athlete's system. */
export function localizeChartValue(
  value: number,
  unit: string,
  units: Units,
  weightUnits?: Units
): { value: number; unit: string } {
  if (unit === 'kg' && weightUnits === 'Pounds') {
    const weight = bodyWeightUnit(weightUnits)
    return { value: bodyValue(value, weight), unit: weight.label }
  }
  const imperial = usesImperialDistance(units)
  if (unit === 'elevation') {
    return imperial ? { value: convertElevation(value, units), unit: 'ft' } : { value, unit: 'm' }
  }
  if (imperial && unit === 'm') return { value: value / METERS_PER_MILE, unit: 'mi' }
  if (imperial && unit === 'km/h') return { value: value / KM_PER_MILE, unit: 'mph' }
  return { value, unit }
}

/** A recorded workout stream and its unit suffix in the athlete's system. */
export function localizeStream<T>(
  key: string,
  data: T,
  unit: string,
  units: Units,
  temperatureUnits?: Units
): { data: T; unit: string } {
  if (key === 'temp' && temperatureUnits === 'Fahrenheit') {
    const convert = (point: unknown) =>
      typeof point === 'number' ? round(convertTemperature(point, temperatureUnits), 1) : point
    return { data: (Array.isArray(data) ? data.map(convert) : convert(data)) as T, unit: '°F' }
  }
  if (!usesImperialDistance(units) || (key !== 'altitude' && key !== 'distance')) {
    return { data, unit }
  }

  const isAltitude = key === 'altitude'
  const convert = (point: unknown) => {
    if (typeof point !== 'number') return point
    return isAltitude ? round(convertElevation(point, units), 1) : round(point / METERS_PER_MILE, 2)
  }

  return {
    data: (Array.isArray(data) ? data.map(convert) : data) as T,
    unit: isAltitude ? 'ft' : ' mi'
  }
}
