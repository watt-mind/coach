import { LBS_TO_KG } from '~/utils/metrics'

/**
 * The target and the axis minimum of the weight chart are typed in the athlete's unit, which the
 * settings remember in `unit`. Settings saved without one are taken to be in the current unit.
 */
export function inWeightUnit<T extends Record<string, any>>(
  settings: T,
  weightUnits: string | null | undefined
): T & { unit: string } {
  const unit = weightUnits === 'Pounds' ? 'Pounds' : 'Kilograms'
  const converted: Record<string, any> = { ...settings, unit }
  if (settings.unit && settings.unit !== unit) {
    const factor = unit === 'Pounds' ? 1 / LBS_TO_KG : LBS_TO_KG
    for (const key of ['targetValue', 'yMin']) {
      const value = Number(settings[key])
      if (value) converted[key] = Number((value * factor).toFixed(1))
    }
  }
  return converted as T & { unit: string }
}
