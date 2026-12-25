import {
  convertDistance,
  convertElevation,
  getDistanceUnitLabel,
  getElevationUnitLabel
} from '~/utils/metrics'

/** Distances and elevations in the units the signed-in athlete chose in their profile. */
export function useDistanceUnits() {
  const userStore = useUserStore()
  const units = computed(() => userStore.profile?.distanceUnits || 'Kilometers')

  const distanceUnit = computed(() => getDistanceUnitLabel(units.value))
  const elevationUnit = computed(() => getElevationUnitLabel(units.value))

  function distanceValue(meters: number | null | undefined, decimals = 1): string {
    return formatNumber(convertDistance(meters || 0, units.value), decimals)
  }

  function distanceText(meters: number | null | undefined, decimals = 1): string {
    return `${distanceValue(meters, decimals)} ${distanceUnit.value}`
  }

  /** Races are stored in kilometers, often as round numbers: "55 km", not "55.0 km". */
  function eventDistanceValue(kilometers: number | null | undefined): number {
    return Math.round(convertDistance((kilometers || 0) * 1000, units.value) * 10) / 10
  }

  function elevationValue(meters: number | null | undefined): number {
    return Math.round(convertElevation(meters || 0, units.value))
  }

  return {
    units,
    distanceUnit,
    elevationUnit,
    distanceValue,
    distanceText,
    eventDistanceValue,
    elevationValue
  }
}
