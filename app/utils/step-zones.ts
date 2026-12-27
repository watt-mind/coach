import type { StepMetric } from '~/utils/step-target-units'

export interface ShareZone {
  name: string
  /** What the athlete calls the zone, when it is one of their own. */
  longName?: string
  /** Shares of the threshold: 1 = FTP, threshold heart rate or threshold pace. */
  min: number
  max: number
}

/** Upper ends for athletes without zones of their own. */
const DEFAULT_LIMITS: Record<StepMetric, number[]> = {
  power: [0.55, 0.75, 0.9, 1.05, 1.2, 9.99],
  hr: [0.75, 0.85, 0.95, 1.05, 9.99],
  pace: [0.75, 0.85, 0.95, 1.05, 9.99]
}

/** The zones of one metric. The step editor and the charts share them, so that they agree. */
export function getStepZones(
  metric: StepMetric,
  settings: any,
  userFtp?: number | null
): ShareZone[] {
  const [own, reference] = {
    power: [settings?.powerZones, settings?.ftp || userFtp],
    hr: [settings?.hrZones, settings?.lthr],
    pace: [settings?.paceZones, settings?.thresholdPace]
  }[metric]

  if (Array.isArray(own) && own.length && Number(reference) > 0) {
    return own.map((zone: any, index: number) => ({
      name: `Z${index + 1}`,
      longName: zone.name || undefined,
      min: Number(zone.min) / Number(reference),
      max: Number(zone.max) / Number(reference)
    }))
  }
  const limits = DEFAULT_LIMITS[metric]
  return limits.map((max, index) => ({ name: `Z${index + 1}`, min: limits[index - 1] ?? 0, max }))
}

/** Index of the zone a share of the threshold falls into; above all zones it is the last one. */
export function findZoneIndex(share: number, zones: { max: number }[]): number {
  // A limit divided by the threshold can end up a rounding error below the same share.
  const index = zones.findIndex((zone) => share <= zone.max + 1e-9)
  return index === -1 ? zones.length - 1 : index
}
